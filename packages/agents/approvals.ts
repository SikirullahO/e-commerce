import { createHash } from "node:crypto";
import { withTransaction } from "@packages/db";
import { findSellerWithShopById, findUserById } from "@packages/db/repositories/accounts";
import { findActiveAdminById } from "@packages/db/repositories/admins";
import {
  ApprovalPolicy,
  ApprovalRequest,
  cancelApprovalRequestBySystem,
  completeApprovalRequest,
  createApprovalRequest,
  Decider,
  decideApprovalRequest,
  failApprovalRequest,
  findApprovalPolicy,
} from "@packages/db/repositories/approvals";
import { recordAgentAuditEvent } from "@packages/db/repositories/agents";
import { checkToolPolicy, ToolRegistry } from "./registry";
import { actorRef, ApprovalGateway } from "./runtime";
import { SchemaError } from "./schema";
import { ActionRefusedError, AgentActor, StaleActionError, WriteTool } from "./types";

/**
 * Human-in-the-loop approvals (specification §15, §16).
 *
 *   agent proposes ─► policy (configurable, fail-closed) ─► tool.prepare
 *   reads current data ─► pending request, bound by a hash to the exact
 *   action, actor, resource, parameters and expected state
 *
 *   person approves ─► row locked, decider checked ─► binding hash, schema,
 *   requester's current rights and policy re-checked ─► tool.execute
 *   (compare-and-set) and "completed" in one transaction, or "failed"
 *
 * The model can only propose: approving needs a person's own session, and
 * no tool can change approvals or their policies.
 */

/** Never agent actions, whatever the policy table says (the database refuses them too). */
export const NEVER_BY_AGENT: ReadonlySet<string> = new Set([
  "initiate_payment",
  "change_payout_details",
  "modify_admin_permissions",
  "change_platform_settings",
]);

/** JSON with sorted keys, so equal values always hash the same. */
export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

/** Binds a request to exactly what was reviewed, and to who must approve it. */
export const approvalHash = (binding: {
  action: string;
  actorType: string;
  actorId: string;
  resourceType: string;
  resourceId: string;
  params: unknown;
  expected: unknown;
  approver: "actor" | "admin";
  reviewPermission: string | null;
}) => createHash("sha256").update(canonicalJson(binding)).digest("hex");

const hashOf = (request: ApprovalRequest) =>
  approvalHash({
    action: request.action,
    actorType: request.actorType,
    actorId: request.actorId,
    resourceType: request.resourceType,
    resourceId: request.resourceId,
    params: request.params,
    expected: request.expected,
    approver: request.approver,
    reviewPermission: request.reviewPermission,
  });

/** Who must approve, under the policy as it is now. */
const approverUnder = (policy: ApprovalPolicy, amountMinor: number | null | undefined) => {
  const overLimit = policy.reviewAboveMinor !== null && amountMinor != null && amountMinor > policy.reviewAboveMinor;
  return {
    approver: (policy.mode === "review" || overLimit ? "admin" : "actor") as "actor" | "admin",
    overLimit,
  };
};

/** The requester as they are now: deleted, suspended or demoted accounts lose their requests. */
/**
 * A person as they are now, with their current rights: deleted, suspended or
 * demoted accounts get null. Used before carrying out anything for them later
 * (approved requests, background workflows).
 */
export const loadCurrentActor = async (ref: { type: "user" | "seller" | "admin"; id: string }): Promise<AgentActor | null> => {
  if (ref.type === "user") {
    return (await findUserById(ref.id)) ? { role: "customer", userId: ref.id } : null;
  }
  if (ref.type === "seller") {
    const seller = await findSellerWithShopById(ref.id);
    if (!seller || seller.suspendedAt) return null;
    // A closed shop's listings cannot be changed.
    return { role: "seller", sellerId: seller.id, shopId: seller.shop && !seller.shop.closedAt ? seller.shop.id : null };
  }
  const admin = await findActiveAdminById(ref.id);
  return admin ? { role: "admin", adminId: admin.id, permissions: admin.permissions } : null;
};

const loadActor = (request: ApprovalRequest) => loadCurrentActor({ type: request.actorType, id: request.actorId });

/** Parameters as the database will store them (no NUL characters), so the hash matches later. */
const storable = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value ?? null, (_key, v: unknown) => (typeof v === "string" ? v.replace(/\0/g, "") : v)));

const REFUSED_BY_POLICY = "The assistant can't do this. You can do it yourself from your account.";

export type ApprovalDecisionResult =
  | { ok: true; request: ApprovalRequest }
  | { ok: false; code: "not_found" | "forbidden" | "expired" | "conflict"; message: string; request?: ApprovalRequest };

export const createApprovalService = (registry: ToolRegistry) => {
  const writeTool = (name: string): WriteTool | null => {
    const tool = registry.get(name);
    return tool && tool.risk === "write" ? tool : null;
  };

  /** Used by the runtime when an agent asks for a write tool. */
  const propose: ApprovalGateway["propose"] = async ({ tool, input, actor, agent, sessionId, taskId, signal }) => {
    const policy = await findApprovalPolicy(tool.name);
    // No policy means no approval path: refused (fail closed).
    if (!policy || policy.mode === "forbidden" || NEVER_BY_AGENT.has(tool.name)) {
      throw new ActionRefusedError(REFUSED_BY_POLICY);
    }
    const prepared = await tool.prepare(input, { actor, signal });
    // The runtime gave up (and told the model so): make no request.
    if (signal.aborted) throw new Error("timed out before the request was made");
    if (
      prepared.resource.type.length < 1 || prepared.resource.type.length > 40 ||
      prepared.resource.id.length < 1 || prepared.resource.id.length > 100
    ) {
      throw new Error(`${tool.name} prepared a resource the approval record cannot hold`);
    }
    const ref = actorRef(actor);
    const { approver, overLimit } = approverUnder(policy, prepared.amountMinor);
    const reviewPermission = approver === "admin" ? policy.reviewPermission : null;
    const params = storable(input as Record<string, unknown>);
    const expected = storable(prepared.expected);
    const { request, reused } = await createApprovalRequest({
      agent,
      actor: ref,
      sessionId,
      taskId,
      action: tool.name,
      resource: prepared.resource,
      params,
      paramsHash: approvalHash({
        action: tool.name,
        actorType: ref.type,
        actorId: ref.id,
        resourceType: prepared.resource.type,
        resourceId: prepared.resource.id,
        params,
        expected,
        approver,
        reviewPermission,
      }),
      expected,
      summary: prepared.summary,
      changes: prepared.changes,
      reason: prepared.reason ?? null,
      policyChecks: [
        "Allowed for your role",
        ...prepared.checks,
        approver === "admin"
          ? overLimit
            ? "Above the amount you can confirm yourself: needs Ebuy staff review"
            : "Needs Ebuy staff review"
          : "Needs your confirmation",
      ],
      risk: prepared.risk,
      amountMinor: prepared.amountMinor ?? null,
      approver,
      reviewPermission,
      expiresMinutes: policy.expiresMinutes,
    });
    if (signal.aborted && !reused) {
      // Gave up while the request was being saved: take it back.
      await cancelApprovalRequestBySystem(request.id, "The assistant stopped before it could tell you about this request.");
      throw new Error("timed out while the request was made");
    }
    return {
      id: request.id,
      summary: request.summary,
      changes: request.changes,
      approver: request.approver,
      expiresAt: request.expiresAt,
      reused,
    };
  };

  /** Re-checks everything, then executes and completes in one transaction. Never throws. */
  const execute = async (request: ApprovalRequest): Promise<ApprovalRequest> => {
    const fail = async (message: string, audit?: string) => {
      if (audit) {
        await recordAgentAuditEvent({ type: request.actorType, id: request.actorId }, request.taskId, audit, {
          approvalId: request.id,
          action: request.action,
        });
      }
      return (await failApprovalRequest(request.id, message)) ?? request;
    };
    try {
      // The row must still be exactly what was reviewed.
      if (hashOf(request) !== request.paramsHash) return await fail("This request was altered after review.", "approval_tampered");
      const tool = writeTool(request.action);
      if (!tool) return await fail("This action is no longer available.");
      let input: unknown;
      try {
        input = tool.parameters.parse(request.params, "input");
      } catch (err) {
        if (err instanceof SchemaError) return await fail("This request is no longer valid.");
        throw err;
      }
      // The policy and the requester's rights as they are now, not when asked.
      const policy = await findApprovalPolicy(request.action);
      if (!policy || policy.mode === "forbidden" || NEVER_BY_AGENT.has(request.action)) {
        return await fail("This action is no longer allowed.");
      }
      // Rules tightened since the request was made: the person can no longer confirm it alone.
      if (request.approver === "actor" && approverUnder(policy, request.amountMinor).approver === "admin") {
        return await fail("The rules for this action changed and it now needs Ebuy staff review. Ask the assistant again.");
      }
      const actor = await loadActor(request);
      const check = actor ? checkToolPolicy(tool, actor) : null;
      if (!actor || !check || (!check.allowed && check.decision === "denied")) {
        return await fail("The account that asked for this can no longer do it.", "approval_actor_not_allowed");
      }
      return await withTransaction(async (client) => {
        const result = await tool.execute(input, {
          actor,
          expected: request.expected,
          db: client,
          approvalId: request.id,
          approvedBy: request.decidedById && request.decidedByType ? { type: request.decidedByType, id: request.decidedById } : null,
        });
        return completeApprovalRequest(client, request.id, result ?? null);
      });
    } catch (err) {
      if (err instanceof StaleActionError || err instanceof ActionRefusedError) return fail(err.message);
      console.error(`Approval ${request.id} failed:`, err);
      return fail("Something went wrong while doing this. Nothing was changed.");
    }
  };

  const decide = async (
    id: string,
    decider: Decider,
    decision: "approve" | "reject" | "cancel",
    note: string | null = null,
  ): Promise<ApprovalDecisionResult> => {
    const outcome = await decideApprovalRequest(id, decider, decision, note);
    switch (outcome.outcome) {
      case "conflict":
        return {
          ok: false,
          code: "conflict",
          message: `This request was already ${outcome.request.status}.`,
          request: outcome.request,
        };
      case "not_found":
        return { ok: false, code: "not_found", message: "Approval request not found." };
      case "forbidden":
        return { ok: false, code: "forbidden", message: outcome.reason };
      case "expired":
        return { ok: false, code: "expired", message: "This request has expired. Ask the assistant again.", request: outcome.request };
      case "unchanged":
      case "decided":
        return { ok: true, request: outcome.request };
      case "execute":
        return { ok: true, request: await execute(outcome.request) };
    }
  };

  return { propose, decide };
};

export type ApprovalService = ReturnType<typeof createApprovalService>;
