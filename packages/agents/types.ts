import type { Queryable } from "@packages/db";
import type { Schema } from "./schema";

/** The three role-specific agents. */
export type AgentName = "customer" | "seller" | "admin";

/**
 * Who an agent acts for. Built by the service from the authenticated session
 * only; never from anything the model or the request body says.
 */
export type AgentActor =
  | { role: "customer"; userId: string }
  /** readOnly: the shop is closed or the seller suspended, so only looking is allowed. */
  | { role: "seller"; sellerId: string; shopId: string | null; readOnly?: boolean }
  | { role: "admin"; adminId: string; permissions: readonly string[] };

/**
 * read: looks only. own_data: changes only the acting person's own assistant
 * data (such as what the assistant remembers for them), which they can see
 * and delete. write: changes anything else, so a person must approve it.
 */
export type ToolRisk = "read" | "own_data" | "write";

export interface ToolContext {
  actor: AgentActor;
  /** Aborted when the tool's time is up. */
  signal: AbortSignal;
}

interface ToolBase<Input> {
  /** snake_case, as the model calls it. For write tools, also the approval policy's action. */
  name: string;
  /** What it does and when to use it, for the model. */
  description: string;
  parameters: Schema<Input>;
  /** Agents allowed to use it. */
  roles: readonly AgentName[];
  /** For admins: the admin permission the actor must hold. */
  permission?: string;
}

/** Looks only; runs straight away once the policy allows it. */
export interface ReadTool<Input = unknown> extends ToolBase<Input> {
  risk: "read";
  sideEffects: "none";
  /** Runs with the validated input and the session's actor; returns data for the model. */
  run(input: Input, context: ToolContext): Promise<unknown>;
}

/**
 * Changes only the acting person's own assistant data, scoped by code to
 * them; runs straight away (they can review and undo it in their account).
 */
export interface OwnDataTool<Input = unknown> extends ToolBase<Input> {
  risk: "own_data";
  /** What it changes, for reviewers. */
  sideEffects: string;
  run(input: Input, context: ToolContext): Promise<unknown>;
}

/**
 * What a person reviews before approving: built by code from the current
 * state of the data, never written by the model.
 */
export interface PreparedAction {
  resource: { type: string; id: string };
  /** One plain sentence: what will change. */
  summary: string;
  changes: { field: string; from: unknown; to: unknown }[];
  /** The state the action assumes; execution stops if it changed since review. */
  expected: Record<string, unknown>;
  risk: "low" | "medium" | "high";
  /** Money involved, in minor units (for monetary limits in the policy). */
  amountMinor?: number | null;
  /** Why, as the person or the model put it: untrusted text, shown as such. */
  reason?: string | null;
  /** The checks that passed, for reviewers. */
  checks: string[];
}

export interface ExecuteContext {
  /** The requester, reloaded from the database at execution time. */
  actor: AgentActor;
  /** PreparedAction.expected, as reviewed. */
  expected: Record<string, unknown>;
  /** The transaction that also marks the request completed. */
  db: Queryable;
  /** Use as the idempotency key for anything outside the database. */
  approvalId: string;
  /** The person who approved it (for audit records). */
  approvedBy: { type: "user" | "seller" | "admin"; id: string } | null;
}

/** Changes something: only ever proposed by the agent, and carried out after a person approves. */
export interface WriteTool<Input = unknown> extends ToolBase<Input> {
  risk: "write";
  /** What it changes, for reviewers. */
  sideEffects: string;
  /** Checks the request against current data and describes it. Throws ActionRefusedError. */
  prepare(input: Input, context: ToolContext): Promise<PreparedAction>;
  /**
   * Carries out the approved action in `db`'s transaction, re-checking the
   * resource and `expected` in the same statement (compare-and-set). Throws
   * ActionRefusedError, or StaleActionError if the data changed since review.
   */
  execute(input: Input, context: ExecuteContext): Promise<unknown>;
}

export type AgentTool<Input = unknown> = ReadTool<Input> | OwnDataTool<Input> | WriteTool<Input>;

/** The action is not allowed or not possible; the message is safe to show the person. */
export class ActionRefusedError extends Error {}

/** The data changed after the person reviewed it, so the approval no longer applies. */
export class StaleActionError extends Error {}

// ------------------------------------------------------------------ model

export interface ToolCallRequest {
  id: string;
  name: string;
  /** JSON text exactly as the model produced it. */
  arguments: string;
}

export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCallRequest[] }
  | { role: "tool"; toolCallId: string; content: string };

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  maxOutputTokens: number;
  signal: AbortSignal;
}

export interface ModelResponse {
  content: string;
  toolCalls: ToolCallRequest[];
  inputTokens: number;
  outputTokens: number;
}

/** Any language model behind the agents (OpenAI in production, a scripted model in tests). */
export interface ModelClient {
  readonly model: string;
  /** Price per million tokens in US dollars, for cost tracking and budgets. */
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
  complete(request: ModelRequest): Promise<ModelResponse>;
}

/** A model failure; `retryable` for rate limits, timeouts and provider outages. */
export class ModelError extends Error {
  constructor(
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message);
  }
}
