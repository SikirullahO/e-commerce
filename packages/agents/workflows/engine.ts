import type { WorkflowKind, WorkflowRun, WorkflowStep } from "@packages/db/repositories/workflows";
import {
  createWorkflowSession,
  finishWorkflow,
  linkTaskToWorkflow,
  saveWorkflowProgress,
} from "@packages/db/repositories/workflows";
import { loadCurrentActor } from "../approvals";
import type { AgentLimits } from "../config";
import { checkToolPolicy, ToolRegistry } from "../registry";
import { actorRef, AgentDefinition, AgentStore, ApprovalGateway, runAgent } from "../runtime";
import type { AgentActor, AgentName, ModelClient } from "../types";

/**
 * Controlled multi-agent workflows (specification §9, phase 10).
 *
 * A workflow is a fixed list of steps written in code, not chosen by a model:
 *  - code steps: plain backend work (look up listings, check them);
 *  - agent steps: one bounded agent run, given only the tools the step names.
 *
 * Every step acts for the same person, reloaded with their current rights
 * before the workflow starts (never more than they have: the tool policy
 * still checks each call, and write tools still only create requests that a
 * person approves). All steps share one budget. Agents cannot start
 * workflows or other agents: no tool does that, and steps run in order.
 */

export type WorkflowState = Record<string, unknown>;

export interface AgentStepResult {
  reply: string;
  status: string;
  approvals: { id: string; summary: string }[];
}

export type WorkflowStepDefinition =
  | { name: string; kind: "code"; run(context: { actor: AgentActor; runId: string }, state: WorkflowState): Promise<unknown> }
  | {
      name: string;
      kind: "agent";
      /** The only tools this step may use (and only those the person may use). */
      tools: readonly string[];
      /** The task for the agent, from earlier steps' results; null skips the step. */
      prompt(state: WorkflowState): string | null;
    };

export interface WorkflowDefinition {
  kind: WorkflowKind;
  /** Which agent's instructions and role the agent steps use. */
  role: AgentName;
  agent: AgentDefinition;
  /** For admin workflows: the permission needed to start and run it. */
  permission?: string;
  /** All steps together may spend at most this (millionths of a dollar). */
  budgetMicroUsd: number;
  steps: WorkflowStepDefinition[];
  /** The text the person receives, from the steps' results. */
  result(state: WorkflowState): string;
  /** After a successful run (e.g. notify the person). */
  deliver?(actor: AgentActor, runId: string, result: string): Promise<void>;
  /** Background for agent steps (the same as the person's own chat). */
  context?(actor: AgentActor): Promise<string>;
}

export interface WorkflowDeps {
  model: ModelClient;
  registry: ToolRegistry;
  store: AgentStore;
  approvals: ApprovalGateway;
  limits: AgentLimits;
}

const ROLE_FOR: Record<AgentActor["role"], AgentName> = { customer: "customer", seller: "seller", admin: "admin" };

/** Whether this person may run this workflow now (role and admin permission). */
export const mayRunWorkflow = (definition: WorkflowDefinition, actor: AgentActor) =>
  ROLE_FOR[actor.role] === definition.role &&
  (!definition.permission || (actor.role === "admin" && actor.permissions.includes(definition.permission))) &&
  !(actor.role === "seller" && (!actor.shopId || actor.readOnly));

/** Runs a claimed workflow to the end, saving progress after each step. Never throws. */
export const runWorkflow = async (run: WorkflowRun, definition: WorkflowDefinition, deps: WorkflowDeps) => {
  const steps: WorkflowStep[] = [];
  const state: WorkflowState = {};
  let cost = 0;
  const fail = (error: string, result: string | null = null) =>
    finishWorkflow(run.id, { status: "failed", steps, costMicroUsd: cost, error, result });

  try {
    // The person as they are now: rights lost since it was queued mean it does not run.
    const actor = await loadCurrentActor({ type: run.actorType, id: run.actorId });
    if (!actor || !mayRunWorkflow(definition, actor)) return await fail("The account this was for can no longer run it.");

    for (const step of definition.steps) {
      const entry: WorkflowStep = { name: step.name, status: "running", startedAt: new Date().toISOString() };
      steps.push(entry);
      await saveWorkflowProgress(run.id, steps, cost);

      if (step.kind === "code") {
        state[step.name] = await step.run({ actor, runId: run.id }, state);
        entry.status = "completed";
      } else {
        const prompt = step.prompt(state);
        if (prompt === null) {
          entry.status = "skipped";
          entry.note = "Nothing to do";
        } else {
          const left = run.budgetMicroUsd - cost;
          if (left <= 0) {
            entry.status = "failed";
            return await fail("The workflow's budget ran out.");
          }
          // Only the step's tools, and only those this person may use.
          const tools = deps.registry.subset(step.tools.filter((name) => {
            const tool = deps.registry.get(name);
            if (!tool || !tool.roles.includes(definition.role)) return false;
            const policy = checkToolPolicy(tool, actor);
            return policy.allowed || policy.decision !== "denied";
          }));
          const sessionId = await createWorkflowSession(actorRef(actor), run.id);
          const result = await runAgent(
            {
              agent: definition.agent,
              actor,
              sessionId,
              message: prompt,
              context: definition.context ? await definition.context(actor) : undefined,
            },
            {
              ...deps,
              registry: tools,
              limits: { ...deps.limits, runBudgetMicroUsd: Math.min(deps.limits.runBudgetMicroUsd, left) },
            },
          );
          if (result.taskId) await linkTaskToWorkflow(result.taskId, run.id);
          cost += result.usage.costMicroUsd;
          const stepResult: AgentStepResult = {
            reply: result.reply,
            status: result.status,
            approvals: result.approvals.map((a) => ({ id: a.id, summary: a.summary })),
          };
          state[step.name] = stepResult;
          if (result.status !== "completed") {
            entry.status = "failed";
            entry.note = result.status;
            // What it prepared before stopping still stands: keep its account of it.
            return await fail(
              `The ${step.name} step did not finish (${result.status.replace(/_/g, " ")}).`,
              stepResult.approvals.length > 0 ? stepResult.reply : null,
            );
          }
          entry.status = "completed";
          if (stepResult.approvals.length) entry.note = `${stepResult.approvals.length} request(s) prepared for review`;
        }
      }
      entry.finishedAt = new Date().toISOString();
      await saveWorkflowProgress(run.id, steps, cost);
    }

    const text = definition.result(state);
    const finished = await finishWorkflow(run.id, { status: "completed", steps, costMicroUsd: cost, result: text });
    if (finished && definition.deliver) {
      // The run is done either way; a failed notification is logged, not counted as a failed run.
      try {
        await definition.deliver(actor, run.id, text);
      } catch (error) {
        console.error(`Workflow ${run.id} finished but its delivery failed:`, error);
      }
    }
    return finished;
  } catch (error) {
    const last = steps.at(-1);
    if (last && last.status === "running") last.status = "failed";
    console.error(`Workflow ${run.id} (${run.kind}) failed:`, error);
    return fail("Something went wrong while running this. Nothing was changed without approval.");
  }
};
