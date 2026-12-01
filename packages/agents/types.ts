import type { Schema } from "./schema";

/** The three role-specific agents. */
export type AgentName = "customer" | "seller" | "admin";

/**
 * Who an agent acts for. Built by the service from the authenticated session
 * only; never from anything the model or the request body says.
 */
export type AgentActor =
  | { role: "customer"; userId: string }
  | { role: "seller"; sellerId: string; shopId: string | null }
  | { role: "admin"; adminId: string; permissions: readonly string[] };

/** read: looks only. write: changes something, so it needs human approval. */
export type ToolRisk = "read" | "write";

export interface ToolContext {
  actor: AgentActor;
  /** Aborted when the tool's time is up. */
  signal: AbortSignal;
}

export interface AgentTool<Input = unknown> {
  /** snake_case, as the model calls it. */
  name: string;
  /** What it does and when to use it, for the model. */
  description: string;
  parameters: Schema<Input>;
  /** Agents allowed to use it. */
  roles: readonly AgentName[];
  /** For admins: the admin permission the actor must hold. */
  permission?: string;
  risk: ToolRisk;
  /** What it changes, for reviewers ("none" for read tools). */
  sideEffects: string;
  /** Runs with the validated input and the session's actor; returns data for the model. */
  run(input: Input, context: ToolContext): Promise<unknown>;
}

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
