import { query, queryOne, Queryable } from "../index";

/**
 * Records of AI agent activity. Every read is scoped to the acting person
 * from the session; nothing here changes business data.
 */

export type AgentName = "customer" | "seller" | "admin";
export type ActorType = "user" | "seller" | "admin";

/** Who an agent acts for, taken from the authenticated session only. */
export interface AgentActorRef {
  type: ActorType;
  id: string;
}

export const AGENT_FOR_ACTOR: Record<ActorType, AgentName> = { user: "customer", seller: "seller", admin: "admin" };

export type TaskStatus = "running" | "completed" | "failed" | "step_limit" | "time_limit" | "budget_exceeded";
export type ToolDecision =
  | "executed"
  | "unknown_tool"
  | "denied"
  | "invalid_input"
  | "needs_approval"
  | "failed"
  | "limit_reached";

export interface StoredToolCall {
  id: string;
  name: string;
  /** Arguments as the model sent them (JSON text). */
  arguments: string;
}

export interface StoredMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls?: StoredToolCall[] | null;
  toolCallId?: string | null;
}

const MAX_CONTENT = 8000;
const clip = (text: string) => (text.length > MAX_CONTENT ? `${text.slice(0, MAX_CONTENT - 1)}…` : text);

/** Starts a conversation for the actor with their role's agent. */
export const createAgentSession = async (actor: AgentActorRef, db?: Queryable) =>
  (await queryOne<{ id: string }>(
    `INSERT INTO ai_agent_sessions (agent, actor_type, actor_id) VALUES ($1, $2, $3) RETURNING id`,
    [AGENT_FOR_ACTOR[actor.type], actor.type, actor.id],
    db,
  ))!.id;

/** True if the session exists and belongs to this actor. */
export const ownsAgentSession = async (sessionId: string, actor: AgentActorRef, db?: Queryable) =>
  (await queryOne(
    "SELECT 1 FROM ai_agent_sessions WHERE id = $1 AND actor_type = $2 AND actor_id = $3",
    [sessionId, actor.type, actor.id],
    db,
  )) !== null;

export const addAgentMessages = async (sessionId: string, messages: StoredMessage[], db?: Queryable) => {
  for (const message of messages) {
    await query(
      `INSERT INTO ai_agent_messages (session_id, role, content, tool_calls, tool_call_id) VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [
        sessionId,
        message.role,
        clip(message.content),
        message.toolCalls ? JSON.stringify(message.toolCalls) : null,
        message.toolCallId ?? null,
      ],
      db,
    );
  }
  await query("UPDATE ai_agent_sessions SET last_active_at = now() WHERE id = $1", [sessionId], db);
};

/**
 * The latest messages of a session, oldest first, as context for the next
 * run. Starts at a user message so a tool result never appears without the
 * call that asked for it.
 */
export const recentAgentMessages = async (sessionId: string, limit: number, db?: Queryable): Promise<StoredMessage[]> => {
  const rows = (
    await query<StoredMessage & { id: number }>(
      `SELECT id, role, content, tool_calls AS "toolCalls", tool_call_id AS "toolCallId"
       FROM ai_agent_messages WHERE session_id = $1 ORDER BY id DESC LIMIT $2`,
      [sessionId, limit],
      db,
    )
  ).reverse();
  const firstUser = rows.findIndex((row) => row.role === "user");
  return (firstUser < 0 ? [] : rows.slice(firstUser)).map(({ id: _id, ...message }) => message);
};

export const startAgentTask = async (sessionId: string, model: string, db?: Queryable) =>
  (await queryOne<{ id: string }>(
    "INSERT INTO ai_agent_tasks (session_id, model) VALUES ($1, $2) RETURNING id",
    [sessionId, model],
    db,
  ))!.id;

export const recordAgentToolCall = async (
  taskId: string,
  call: { toolName: string; input: unknown; decision: ToolDecision; output?: unknown; durationMs?: number | null },
  db?: Queryable,
) => {
  await query(
    `INSERT INTO ai_agent_tool_calls (task_id, tool_name, input, decision, output, duration_ms)
     VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6)`,
    [
      taskId,
      call.toolName.slice(0, 100),
      JSON.stringify(call.input ?? null),
      call.decision,
      call.output === undefined ? null : JSON.stringify(call.output),
      call.durationMs ?? null,
    ],
    db,
  );
};

export interface TaskOutcome {
  status: Exclude<TaskStatus, "running">;
  steps: number;
  toolCallCount: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  error?: string | null;
}

export const finishAgentTask = async (taskId: string, outcome: TaskOutcome, db?: Queryable) => {
  await query(
    `UPDATE ai_agent_tasks SET status = $2, steps = $3, tool_call_count = $4, input_tokens = $5,
       output_tokens = $6, cost_micro_usd = $7, error = $8, finished_at = now()
     WHERE id = $1 AND status = 'running'`,
    [
      taskId,
      outcome.status,
      outcome.steps,
      outcome.toolCallCount,
      outcome.inputTokens,
      outcome.outputTokens,
      Math.round(outcome.costMicroUsd),
      outcome.error ? outcome.error.slice(0, 1000) : null,
    ],
    db,
  );
};

/** A security-relevant event for review (refused tools, budget stops, suspicious input). */
export const recordAgentAuditEvent = async (
  actor: AgentActorRef,
  taskId: string | null,
  kind: string,
  details: Record<string, unknown> = {},
  db?: Queryable,
) => {
  await query(
    `INSERT INTO ai_agent_audit_events (task_id, actor_type, actor_id, kind, details) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [taskId, actor.type, actor.id, kind, JSON.stringify(details)],
    db,
  );
};

/** Estimated spend today (UTC), in micro-USD: by this actor and across the platform. */
export const agentSpendToday = async (actor: AgentActorRef, db?: Queryable) => {
  const row = await queryOne<{ mine: number; all: number }>(
    `SELECT COALESCE(sum(t.cost_micro_usd) FILTER (WHERE s.actor_type = $1 AND s.actor_id = $2), 0)::bigint AS mine,
            COALESCE(sum(t.cost_micro_usd), 0)::bigint AS all
     FROM ai_agent_tasks t JOIN ai_agent_sessions s ON s.id = t.session_id
     WHERE t.started_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
    [actor.type, actor.id],
    db,
  );
  return { mine: row?.mine ?? 0, all: row?.all ?? 0 };
};

/** Retention: deletes conversations idle longer than `days` (their messages, runs and tool calls go with them). */
export const deleteIdleAgentSessions = async (days: number, db?: Queryable) =>
  (
    await query<{ id: string }>(
      "DELETE FROM ai_agent_sessions WHERE last_active_at < now() - make_interval(days => $1) RETURNING id",
      [days],
      db,
    )
  ).length;
