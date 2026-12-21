import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  ApprovalPolicyError,
  ApprovalRequest,
  ApprovalRisk,
  ApprovalStatus,
  Decider,
  AdminApprovalRequest,
  canAuditApprovals,
  canDecideApproval,
  findApprovalRequestFor,
  findApprovalRequestForAdmin,
  listApprovalRequestsForAdmin,
  listApprovalEvents,
  listApprovalPolicies,
  listMyApprovalRequests,
  updateApprovalPolicy,
} from "@packages/db/repositories/approvals";
import type { AgentName } from "@packages/db/repositories/agents";
import { isUuid } from "@packages/utils/ids";
import { approvals } from "../config";

/**
 * Approval requests over HTTP. The decider always comes from the signed-in
 * session (each role with its own cookie), never from the request body. The
 * agents themselves have no route here: only people decide.
 */

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

const STATUSES: readonly ApprovalStatus[] = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "cancelled",
  "executing",
  "completed",
  "failed",
];
const AGENTS: readonly AgentName[] = ["customer", "seller", "admin"];
const RISKS: readonly ApprovalRisk[] = ["low", "medium", "high"];

const deciderOf = (req: Request): Decider => {
  if (req.role === "user" && req.user) return { type: "user", id: req.user.id };
  if (req.role === "seller" && req.seller) return { type: "seller", id: req.seller.id };
  if (req.role === "admin" && req.admin) return { type: "admin", id: req.admin.id, permissions: req.admin.permissions };
  throw new AuthError();
};

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], name: string): T | undefined => {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !allowed.includes(value as T)) throw new ValidationError(`Unknown ${name}.`);
  return value as T;
};

const paging = (req: Request) => {
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ValidationError("limit must be 1 to 50.");
  if (!Number.isInteger(offset) || offset < 0 || offset > 10_000) throw new ValidationError("offset must be 0 to 10000.");
  return { limit, offset };
};

const idParam = (req: Request) => {
  if (!isUuid(req.params.id)) throw new NotFoundError("Approval request not found.");
  return req.params.id;
};

const noteOf = (req: Request) => {
  const note = req.body?.note;
  if (note === undefined || note === null || note === "") return null;
  if (typeof note !== "string" || note.trim().length > 500) throw new ValidationError("A note can be up to 500 characters.");
  return note.trim() || null;
};

/** What the requester sees. */
const forRequester = (request: ApprovalRequest) => ({
  id: request.id,
  agent: request.agent,
  action: request.action,
  resource: { type: request.resourceType, id: request.resourceId },
  summary: request.summary,
  changes: request.changes,
  reason: request.reason,
  policyChecks: request.policyChecks,
  risk: request.risk,
  amountMinor: request.amountMinor,
  approver: request.approver,
  status: request.status,
  expiresAt: request.expiresAt,
  decidedAt: request.decidedAt,
  decisionNote: request.decisionNote,
  result: request.result,
  error: request.error,
  createdAt: request.createdAt,
});

/** What a reviewing admin sees: also who asked and the exact bound parameters. */
const forReviewer = (request: ApprovalRequest) => ({
  ...forRequester(request),
  actor: { type: request.actorType, id: request.actorId },
  params: request.params,
  paramsHash: request.paramsHash,
  expected: request.expected,
  reviewPermission: request.reviewPermission,
  decidedBy: request.decidedById ? { type: request.decidedByType, id: request.decidedById } : null,
  sessionId: request.sessionId,
  taskId: request.taskId,
});

const view = (request: ApprovalRequest, who: Decider) =>
  who.type === request.actorType && who.id === request.actorId ? forRequester(request) : forReviewer(request);

// --------------------------------------------- the person the agent acts for

/** GET /{role}/approvals?status=: requests an agent made for me. */
export const listMine = wrap(async (req, res) => {
  const me = deciderOf(req);
  const status = oneOf(req.query.status, STATUSES, "status");
  const rows = await listMyApprovalRequests(me, { status, ...paging(req) });
  res.status(200).json({ success: true, approvals: rows.map(forRequester) });
});

/** GET /{role}/approvals/:id: one of my requests with its history (admins reviewing use getForAdmin). */
export const getOne = wrap(async (req, res) => {
  const me = deciderOf(req);
  const request = await findApprovalRequestFor(idParam(req), me);
  if (!request) throw new NotFoundError("Approval request not found.");
  const events = await listApprovalEvents(request.id);
  res.status(200).json({
    success: true,
    approval: view(request, me),
    events: events.map((event) => ({
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      by: event.byType,
      details: event.details,
      createdAt: event.createdAt,
    })),
  });
});

const decision = (kind: "approve" | "reject" | "cancel") =>
  wrap(async (req, res) => {
    const me = deciderOf(req);
    const result = await approvals.decide(idParam(req), me, kind, noteOf(req));
    if (!result.ok) {
      if (result.code === "not_found") throw new NotFoundError(result.message);
      if (result.code === "forbidden") throw new ForbiddenError(result.message);
      throw new ConflictError(result.message);
    }
    // A repeated click returns the request as it is now, without acting twice.
    res.status(200).json({ success: true, approval: view(result.request, me) });
  });

/** POST /{role}/approvals/:id/confirm: approve and carry it out. */
export const confirm = decision("approve");
/** POST /{role}/approvals/:id/cancel */
export const cancel = decision("cancel");

// ------------------------------------------------------------ admin review

const ACTOR_TYPES = ["user", "seller", "admin"] as const;

/** What the admin dashboard shows of a request: everything, with names, and whether this admin may decide it now. */
const forDashboard = (request: AdminApprovalRequest, who: Decider) => ({
  ...forReviewer(request),
  requester: { type: request.actorType, id: request.actorId, name: request.requesterName, email: request.requesterEmail },
  decidedBy: request.decidedById ? { type: request.decidedByType, id: request.decidedById, name: request.deciderName } : null,
  canDecide: canDecideApproval(request, who),
});

/**
 * GET /admin/approval-requests?scope&status&agent&action&risk&actorType&requester&limit&offset
 * scope=review (default): requests this admin's permissions let them decide.
 * scope=all: every request, for admins who can view the audit log (looking only).
 */
export const listForReview = wrap(async (req, res) => {
  const me = deciderOf(req);
  const scope = oneOf(req.query.scope, ["review", "all"] as const, "scope") ?? "review";
  if (scope === "all" && !canAuditApprovals(me)) throw new ForbiddenError("Your admin role does not allow viewing every request.");
  const action = typeof req.query.action === "string" && /^[a-z][a-z0-9_]{1,63}$/.test(req.query.action) ? req.query.action : undefined;
  if (req.query.action !== undefined && req.query.action !== "" && !action) throw new ValidationError("Unknown action.");
  const requester = typeof req.query.requester === "string" ? req.query.requester.trim() : "";
  if (requester.length > 60) throw new ValidationError("Search with up to 60 characters.");
  const { limit, offset } = paging(req);
  // One more than asked tells whether there is a next page.
  const rows = await listApprovalRequestsForAdmin({ id: me.id, permissions: me.permissions ?? [] }, {
    scope,
    status: oneOf(req.query.status, STATUSES, "status"),
    agent: oneOf(req.query.agent, AGENTS, "agent"),
    risk: oneOf(req.query.risk, RISKS, "risk"),
    actorType: oneOf(req.query.actorType, ACTOR_TYPES, "requester type"),
    action,
    requester: requester || undefined,
    limit: limit + 1,
    offset,
  });
  res.status(200).json({
    success: true,
    approvals: rows.slice(0, limit).map((row) => forDashboard(row, me)),
    hasMore: rows.length > limit,
  });
});

/** GET /admin/approval-requests/:id: one request with its full history, for a reviewer or an auditor. */
export const getForAdmin = wrap(async (req, res) => {
  const me = deciderOf(req);
  const found = await findApprovalRequestForAdmin(idParam(req), me);
  if (!found) throw new NotFoundError("Approval request not found.");
  res.status(200).json({
    success: true,
    approval: { ...forDashboard(found.request, me), result: found.request.result },
    events: found.events.map((event) => ({
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      by: { type: event.byType, name: event.byType === "system" ? "Ebuy (automatic)" : event.byName },
      details: event.details,
      createdAt: event.createdAt,
    })),
  });
});

/** POST /admin/approval-requests/:id/approve { note } */
export const approve = decision("approve");
/** POST /admin/approval-requests/:id/reject { note } */
export const reject = decision("reject");

// ---------------------------------------------------------------- policies

/** GET /admin/approval-policies */
export const getPolicies = wrap(async (_req, res) => {
  res.status(200).json({ success: true, policies: await listApprovalPolicies() });
});

/** PUT /admin/approval-policies/:action { mode, reviewPermission, reviewAboveMinor, expiresMinutes } */
export const putPolicy = wrap(async (req, res) => {
  if (!req.admin) throw new AuthError();
  const body = req.body ?? {};
  const mode = oneOf(body.mode, ["confirm", "review", "forbidden"] as const, "mode");
  if (!mode) throw new ValidationError("Choose a mode: confirm, review or forbidden.");
  const reviewPermission = body.reviewPermission ?? null;
  if (reviewPermission !== null && (typeof reviewPermission !== "string" || reviewPermission.length > 60)) {
    throw new ValidationError("Unknown permission.");
  }
  const reviewAboveMinor = body.reviewAboveMinor ?? null;
  if (reviewAboveMinor !== null && (!Number.isSafeInteger(reviewAboveMinor) || reviewAboveMinor < 0)) {
    throw new ValidationError("The review limit must be a whole amount in kobo, 0 or more.");
  }
  const expiresMinutes = body.expiresMinutes;
  if (!Number.isInteger(expiresMinutes) || expiresMinutes < 1 || expiresMinutes > 10_080) {
    throw new ValidationError("Requests must expire within 1 minute to 7 days.");
  }
  try {
    const policy = await updateApprovalPolicy({ id: req.admin.id, email: req.admin.email }, req.params.action, {
      mode,
      reviewPermission,
      reviewAboveMinor,
      expiresMinutes,
    });
    res.status(200).json({ success: true, policy });
  } catch (error) {
    if (error instanceof ApprovalPolicyError) {
      if (error.code === "not_found") throw new NotFoundError("No such action.");
      throw new ValidationError(
        "That policy is not allowed. Review needs a valid admin permission, and payments, payout details, admin permissions and platform settings always stay forbidden for agents.",
      );
    }
    throw error;
  }
});
