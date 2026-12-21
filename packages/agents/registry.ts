import { SchemaError } from "./schema";
import type { AgentActor, AgentName, AgentTool, ToolSpec } from "./types";

/**
 * The tools agents may use, and the deterministic policy deciding whether a
 * given actor may run a given tool. The model's own instructions are never
 * part of this decision.
 */

export type PolicyDecision =
  | { allowed: true }
  | { allowed: false; decision: "denied"; reason: string }
  /** Changes something: needs a human's approval (the approval system decides). */
  | { allowed: false; decision: "needs_approval"; reason: string };

/** Decides, in code, whether this actor may run this tool now. */
export const checkToolPolicy = (tool: AgentTool, actor: AgentActor): PolicyDecision => {
  if (!tool.roles.includes(actor.role)) {
    return { allowed: false, decision: "denied", reason: "This tool is not available to you." };
  }
  if (tool.permission) {
    if (actor.role !== "admin" || !actor.permissions.includes(tool.permission)) {
      return { allowed: false, decision: "denied", reason: "Your role does not allow this." };
    }
  }
  if (actor.role === "seller" && !actor.shopId) {
    return { allowed: false, decision: "denied", reason: "Set up your shop first." };
  }
  if (actor.role === "seller" && actor.readOnly && tool.risk === "write") {
    return {
      allowed: false,
      decision: "denied",
      reason: "Changes are not available while your shop is closed or your account is suspended.",
    };
  }
  if (tool.risk === "write") {
    return { allowed: false, decision: "needs_approval", reason: "This action needs a person's approval first." };
  }
  return { allowed: true };
};

export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool>();

  register<Input>(tool: AgentTool<Input>) {
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(tool.name)) throw new Error(`Invalid tool name: ${tool.name}`);
    if (this.tools.has(tool.name)) throw new Error(`Tool registered twice: ${tool.name}`);
    if (tool.risk === "read" && (tool.sideEffects !== "none" || typeof tool.run !== "function")) {
      throw new Error(`Read tool ${tool.name} must have no side effects and a run function`);
    }
    if (tool.risk === "own_data" && (typeof tool.run !== "function" || tool.roles.includes("admin"))) {
      // Admin data is never "their own": admin changes go through approvals.
      throw new Error(`Own-data tool ${tool.name} needs a run function and cannot be for admins`);
    }
    if (tool.risk === "write" && (typeof tool.prepare !== "function" || typeof tool.execute !== "function")) {
      // Write tools have no run(): they can only be prepared, then executed after approval.
      throw new Error(`Write tool ${tool.name} needs prepare and execute`);
    }
    this.tools.set(tool.name, tool as AgentTool);
    return this;
  }

  get(name: string): AgentTool | undefined {
    return this.tools.get(name);
  }

  /**
   * A registry with only the named tools (for one step of a workflow). It can
   * only narrow what an agent may use; the policy still checks every call.
   */
  subset(names: readonly string[]): ToolRegistry {
    const narrowed = new ToolRegistry();
    for (const name of names) {
      const tool = this.tools.get(name);
      if (!tool) throw new Error(`Unknown tool for a workflow step: ${name}`);
      narrowed.register(tool);
    }
    return narrowed;
  }

  /**
   * The tools an agent is offered: for a given actor, only those the policy
   * would not deny (an admin sees only tools their permissions allow). The
   * policy still checks each call.
   */
  forAgent(agent: AgentName, actor?: AgentActor): AgentTool[] {
    return [...this.tools.values()].filter(
      (tool) => {
        if (!tool.roles.includes(agent)) return false;
        if (!actor) return true;
        const policy = checkToolPolicy(tool, actor);
        return policy.allowed || policy.decision !== "denied";
      },
    );
  }

  /** What the model sees for each tool: name, description and input schema. */
  specsFor(agent: AgentName, actor?: AgentActor): ToolSpec[] {
    return this.forAgent(agent, actor).map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters.json,
    }));
  }
}

/** Parses the model's JSON arguments against the tool's schema. Throws SchemaError. */
export const parseToolArguments = (tool: AgentTool, raw: string): unknown => {
  let value: unknown;
  try {
    value = raw.trim() === "" ? {} : JSON.parse(raw);
  } catch {
    throw new SchemaError("arguments are not valid JSON");
  }
  return tool.parameters.parse(value, "input");
};
