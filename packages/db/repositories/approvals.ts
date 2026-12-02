import { PoolClient } from "pg";
import { query, queryOne, Queryable, withTransaction } from "../index";
import { noNul, toJsonb as toJson } from "../text";
import { Actor as AdminActor, recordAuditEvent } from "./admins";
import type { AgentName, ActorType } from "./agents";

/**
 * Approval requests for actions AI agents propose. This module stores them
 * and moves them through their states, each change in a transaction with
 * its event. Who may decide is checked here, against the locked row, so two
 * decisions on one request cannot both succeed.
 */

export type ApprovalMode = "confirm" | "review" | "forbidden";
export type ApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "cancelled"
  | "executing"
  | "completed"
  | "failed";
export type ApprovalRisk = "low" | "medium" | "high";

export interface ApprovalPolicy {
  action: string;
  description: string;
  mode: ApprovalMode;
  reviewPermission: string | null;
  reviewAboveMinor: number | null;
  expiresMinutes: number;
  updatedAt: Date;
}

export interface ApprovalRequest {
  id: string;
  agent: AgentName;
  actorType: ActorType;
  actorId: string;
  sessionId: string | null;
  taskId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  params: Record<string, unknown>;
  paramsHash: string;
  expected: Record<string, unknown>;
  summary: string;
  changes: { field: string; from: unknown; to: unknown }[];
  reason: string | null;
  policyChecks: string[];
  risk: ApprovalRisk;
  amountMinor: number | null;
  approver: "actor" | "admin";
  reviewPermission: string | null;
  status: ApprovalStatus;
  expiresAt: Date;
  decidedByType: ActorType | null;
  decidedById: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  result: unknown;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ApprovalEvent {
  id: number;
  fromStatus: ApprovalStatus | null;
  toStatus: ApprovalStatus;
  byType: ActorType | "system";
  byId: string | null;
  details: Record<string, unknown>;
  createdAt: Date;
}

/** A person deciding, from their authenticated session. */
export interface Decider {
  type: ActorType;
  id: string;
  /** For admins: their current permissions. */
  permissions?: readonly string[];
}

const POLICY_COLUMNS = `action, description, mode, review_permission AS "reviewPermission",
  review_above_minor AS "reviewAboveMinor", expires_minutes AS "expiresMinutes", updated_at AS "updatedAt"`;

const REQUEST_COLUMNS = `id, agent, actor_type AS "actorType", actor_id AS "actorId", session_id AS "sessionId",
  task_id AS "taskId", action, resource_type AS "resourceType", resource_id AS "resourceId", params,
  params_hash AS "paramsHash", expected, summary, changes, reason, policy_checks AS "policyChecks", risk,
  amount_minor AS "amountMinor", approver, review_permission AS "reviewPermission", status,
  expires_at AS "expiresAt", decided_by_type AS "decidedByType", decided_by_id AS "decidedById",
  decided_at AS "decidedAt", decision_note AS "decisionNote", result, error,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const clip = (text: string, max: number) => {
  const clean = noNul(text);
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

const addEvent = (
  db: Queryable,
  requestId: string,
  from: ApprovalStatus | null,
  to: ApprovalStatus,
  by: { type: ActorType | "system"; id: string | null },
  details: Record<string, unknown> = {},
) =>
  query(
    `INSERT INTO ai_approval_events (request_id, from_status, to_status, by_type, by_id, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [requestId, from, to, by.type, by.id, toJson(details)],
    db,
  );

const SYSTEM = { type: "system" as const, id: null };

/** The same system event for many requests, in one statement. */
const addSystemEvents = async (
  db: Queryable,
  requestIds: string[],
  from: ApprovalStatus,
  to: ApprovalStatus,
  details: Record<string, unknown>,
) => {
  if (requestIds.length === 0) return;
  await query(
    `INSERT INTO ai_approval_events (request_id, from_status, to_status, by_type, by_id, details)
     SELECT id, $2, $3, 'system', NULL, $4::jsonb FROM unnest($1::uuid[]) AS id`,
    [requestIds, from, to, toJson(details)],
    db,
  );
};

// --------------------------------------------------------------- policies

export const findApprovalPolicy = (action: string, db?: Queryable) =>
  queryOne<ApprovalPolicy>(`SELECT ${POLICY_COLUMNS} FROM ai_approval_policies WHERE action = $1`, [action], db);

export const listApprovalPolicies = (db?: Queryable) =>
  query<ApprovalPolicy>(`SELECT ${POLICY_COLUMNS} FROM ai_approval_policies ORDER BY action`, [], db);

export class ApprovalPolicyError extends Error {
  constructor(public readonly code: "not_found" | "invalid") {
    super(code);
  }
}

/**
 * Changes a policy (admins who manage admins only, checked by the caller),
 * recorded in the admin audit log. The database refuses unlocking actions
 * agents must never take.
 */
export const updateApprovalPolicy = (
  actor: AdminActor,
  action: string,
  input: { mode: ApprovalMode; reviewPermission: string | null; reviewAboveMinor: number | null; expiresMinutes: number },
) =>
  withTransaction(async (client) => {
    const before = await queryOne<ApprovalPolicy>(
      `SELECT ${POLICY_COLUMNS} FROM ai_approval_policies WHERE action = $1 FOR UPDATE`,
      [action],
      client,
    );
    if (!before) throw new ApprovalPolicyError("not_found");
    try {
      await client.query("SAVEPOINT policy_update");
      await client.query(
        `UPDATE ai_approval_policies
         SET mode = $2, review_permission = $3, review_above_minor = $4, expires_minutes = $5,
             updated_by = $6, updated_at = now()
         WHERE action = $1`,
        [action, input.mode, input.reviewPermission, input.reviewAboveMinor, input.expiresMinutes, actor.id],
      );
    } catch (error) {
      // check_violation / foreign_key_violation: a policy the rules do not allow.
      const code = (error as { code?: string }).code;
      if (code === "23514" || code === "23503") {
        await client.query("ROLLBACK TO SAVEPOINT policy_update");
        throw new ApprovalPolicyError("invalid");
      }
      throw error;
    }
    const after = (await findApprovalPolicy(action, client))!;
    await recordAuditEvent(client, actor, {
      action: "agent.approval_policy_updated",
      targetType: "ai_approval_policy",
      targetId: null,
      details: {
        action,
        before: { mode: before.mode, reviewPermission: before.reviewPermission, reviewAboveMinor: before.reviewAboveMinor, expiresMinutes: before.expiresMinutes },
        after: { mode: after.mode, reviewPermission: after.reviewPermission, reviewAboveMinor: after.reviewAboveMinor, expiresMinutes: after.expiresMinutes },
      },
    });
    return after;
  });

// ---------------------------------------------------------------- requests

export interface NewApprovalRequest {
  agent: AgentName;
  actor: { type: ActorType; id: string };
  sessionId: string | null;
  taskId: string | null;
  action: string;
  resource: { type: string; id: string };
  params: Record<string, unknown>;
  paramsHash: string;
  expected: Record<string, unknown>;
  summary: string;
  changes: { field: string; from: unknown; to: unknown }[];
  reason: string | null;
  policyChecks: string[];
  risk: ApprovalRisk;
  amountMinor: number | null;
  approver: "actor" | "admin";
  reviewPermission: string | null;
  expiresMinutes: number;
}

/**
 * Creates a pending request, or returns the open one for the same exact
 * proposal (so a repeated tool call does not create a second request).
 */
export const createApprovalRequest = (input: NewApprovalRequest) =>
  withTransaction(async (client) => {
    // An identical request past its time is closed first, so a new one is made
    // (the expiry job runs only once a minute).
    const stale = await query<{ id: string }>(
      `UPDATE ai_approval_requests SET status = 'expired'
       WHERE actor_type = $1 AND actor_id = $2 AND params_hash = $3 AND status = 'pending' AND expires_at <= now()
       RETURNING id`,
      [input.actor.type, input.actor.id, input.paramsHash],
      client,
    );
    await addSystemEvents(client, stale.map((row) => row.id), "pending", "expired", {});
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await insertOrReuse(client, input);
      if (result) return result;
    }
    throw new Error("Could not create the approval request; try again.");
  });

const insertOrReuse = async (client: PoolClient, input: NewApprovalRequest) => {
  {
    const created = await queryOne<ApprovalRequest>(
      `INSERT INTO ai_approval_requests
         (agent, actor_type, actor_id, session_id, task_id, action, resource_type, resource_id, params,
          params_hash, expected, summary, changes, reason, policy_checks, risk, amount_minor, approver,
          review_permission, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11::jsonb, $12, $13::jsonb, $14, $15::jsonb,
               $16, $17, $18, $19, now() + make_interval(mins => $20))
       ON CONFLICT (actor_type, actor_id, params_hash) WHERE status = 'pending' DO NOTHING
       RETURNING ${REQUEST_COLUMNS}`,
      [
        input.agent,
        input.actor.type,
        input.actor.id,
        input.sessionId,
        input.taskId,
        input.action,
        clip(input.resource.type, 40),
        clip(input.resource.id, 100),
        toJson(input.params),
        input.paramsHash,
        toJson(input.expected),
        clip(input.summary, 500),
        toJson(input.changes),
        input.reason ? clip(input.reason, 500) : null,
        toJson(input.policyChecks),
        input.risk,
        input.amountMinor,
        input.approver,
        input.reviewPermission,
        input.expiresMinutes,
      ],
      client,
    );
    if (created) {
      await addEvent(client, created.id, null, "pending", input.actor, { taskId: input.taskId });
      return { request: created, reused: false };
    }
    const open = await queryOne<ApprovalRequest>(
      `SELECT ${REQUEST_COLUMNS} FROM ai_approval_requests
       WHERE actor_type = $1 AND actor_id = $2 AND params_hash = $3 AND status = 'pending'`,
      [input.actor.type, input.actor.id, input.paramsHash],
      client,
    );
    // Null if the open one was decided in the meantime: the caller tries again.
    return open ? { request: open, reused: true } : null;
  }
};

/** Cancels a pending request the system made by mistake (e.g. after the agent gave up). */
export const cancelApprovalRequestBySystem = (id: string, reason: string) =>
  withTransaction(async (client) => {
    const cancelled = await queryOne<{ id: string }>(
      `UPDATE ai_approval_requests SET status = 'cancelled', decision_note = $2
       WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id, clip(reason, 500)],
      client,
    );
    if (cancelled) await addEvent(client, id, "pending", "cancelled", SYSTEM, { reason: clip(reason, 300) });
    return cancelled !== null;
  });

/** Whether this person may see the request: its requester, or an admin able to review it. */
export const canViewApproval = (request: ApprovalRequest, who: Decider) =>
  (who.type === request.actorType && who.id === request.actorId) ||
  (who.type === "admin" &&
    request.approver === "admin" &&
    request.reviewPermission !== null &&
    (who.permissions ?? []).includes(request.reviewPermission));

/** The request if this person may see it (otherwise null, as if it did not exist). */
export const findApprovalRequestFor = async (id: string, who: Decider, db?: Queryable) => {
  const request = await queryOne<ApprovalRequest>(`SELECT ${REQUEST_COLUMNS} FROM ai_approval_requests WHERE id = $1`, [id], db);
  return request && canViewApproval(request, who) ? request : null;
};

export const listApprovalEvents = (requestId: string, db?: Queryable) =>
  query<ApprovalEvent>(
    `SELECT id, from_status AS "fromStatus", to_status AS "toStatus", by_type AS "byType", by_id AS "byId",
            details, created_at AS "createdAt"
     FROM ai_approval_events WHERE request_id = $1 ORDER BY id`,
    [requestId],
    db,
  );

/** The requests an agent made for this person, newest first. */
export const listMyApprovalRequests = (
  actor: { type: ActorType; id: string },
  options: { status?: ApprovalStatus; limit: number; offset: number },
  db?: Queryable,
) =>
  query<ApprovalRequest>(
    `SELECT ${REQUEST_COLUMNS} FROM ai_approval_requests
     WHERE actor_type = $1 AND actor_id = $2 AND ($3::text IS NULL OR status = $3)
     ORDER BY created_at DESC, id LIMIT $4 OFFSET $5`,
    [actor.type, actor.id, options.status ?? null, options.limit, options.offset],
    db,
  );

/** Requests waiting for (or decided by) admin review that this admin's permissions cover. */
export const listReviewApprovalRequests = (
  permissions: readonly string[],
  filters: { status?: ApprovalStatus; agent?: AgentName; action?: string; risk?: ApprovalRisk; limit: number; offset: number },
  db?: Queryable,
) =>
  query<ApprovalRequest>(
    `SELECT ${REQUEST_COLUMNS} FROM ai_approval_requests
     WHERE approver = 'admin' AND review_permission = ANY($1::text[])
       AND ($2::text IS NULL OR status = $2) AND ($3::text IS NULL OR agent = $3)
       AND ($4::text IS NULL OR action = $4) AND ($5::text IS NULL OR risk = $5)
     ORDER BY created_at DESC, id LIMIT $6 OFFSET $7`,
    [
      [...permissions],
      filters.status ?? null,
      filters.agent ?? null,
      filters.action ?? null,
      filters.risk ?? null,
      filters.limit,
      filters.offset,
    ],
    db,
  );

// ------------------------------------------------------- admin dashboard

/** Admins with the audit-log permission may look at every request (never decide them for that reason). */
export const canAuditApprovals = (who: Decider) => who.type === "admin" && (who.permissions ?? []).includes("view_audit_log");

/** Who asked and who decided, by name, for the admin dashboard (never sent to a model). */
export interface AdminApprovalRequest extends ApprovalRequest {
  requesterName: string | null;
  requesterEmail: string | null;
  deciderName: string | null;
}

export interface AdminApprovalEvent extends ApprovalEvent {
  byName: string | null;
}

/** A person's name and email from whichever account table their type points to. */
const personSql = (typeCol: string, idCol: string, field: "name" | "email") => `
  CASE ${typeCol}
    WHEN 'user' THEN (SELECT x.${field} FROM users x WHERE x.id = ${idCol})
    WHEN 'seller' THEN (SELECT x.${field} FROM sellers x WHERE x.id = ${idCol})
    WHEN 'admin' THEN (SELECT x.${field} FROM admins x WHERE x.id = ${idCol})
  END`;

const WITH_PEOPLE = `
  SELECT r.*, ${personSql('r."actorType"', 'r."actorId"', "name")} AS "requesterName",
         ${personSql('r."actorType"', 'r."actorId"', "email")} AS "requesterEmail",
         ${personSql('r."decidedByType"', 'r."decidedById"', "name")} AS "deciderName"
  FROM (SELECT ${REQUEST_COLUMNS} FROM ai_approval_requests) r`;

export interface AdminApprovalFilters {
  /** review: requests this admin's permissions let them decide; all: every request (auditors). */
  scope: "review" | "all";
  status?: ApprovalStatus;
  agent?: AgentName;
  action?: string;
  risk?: ApprovalRisk;
  actorType?: ActorType;
  /** Part of the requester's name or email. */
  requester?: string;
  limit: number;
  offset: number;
}

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Requests for the admin dashboard, newest first. The caller checks that `all` is allowed. */
export const listApprovalRequestsForAdmin = (permissions: readonly string[], filters: AdminApprovalFilters, db?: Queryable) =>
  query<AdminApprovalRequest>(
    `SELECT * FROM (${WITH_PEOPLE}) p
     WHERE ($1 = 'all' OR (p.approver = 'admin' AND p."reviewPermission" = ANY($2::text[])))
       AND ($3::text IS NULL OR p.status = $3) AND ($4::text IS NULL OR p.agent = $4)
       AND ($5::text IS NULL OR p.action = $5) AND ($6::text IS NULL OR p.risk = $6)
       AND ($7::text IS NULL OR p."actorType" = $7)
       AND ($8::text IS NULL OR p."requesterName" ILIKE $8 OR p."requesterEmail" ILIKE $8)
     ORDER BY p."createdAt" DESC, p.id
     LIMIT $9 OFFSET $10`,
    [
      filters.scope,
      [...permissions],
      filters.status ?? null,
      filters.agent ?? null,
      filters.action ?? null,
      filters.risk ?? null,
      filters.actorType ?? null,
      filters.requester ? `%${escapeLike(filters.requester)}%` : null,
      filters.limit,
      filters.offset,
    ],
    db,
  );

/**
 * One request with its full history for an admin who may review it or
 * audit requests; null otherwise (as if it did not exist).
 */
export const findApprovalRequestForAdmin = async (id: string, who: Decider, db?: Queryable) => {
  const request = await queryOne<AdminApprovalRequest>(`SELECT * FROM (${WITH_PEOPLE}) p WHERE p.id = $1`, [id], db);
  if (!request || !(canViewApproval(request, who) || canAuditApprovals(who))) return null;
  const events = await query<AdminApprovalEvent>(
    `SELECT e.id, e.from_status AS "fromStatus", e.to_status AS "toStatus", e.by_type AS "byType", e.by_id AS "byId",
            e.details, e.created_at AS "createdAt", ${personSql("e.by_type", "e.by_id", "name")} AS "byName"
     FROM ai_approval_events e WHERE e.request_id = $1 ORDER BY e.id`,
    [id],
    db,
  );
  return { request, events };
};

/** Whether this admin can approve or reject the request now (the server checks again when they do). */
export const canDecideApproval = (request: ApprovalRequest, who: Decider) =>
  request.status === "pending" &&
  request.approver === "admin" &&
  who.type === "admin" &&
  request.reviewPermission !== null &&
  (who.permissions ?? []).includes(request.reviewPermission) &&
  !(request.actorType === "admin" && request.actorId === who.id);

// --------------------------------------------------------------- decisions

export type DecisionOutcome =
  /** Approved and handed to execution (status is now executing). */
  | { outcome: "execute"; request: ApprovalRequest }
  /** The decision was recorded (rejected or cancelled). */
  | { outcome: "decided"; request: ApprovalRequest }
  /** Already decided the same way earlier: nothing changed (a repeated click). */
  | { outcome: "unchanged"; request: ApprovalRequest }
  /** Already decided differently (e.g. rejecting a request that was carried out). */
  | { outcome: "conflict"; request: ApprovalRequest }
  | { outcome: "expired"; request: ApprovalRequest }
  /** Not this person's to decide, or no such request. */
  | { outcome: "not_found" }
  | { outcome: "forbidden"; reason: string };

/**
 * Applies a person's decision to a pending request: approve (moves it to
 * executing), reject or cancel. Locks the row, so only one decision wins.
 */
export const decideApprovalRequest = (
  id: string,
  decider: Decider,
  decision: "approve" | "reject" | "cancel",
  note: string | null = null,
): Promise<DecisionOutcome> =>
  withTransaction(async (client: PoolClient): Promise<DecisionOutcome> => {
    const request = await queryOne<ApprovalRequest>(
      `SELECT ${REQUEST_COLUMNS} FROM ai_approval_requests WHERE id = $1 FOR UPDATE`,
      [id],
      client,
    );
    if (!request || !canViewApproval(request, decider)) return { outcome: "not_found" };

    const isRequester = decider.type === request.actorType && decider.id === request.actorId;
    if (decision === "cancel") {
      if (!isRequester) return { outcome: "forbidden", reason: "Only the person who asked can cancel this." };
    } else if (request.approver === "actor") {
      if (!isRequester) return { outcome: "forbidden", reason: "Only the person who asked can confirm this." };
    } else if (isRequester) {
      // Four eyes: an admin never approves their own agent's request.
      return { outcome: "forbidden", reason: "Someone else at Ebuy must review this. You can cancel it." };
    }

    if (request.status !== "pending") {
      const same =
        decision === "approve"
          ? ["approved", "executing", "completed", "failed"].includes(request.status)
          : request.status === (decision === "reject" ? "rejected" : "cancelled");
      return { outcome: same ? "unchanged" : "conflict", request };
    }
    if (request.expiresAt.getTime() <= Date.now()) {
      const expired = await queryOne<ApprovalRequest>(
        `UPDATE ai_approval_requests SET status = 'expired' WHERE id = $1 RETURNING ${REQUEST_COLUMNS}`,
        [id],
        client,
      );
      await addEvent(client, id, "pending", "expired", SYSTEM);
      return { outcome: "expired", request: expired! };
    }

    const by = { type: decider.type, id: decider.id };
    const cleanNote = note ? clip(note.trim(), 500) || null : null;
    if (decision === "approve") {
      await query(
        `UPDATE ai_approval_requests
         SET status = 'approved', decided_by_type = $2, decided_by_id = $3, decided_at = now(), decision_note = $4
         WHERE id = $1`,
        [id, decider.type, decider.id, cleanNote],
        client,
      );
      await addEvent(client, id, "pending", "approved", by, cleanNote ? { note: cleanNote } : {});
      const executing = await queryOne<ApprovalRequest>(
        `UPDATE ai_approval_requests SET status = 'executing' WHERE id = $1 RETURNING ${REQUEST_COLUMNS}`,
        [id],
        client,
      );
      await addEvent(client, id, "approved", "executing", SYSTEM);
      return { outcome: "execute", request: executing! };
    }

    const status: ApprovalStatus = decision === "reject" ? "rejected" : "cancelled";
    const decided =
      decision === "reject"
        ? await queryOne<ApprovalRequest>(
            `UPDATE ai_approval_requests
             SET status = 'rejected', decided_by_type = $2, decided_by_id = $3, decided_at = now(), decision_note = $4
             WHERE id = $1 RETURNING ${REQUEST_COLUMNS}`,
            [id, decider.type, decider.id, cleanNote],
            client,
          )
        : await queryOne<ApprovalRequest>(
            `UPDATE ai_approval_requests SET status = 'cancelled', decision_note = $2 WHERE id = $1 RETURNING ${REQUEST_COLUMNS}`,
            [id, cleanNote],
            client,
          );
    await addEvent(client, id, "pending", status, by, cleanNote ? { note: cleanNote } : {});
    return { outcome: "decided", request: decided! };
  });

/** Marks an executing request completed, inside the transaction that made the change. */
export const completeApprovalRequest = async (client: Queryable, id: string, result: unknown) => {
  const done = await queryOne<ApprovalRequest>(
    `UPDATE ai_approval_requests SET status = 'completed', result = $2::jsonb
     WHERE id = $1 AND status = 'executing' RETURNING ${REQUEST_COLUMNS}`,
    [id, toJson(result)],
    client,
  );
  if (!done) throw new Error("The approval request is no longer executing.");
  await addEvent(client, id, "executing", "completed", SYSTEM);
  return done;
};

/** Marks an executing request failed (nothing was changed). */
export const failApprovalRequest = (id: string, error: string) =>
  withTransaction(async (client) => {
    const failed = await queryOne<ApprovalRequest>(
      `UPDATE ai_approval_requests SET status = 'failed', error = $2
       WHERE id = $1 AND status = 'executing' RETURNING ${REQUEST_COLUMNS}`,
      [id, clip(error, 1000)],
      client,
    );
    if (failed) await addEvent(client, id, "executing", "failed", SYSTEM, { error: clip(error, 300) });
    return failed;
  });

/**
 * Expires pending requests past their time, and fails requests left
 * executing by a crash (execution and completion share one transaction, so
 * such a request changed nothing).
 */
export const expireApprovalRequests = (stuckMinutes = 10) =>
  withTransaction(async (client) => {
    const expired = await query<{ id: string }>(
      `UPDATE ai_approval_requests SET status = 'expired'
       WHERE status = 'pending' AND expires_at <= now() RETURNING id`,
      [],
      client,
    );
    await addSystemEvents(client, expired.map((row) => row.id), "pending", "expired", {});
    const stuck = await query<{ id: string }>(
      `UPDATE ai_approval_requests SET status = 'failed', error = 'Interrupted before it finished; nothing was changed.'
       WHERE status = 'executing' AND updated_at < now() - make_interval(mins => $1) RETURNING id`,
      [stuckMinutes],
      client,
    );
    await addSystemEvents(client, stuck.map((row) => row.id), "executing", "failed", { error: "interrupted" });
    return { expired: expired.length, failed: stuck.length };
  });
