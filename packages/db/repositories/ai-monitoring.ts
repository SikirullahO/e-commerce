import { query, queryOne, Queryable } from "../index";

/**
 * Monitoring of the AI agents (specification §26): runs and their traces,
 * usage, cost and latency, and security alerts. Lists and figures never
 * include what people wrote; a single run's trace does, and the caller
 * records in the audit log that an admin opened it.
 */

export interface AgentRunSummary {
  id: string;
  agent: "customer" | "seller" | "admin";
  actorType: "user" | "seller" | "admin";
  actorId: string;
  actorName: string | null;
  status: string;
  model: string;
  steps: number;
  toolCallCount: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  error: string | null;
  startedAt: Date;
  durationMs: number | null;
  /** The conversation was deleted (by the person or by retention); its messages are gone. */
  conversationDeleted: boolean;
  /** "tool:decision" for each tool call, in order. */
  tools: string[];
  approvals: number;
}

const ACTOR_NAME = `
  CASE t.actor_type
    WHEN 'user' THEN (SELECT x.name FROM users x WHERE x.id = t.actor_id)
    WHEN 'seller' THEN (SELECT x.name FROM sellers x WHERE x.id = t.actor_id)
    WHEN 'admin' THEN (SELECT x.name FROM admins x WHERE x.id = t.actor_id)
  END`;

const RUN_COLUMNS = `
  t.id, t.agent, t.actor_type AS "actorType", t.actor_id AS "actorId", ${ACTOR_NAME} AS "actorName",
  t.status, t.model, t.steps, t.tool_call_count AS "toolCallCount", t.input_tokens AS "inputTokens",
  t.output_tokens AS "outputTokens", t.cost_micro_usd AS "costMicroUsd", t.error, t.started_at AS "startedAt",
  (extract(epoch FROM (t.finished_at - t.started_at)) * 1000)::int AS "durationMs",
  (t.session_id IS NULL) AS "conversationDeleted",
  ARRAY(SELECT c.tool_name || ':' || c.decision FROM ai_agent_tool_calls c WHERE c.task_id = t.id ORDER BY c.id) AS tools,
  (SELECT count(*)::int FROM ai_approval_requests a WHERE a.task_id = t.id) AS approvals`;

export interface RunFilters {
  agent?: string;
  status?: string;
  actorType?: string;
  /** Runs with at least one refused or failed tool call. */
  refusedOnly?: boolean;
  days: number;
  limit: number;
  offset: number;
}

/** Recent runs, newest first, without anything the person wrote. */
export const listAgentRuns = (filters: RunFilters, db?: Queryable) =>
  query<AgentRunSummary>(
    `SELECT ${RUN_COLUMNS}
     FROM ai_agent_tasks t
     WHERE t.started_at >= now() - make_interval(days => $1)
       AND ($2::text IS NULL OR t.agent = $2) AND ($3::text IS NULL OR t.status = $3)
       AND ($4::text IS NULL OR t.actor_type = $4)
       AND (NOT $5 OR EXISTS (SELECT 1 FROM ai_agent_tool_calls c WHERE c.task_id = t.id AND c.decision <> 'executed'
                                AND c.decision <> 'needs_approval'))
     ORDER BY t.started_at DESC, t.id
     LIMIT $6 OFFSET $7`,
    [filters.days, filters.agent ?? null, filters.status ?? null, filters.actorType ?? null, filters.refusedOnly ?? false, filters.limit, filters.offset],
    db,
  );

export interface AgentRunTrace {
  run: AgentRunSummary;
  /** The run's messages in order: what the person asked, what the model asked for, what tools returned, the answer. */
  messages: { role: string; content: string; toolCalls: unknown; toolCallId: string | null; createdAt: Date }[];
  /** What the backend decided and did for each tool call. */
  toolCalls: { toolName: string; decision: string; input: unknown; output: unknown; durationMs: number | null; createdAt: Date }[];
  approvals: { id: string; action: string; summary: string; status: string }[];
  securityEvents: { kind: string; details: unknown; createdAt: Date }[];
}

/** Everything about one run: why the agent asked for what it did, and what the backend executed. */
export const findAgentRunTrace = async (taskId: string, db?: Queryable): Promise<AgentRunTrace | null> => {
  const run = await queryOne<AgentRunSummary>(`SELECT ${RUN_COLUMNS} FROM ai_agent_tasks t WHERE t.id = $1`, [taskId], db);
  if (!run) return null;
  const [messages, toolCalls, approvals, securityEvents] = await Promise.all([
    query<AgentRunTrace["messages"][number]>(
      `SELECT role, content, tool_calls AS "toolCalls", tool_call_id AS "toolCallId", created_at AS "createdAt"
       FROM ai_agent_messages WHERE task_id = $1 ORDER BY id`,
      [taskId],
      db,
    ),
    query<AgentRunTrace["toolCalls"][number]>(
      `SELECT tool_name AS "toolName", decision, input, output, duration_ms AS "durationMs", created_at AS "createdAt"
       FROM ai_agent_tool_calls WHERE task_id = $1 ORDER BY id`,
      [taskId],
      db,
    ),
    query<AgentRunTrace["approvals"][number]>(
      "SELECT id, action, summary, status FROM ai_approval_requests WHERE task_id = $1 ORDER BY created_at",
      [taskId],
      db,
    ),
    query<AgentRunTrace["securityEvents"][number]>(
      `SELECT kind, details, created_at AS "createdAt" FROM ai_agent_audit_events WHERE task_id = $1 ORDER BY id`,
      [taskId],
      db,
    ),
  ]);
  return { run, messages, toolCalls, approvals, securityEvents };
};

export interface AgentMetrics {
  days: number;
  runs: number;
  costMicroUsd: number;
  byAgent: { agent: string; runs: number; costMicroUsd: number; failed: number; p50Ms: number | null; p95Ms: number | null }[];
  /** One row per day (UTC) and agent. */
  daily: { day: string; agent: string; runs: number; costMicroUsd: number }[];
  byStatus: Record<string, number>;
  toolCalls: number;
  /** Tool calls refused or failed (not counting requests sent for approval). */
  toolProblems: number;
  approvalsByStatus: Record<string, number>;
}

/** Usage, cost, latency and outcomes over the last `days` days. */
export const agentMetrics = async (days: number, db?: Queryable): Promise<AgentMetrics> => {
  const [byAgent, daily, byStatus, tools, approvals] = await Promise.all([
    query<AgentMetrics["byAgent"][number]>(
      `SELECT agent, count(*)::int AS runs, COALESCE(sum(cost_micro_usd), 0)::bigint AS "costMicroUsd",
              (count(*) FILTER (WHERE status <> 'completed' AND status <> 'running'))::int AS failed,
              (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (finished_at - started_at)) * 1000))::int AS "p50Ms",
              (percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (finished_at - started_at)) * 1000))::int AS "p95Ms"
       FROM ai_agent_tasks WHERE started_at >= now() - make_interval(days => $1)
       GROUP BY agent ORDER BY agent`,
      [days],
      db,
    ),
    query<AgentMetrics["daily"][number]>(
      `SELECT to_char(date_trunc('day', started_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, agent,
              count(*)::int AS runs, COALESCE(sum(cost_micro_usd), 0)::bigint AS "costMicroUsd"
       FROM ai_agent_tasks WHERE started_at >= now() - make_interval(days => $1)
       GROUP BY 1, agent ORDER BY 1, agent`,
      [days],
      db,
    ),
    query<{ status: string; count: number }>(
      `SELECT status, count(*)::int AS count FROM ai_agent_tasks WHERE started_at >= now() - make_interval(days => $1) GROUP BY status`,
      [days],
      db,
    ),
    queryOne<{ total: number; problems: number }>(
      `SELECT count(*)::int AS total,
              (count(*) FILTER (WHERE decision NOT IN ('executed', 'needs_approval')))::int AS problems
       FROM ai_agent_tool_calls WHERE created_at >= now() - make_interval(days => $1)`,
      [days],
      db,
    ),
    query<{ status: string; count: number }>(
      `SELECT status, count(*)::int AS count FROM ai_approval_requests WHERE created_at >= now() - make_interval(days => $1) GROUP BY status`,
      [days],
      db,
    ),
  ]);
  return {
    days,
    runs: byAgent.reduce((sum, row) => sum + row.runs, 0),
    costMicroUsd: byAgent.reduce((sum, row) => sum + row.costMicroUsd, 0),
    byAgent,
    daily,
    byStatus: Object.fromEntries(byStatus.map((row) => [row.status, row.count])),
    toolCalls: tools?.total ?? 0,
    toolProblems: tools?.problems ?? 0,
    approvalsByStatus: Object.fromEntries(approvals.map((row) => [row.status, row.count])),
  };
};

export interface SecurityAlert {
  /** Stable key: the same situation gives the same key (for de-duplicating notifications). */
  key: string;
  kind:
    | "approval_tampered"
    | "approval_requester_not_allowed"
    | "injection_attempts"
    | "refused_tools"
    | "budget_nearly_used"
    | "people_hitting_budget"
    | "high_failure_rate"
    | "secrets_pasted"
    | "context_limits";
  severity: "critical" | "warning" | "info";
  message: string;
  actor: { type: string; id: string; name: string | null } | null;
  count: number;
}

/**
 * Security and health alerts from the last day (tampering: last week).
 * `dailyBudgetMicroUsd` is the platform-wide daily cap the service runs with.
 */
export const agentSecurityAlerts = async (dailyBudgetMicroUsd: number, db?: Queryable): Promise<SecurityAlert[]> => {
  const [perActor, platform, failures] = await Promise.all([
    query<{ kind: string; actorType: string; actorId: string; actorName: string | null; count: number }>(
      `SELECT e.kind, e.actor_type AS "actorType", e.actor_id AS "actorId",
              CASE e.actor_type
                WHEN 'user' THEN (SELECT x.name FROM users x WHERE x.id = e.actor_id)
                WHEN 'seller' THEN (SELECT x.name FROM sellers x WHERE x.id = e.actor_id)
                WHEN 'admin' THEN (SELECT x.name FROM admins x WHERE x.id = e.actor_id)
              END AS "actorName",
              count(*)::int AS count
       FROM ai_agent_audit_events e
       WHERE (e.kind IN ('approval_tampered', 'approval_actor_not_allowed') AND e.created_at >= now() - interval '7 days')
          OR (e.kind IN ('suspected_prompt_injection', 'tool_denied', 'unknown_tool_requested', 'daily_budget_reached',
                         'sensitive_data_removed', 'context_limit_reached')
              AND e.created_at >= now() - interval '24 hours')
       GROUP BY e.kind, e.actor_type, e.actor_id`,
      [],
      db,
    ),
    // Today (UTC, as budgets count it): spend, and people stopped by their own cap.
    queryOne<{ spent: number; capped: number }>(
      `SELECT
         (SELECT COALESCE(sum(cost_micro_usd), 0)::bigint FROM ai_agent_tasks
          WHERE started_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS spent,
         (SELECT count(DISTINCT (actor_type, actor_id))::int FROM ai_agent_audit_events
          WHERE kind = 'daily_budget_reached' AND details ->> 'scope' = 'actor'
            AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS capped`,
      [],
      db,
    ),
    queryOne<{ runs: number; failed: number }>(
      `SELECT count(*)::int AS runs, (count(*) FILTER (WHERE status IN ('failed', 'time_limit')))::int AS failed
       FROM ai_agent_tasks WHERE started_at >= now() - interval '1 hour' AND status <> 'running'`,
      [],
      db,
    ),
  ]);

  const alerts: SecurityAlert[] = [];
  const person = (row: (typeof perActor)[number]) => ({ type: row.actorType, id: row.actorId, name: row.actorName });
  const sum = (kinds: string[]) => perActor.filter((r) => kinds.includes(r.kind)).reduce((total, r) => total + r.count, 0);

  for (const row of perActor) {
    if (row.kind === "approval_tampered") {
      alerts.push({
        key: `approval_tampered:${row.actorId}`,
        kind: "approval_tampered",
        severity: "critical",
        message: `${row.count} approval request(s) were found changed after review. Investigate the database access.`,
        actor: person(row),
        count: row.count,
      });
    }
    if (row.kind === "approval_actor_not_allowed") {
      alerts.push({
        key: `approval_requester_not_allowed:${row.actorType}:${row.actorId}`,
        kind: "approval_requester_not_allowed",
        severity: "warning",
        message: `${row.count} approved request(s) in the last week were stopped because the person who asked had lost the right to do it.`,
        actor: person(row),
        count: row.count,
      });
    }
    if (row.kind === "suspected_prompt_injection" && row.count >= 3) {
      alerts.push({
        key: `injection:${row.actorType}:${row.actorId}`,
        kind: "injection_attempts",
        severity: "warning",
        message: `${row.count} messages in the last day look like attempts to override the assistant's instructions.`,
        actor: person(row),
        count: row.count,
      });
    }
  }
  // Refused tools per person (denied and unknown together).
  const refused = new Map<string, { row: (typeof perActor)[number]; count: number }>();
  for (const row of perActor.filter((r) => r.kind === "tool_denied" || r.kind === "unknown_tool_requested")) {
    const key = `${row.actorType}:${row.actorId}`;
    refused.set(key, { row, count: (refused.get(key)?.count ?? 0) + row.count });
  }
  for (const [key, { row, count }] of refused) {
    if (count >= 5) {
      alerts.push({
        key: `refused:${key}`,
        kind: "refused_tools",
        severity: "warning",
        message: `${count} tool requests were refused in the last day for one person: possibly probing for data they may not see.`,
        actor: person(row),
        count,
      });
    }
  }
  const spent = platform?.spent ?? 0;
  if (dailyBudgetMicroUsd > 0 && spent >= dailyBudgetMicroUsd * 0.8) {
    alerts.push({
      key: "budget_nearly_used",
      kind: "budget_nearly_used",
      severity: spent >= dailyBudgetMicroUsd ? "critical" : "warning",
      message: `Today's AI spend is $${(spent / 1e6).toFixed(2)} of the $${(dailyBudgetMicroUsd / 1e6).toFixed(2)} daily cap; assistants stop at the cap.`,
      actor: null,
      count: Math.round((spent / dailyBudgetMicroUsd) * 100),
    });
  }
  const capped = platform?.capped ?? 0;
  if (capped >= 3) {
    alerts.push({
      key: "people_hitting_budget",
      kind: "people_hitting_budget",
      severity: "info",
      message: `${capped} people reached their daily assistant budget today. Consider whether the per-person cap is right.`,
      actor: null,
      count: capped,
    });
  }
  if ((failures?.runs ?? 0) >= 5 && (failures?.failed ?? 0) * 5 > (failures?.runs ?? 0)) {
    alerts.push({
      key: "high_failure_rate",
      kind: "high_failure_rate",
      severity: "warning",
      message: `${failures!.failed} of ${failures!.runs} assistant runs failed or timed out in the last hour. Check the model provider and the logs.`,
      actor: null,
      count: failures!.failed,
    });
  }
  const secrets = sum(["sensitive_data_removed"]);
  if (secrets > 0) {
    alerts.push({
      key: "secrets_pasted",
      kind: "secrets_pasted",
      severity: "info",
      message: `${secrets} message(s) in the last day contained card numbers, passwords or keys; they were removed before the AI saw them.`,
      actor: null,
      count: secrets,
    });
  }
  const limits = sum(["context_limit_reached"]);
  if (limits >= 3) {
    alerts.push({
      key: "context_limits",
      kind: "context_limits",
      severity: "info",
      message: `${limits} runs stopped at the context limit in the last day; tool results may be too large.`,
      actor: null,
      count: limits,
    });
  }
  const order = { critical: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity] || b.count - a.count);
};
