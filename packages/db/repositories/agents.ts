import { query, queryOne, Queryable, withTransaction } from "../index";
import { noNul, toJsonb as toJson } from "../text";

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
/** PostgreSQL text cannot hold NUL characters; model or tool output might. */
const clip = (text: string) => {
  const clean = noNul(text);
  return clean.length > MAX_CONTENT ? `${clean.slice(0, MAX_CONTENT - 1)}…` : clean;
};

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

/** Saves one run's messages together, in order (concurrent runs never interleave). */
export const addAgentMessages = (sessionId: string, messages: StoredMessage[], taskId: string | null = null) =>
  withTransaction(async (client) => {
    // Runs on one session take turns writing.
    await client.query("SELECT 1 FROM ai_agent_sessions WHERE id = $1 FOR UPDATE", [sessionId]);
    if (messages.length > 0) {
      await client.query(
        `INSERT INTO ai_agent_messages (session_id, role, content, tool_calls, tool_call_id, task_id)
         SELECT $1, m.role, m.content, m.tool_calls::jsonb, m.tool_call_id, $6
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) WITH ORDINALITY
              AS m(role, content, tool_calls, tool_call_id, n)
         ORDER BY m.n`,
        [
          sessionId,
          messages.map((message) => message.role),
          messages.map((message) => clip(message.content)),
          messages.map((message) => (message.toolCalls ? toJson(message.toolCalls) : null)),
          messages.map((message) => (message.toolCallId ? noNul(message.toolCallId) : null)),
          taskId,
        ],
      );
    }
    await client.query("UPDATE ai_agent_sessions SET last_active_at = now() WHERE id = $1", [sessionId]);
  });

/**
 * The latest messages of a session, oldest first, as context for the next
 * run. Starts at a user message so a tool result never appears without the
 * call that asked for it.
 */
export const recentAgentMessages = async (sessionId: string, limit: number, db?: Queryable): Promise<StoredMessage[]> =>
  (await recentAgentHistory(sessionId, limit, db)).messages;

/** Like recentAgentMessages, and also whether older messages were left out. */
export const recentAgentHistory = async (sessionId: string, limit: number, db?: Queryable) => {
  // One extra row tells whether anything older exists.
  const rows = (
    await query<StoredMessage & { id: number }>(
      `SELECT id, role, content, tool_calls AS "toolCalls", tool_call_id AS "toolCallId"
       FROM ai_agent_messages WHERE session_id = $1 ORDER BY id DESC LIMIT $2`,
      [sessionId, limit + 1],
      db,
    )
  ).reverse();
  const more = rows.length > limit;
  const latest = more ? rows.slice(1) : rows;
  const firstUser = latest.findIndex((row) => row.role === "user");
  return {
    messages: (firstUser < 0 ? [] : latest.slice(firstUser)).map(({ id: _id, ...message }): StoredMessage => message),
    // Rows before the first person's message were dropped too.
    earlierOmitted: more || firstUser > 0 || (firstUser < 0 && latest.length > 0),
  };
};

/** One budget check at a time, so simultaneous requests cannot all pass it. */
const BUDGET_LOCK = 4_022_040;

/**
 * Starts a run if today's spend allows it. Runs still in progress count as
 * if they will spend their whole run budget, and the check and the start
 * happen under one lock, so simultaneous requests cannot overshoot the caps.
 */
export const startAgentTaskWithinBudget = (
  sessionId: string,
  model: string,
  actor: AgentActorRef,
  budget: { runMicroUsd: number; perActorDailyMicroUsd: number; dailyMicroUsd: number },
) =>
  withTransaction(async (client): Promise<{ taskId: string } | { exceeded: "actor" | "platform" }> => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [BUDGET_LOCK]);
    const spent = await agentSpendToday(actor, budget.runMicroUsd, client);
    if (spent.all >= budget.dailyMicroUsd) return { exceeded: "platform" };
    if (spent.mine >= budget.perActorDailyMicroUsd) return { exceeded: "actor" };
    // The run records who it is for, so it still counts after the conversation is deleted.
    const row = await queryOne<{ id: string }>(
      `INSERT INTO ai_agent_tasks (session_id, model, agent, actor_type, actor_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [sessionId, model, AGENT_FOR_ACTOR[actor.type], actor.type, actor.id],
      client,
    );
    return { taskId: row!.id };
  });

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
      noNul(call.toolName).slice(0, 100) || "(unnamed)",
      toJson(call.input),
      call.decision,
      call.output === undefined ? null : toJson(call.output),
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
      outcome.error ? noNul(outcome.error).slice(0, 1000) : null,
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
    [taskId, actor.type, actor.id, kind, toJson(details)],
    db,
  );
};

/**
 * Estimated spend today (UTC), in micro-USD: by this actor and across the
 * platform. A run still in progress counts as at least `runningReserve`.
 */
export const agentSpendToday = async (actor: AgentActorRef, runningReserve = 0, db?: Queryable) => {
  const row = await queryOne<{ mine: number; all: number }>(
    `WITH today AS (
       SELECT t.actor_type, t.actor_id,
              CASE WHEN t.status = 'running' THEN GREATEST(t.cost_micro_usd, $3) ELSE t.cost_micro_usd END AS cost
       FROM ai_agent_tasks t
       WHERE t.started_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
     )
     SELECT COALESCE(sum(cost) FILTER (WHERE actor_type = $1 AND actor_id = $2), 0)::bigint AS mine,
            COALESCE(sum(cost), 0)::bigint AS all
     FROM today`,
    [actor.type, actor.id, runningReserve],
    db,
  );
  return { mine: row?.mine ?? 0, all: row?.all ?? 0 };
};

/**
 * Retention: deletes conversations idle longer than `days`. Their messages go,
 * and their tool calls lose their inputs and outputs; the runs stay as the
 * cost record (budgets and AI-activity figures count them).
 */
export const deleteIdleAgentSessions = async (days: number, db?: Queryable) =>
  (
    await query<{ id: string }>(
      "DELETE FROM ai_agent_sessions WHERE last_active_at < now() - make_interval(days => $1) RETURNING id",
      [days],
      db,
    )
  ).length;

/** The actor's most recently active conversation (not one a workflow used), if any. */
export const latestAgentSession = async (actor: AgentActorRef, db?: Queryable) =>
  (
    await queryOne<{ id: string }>(
      `SELECT id FROM ai_agent_sessions WHERE actor_type = $1 AND actor_id = $2
         AND workflow_run_id IS NULL -- a workflow's conversations are not the person's chat
       ORDER BY last_active_at DESC, id LIMIT 1`,
      [actor.type, actor.id],
      db,
    )
  )?.id ?? null;

export interface VisibleMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  createdAt: Date;
}

/**
 * What the person sees of a conversation: their messages and the
 * assistant's answers (not tool calls or results), newest `limit`, oldest
 * first. Scoped to the actor in the same query.
 */
export const visibleAgentMessages = async (sessionId: string, actor: AgentActorRef, limit: number, db?: Queryable) =>
  (
    await query<VisibleMessage>(
      `SELECT m.id, m.role, m.content, m.created_at AS "createdAt"
       FROM ai_agent_messages m JOIN ai_agent_sessions s ON s.id = m.session_id
       WHERE m.session_id = $1 AND s.actor_type = $2 AND s.actor_id = $3
         AND (m.role = 'user' OR (m.role = 'assistant' AND m.tool_calls IS NULL AND m.content <> ''))
       ORDER BY m.id DESC LIMIT $4`,
      [sessionId, actor.type, actor.id, limit],
      db,
    )
  ).reverse();

/** Deletes one of the actor's conversations. False if it is not theirs. */
export const deleteAgentSession = async (sessionId: string, actor: AgentActorRef, db?: Queryable) =>
  (
    await query(
      "DELETE FROM ai_agent_sessions WHERE id = $1 AND actor_type = $2 AND actor_id = $3 RETURNING id",
      [sessionId, actor.type, actor.id],
      db,
    )
  ).length === 1;
