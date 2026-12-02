import { query, queryOne, Queryable, withTransaction } from "../index";
import type { AgentActorRef, AgentName } from "./agents";
import { AGENT_FOR_ACTOR } from "./agents";

/**
 * Agent workflows: queued, run in the background step by step, and kept
 * with their result. Every read is scoped to the person the run is for.
 */

export type WorkflowKind = "seller_weekly_report" | "admin_daily_briefing" | "admin_moderation_sweep";
export type WorkflowStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface WorkflowStep {
  name: string;
  status: "running" | "completed" | "skipped" | "failed";
  startedAt: string;
  finishedAt?: string;
  note?: string;
}

export interface WorkflowRun {
  id: string;
  kind: WorkflowKind;
  actorType: AgentActorRef["type"];
  actorId: string;
  trigger: "manual" | "schedule";
  status: WorkflowStatus;
  budgetMicroUsd: number;
  costMicroUsd: number;
  steps: WorkflowStep[];
  result: string | null;
  error: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

const COLUMNS = `id, kind, actor_type AS "actorType", actor_id AS "actorId", trigger, status,
  budget_micro_usd AS "budgetMicroUsd", cost_micro_usd AS "costMicroUsd", steps, result, error,
  created_at AS "createdAt", started_at AS "startedAt", finished_at AS "finishedAt"`;

/**
 * Queues a run, unless one of the same kind is already queued or running for
 * this person: then that one is returned (a repeated click starts nothing new).
 */
export const enqueueWorkflow = async (
  input: { kind: WorkflowKind; actor: AgentActorRef; trigger: "manual" | "schedule"; budgetMicroUsd: number },
  db?: Queryable,
): Promise<{ run: WorkflowRun; created: boolean }> => {
  const created = await queryOne<WorkflowRun>(
    `INSERT INTO ai_workflow_runs (kind, actor_type, actor_id, trigger, budget_micro_usd)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (kind, actor_type, actor_id) WHERE status IN ('queued', 'running') DO NOTHING
     RETURNING ${COLUMNS}`,
    [input.kind, input.actor.type, input.actor.id, input.trigger, input.budgetMicroUsd],
    db,
  );
  if (created) return { run: created, created: true };
  const active = await queryOne<WorkflowRun>(
    `SELECT ${COLUMNS} FROM ai_workflow_runs
     WHERE kind = $1 AND actor_type = $2 AND actor_id = $3 AND status IN ('queued', 'running')`,
    [input.kind, input.actor.type, input.actor.id],
    db,
  );
  // Finished in the meantime: queue again.
  return active ? { run: active, created: false } : enqueueWorkflow(input, db);
};

/** Takes up to `limit` queued runs to work on, oldest first; two workers never take the same run. */
export const claimQueuedWorkflows = (limit: number, db?: Queryable) =>
  query<WorkflowRun>(
    `UPDATE ai_workflow_runs SET status = 'running', started_at = now()
     WHERE id IN (SELECT id FROM ai_workflow_runs WHERE status = 'queued' ORDER BY created_at
                  FOR UPDATE SKIP LOCKED LIMIT $1)
     RETURNING ${COLUMNS}`,
    [limit],
    db,
  );

/** Takes one particular queued run to work on; null if it is not queued (taken or finished). */
export const claimWorkflowRun = (id: string, db?: Queryable) =>
  queryOne<WorkflowRun>(
    `UPDATE ai_workflow_runs SET status = 'running', started_at = now() WHERE id = $1 AND status = 'queued' RETURNING ${COLUMNS}`,
    [id],
    db,
  );

/** Saves progress after a step. */
export const saveWorkflowProgress = async (id: string, steps: WorkflowStep[], costMicroUsd: number, db?: Queryable) => {
  await query(
    "UPDATE ai_workflow_runs SET steps = $2::jsonb, cost_micro_usd = $3 WHERE id = $1 AND status = 'running'",
    [id, JSON.stringify(steps), Math.round(costMicroUsd)],
    db,
  );
};

export const finishWorkflow = async (
  id: string,
  outcome: { status: "completed" | "failed"; steps: WorkflowStep[]; costMicroUsd: number; result?: string | null; error?: string | null },
  db?: Queryable,
) =>
  queryOne<WorkflowRun>(
    `UPDATE ai_workflow_runs
     SET status = $2, steps = $3::jsonb, cost_micro_usd = $4, result = $5, error = $6, finished_at = now()
     WHERE id = $1 AND status = 'running'
     RETURNING ${COLUMNS}`,
    [
      id,
      outcome.status,
      JSON.stringify(outcome.steps),
      Math.round(outcome.costMicroUsd),
      outcome.result ? outcome.result.slice(0, 20_000) : null,
      outcome.error ? outcome.error.slice(0, 1000) : null,
    ],
    db,
  );

/** Runs a crash left "running" for longer than `minutes` are marked failed (their steps saved what they did). */
export const failStuckWorkflows = async (minutes: number, db?: Queryable) =>
  (
    await query(
      `UPDATE ai_workflow_runs
       SET status = 'failed', error = 'Interrupted before it finished.', finished_at = now(),
           steps = COALESCE((SELECT jsonb_agg(CASE WHEN s ->> 'status' = 'running' THEN s || '{"status": "failed"}' ELSE s END)
                             FROM jsonb_array_elements(steps) AS s), '[]'::jsonb)
       WHERE status = 'running' AND started_at < now() - make_interval(mins => $1) RETURNING id`,
      [minutes],
      db,
    )
  ).length;

/** The person's own runs, newest first. */
export const listMyWorkflowRuns = (actor: AgentActorRef, kinds: WorkflowKind[], limit: number, db?: Queryable) =>
  query<WorkflowRun>(
    `SELECT ${COLUMNS} FROM ai_workflow_runs
     WHERE actor_type = $1 AND actor_id = $2 AND kind = ANY($3::text[])
     ORDER BY created_at DESC, id LIMIT $4`,
    [actor.type, actor.id, kinds, limit],
    db,
  );

/** A conversation for one agent step of a workflow (never shown as the person's own chat). */
export const createWorkflowSession = async (actor: AgentActorRef, runId: string, db?: Queryable) =>
  (await queryOne<{ id: string }>(
    `INSERT INTO ai_agent_sessions (agent, actor_type, actor_id, workflow_run_id) VALUES ($1, $2, $3, $4) RETURNING id`,
    [AGENT_FOR_ACTOR[actor.type] as AgentName, actor.type, actor.id, runId],
    db,
  ))!.id;

/** Marks an agent run as a step of a workflow (for its trace and cost). */
export const linkTaskToWorkflow = async (taskId: string, runId: string, db?: Queryable) => {
  await query("UPDATE ai_agent_tasks SET workflow_run_id = $2 WHERE id = $1", [taskId, runId], db);
};

// ----------------------------------------------------------------- sellers

export const sellerWeeklyReport = async (sellerId: string, db?: Queryable) =>
  (await queryOne<{ on: boolean }>("SELECT ai_weekly_report AS on FROM sellers WHERE id = $1", [sellerId], db))?.on === true;

export const setSellerWeeklyReport = async (sellerId: string, enabled: boolean, db?: Queryable) => {
  await query("UPDATE sellers SET ai_weekly_report = $2 WHERE id = $1", [sellerId, enabled], db);
};

/** Sellers who asked for weekly reports and can use them now (open shop, not suspended). */
export const sellersWantingWeeklyReport = (db?: Queryable) =>
  query<{ id: string }>(
    `SELECT se.id FROM sellers se JOIN shops sh ON sh.seller_id = se.id
     WHERE se.ai_weekly_report AND se.suspended_at IS NULL AND sh.closed_at IS NULL`,
    [],
    db,
  );

/** Tells the seller their report is ready (after the run is saved as completed). */
export const notifyReportReady = (sellerId: string, runId: string, summary: string) =>
  withTransaction(async (client) => {
    await client.query(
      `INSERT INTO notifications (seller_id, kind, title, body, link)
       VALUES ($1, 'ai_report', 'Your weekly business report is ready', $2, '/dashboard/ai-reports')`,
      [sellerId, summary.slice(0, 1000) || "Open it to see your sales, stock and listings this week."],
    );
    return runId;
  });
