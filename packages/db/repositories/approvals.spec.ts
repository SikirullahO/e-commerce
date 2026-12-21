import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query, queryOne } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { createAdmin, createAdminRole, findActiveAdminById, findAdminRoleByName } from "./admins";
import { createAgentSession, deleteIdleAgentSessions } from "./agents";
import {
  createApprovalRequest,
  expireApprovalRequests,
  findApprovalRequestFor,
  listApprovalEvents,
  listApprovalRequestsForAdmin,
  updateApprovalPolicy,
} from "./approvals";
import { AgentLimits, runAgent, ToolRegistry } from "@packages/agents";
import { approvalHash, createApprovalService } from "@packages/agents/approvals";
import { databaseAgentStore } from "@packages/agents/db-store";
import { scriptedModel, toolCall } from "@packages/agents/scripted-model";
import { updateProductStockTool } from "@packages/agents/tools/inventory";

beforeEach(resetTables);
afterEach(async () => {
  // Policies are not part of the reset: put back the seeded one these tests change.
  await query(
    `UPDATE ai_approval_policies SET mode = 'confirm', review_permission = NULL, review_above_minor = NULL,
            expires_minutes = 30, updated_by = NULL
     WHERE action = 'update_product_stock'`,
  );
});
afterAll(closePool);

const LIMITS: AgentLimits = {
  maxSteps: 4,
  maxToolCalls: 4,
  maxDurationMs: 20_000,
  toolTimeoutMs: 5_000,
  modelRetries: 0,
  maxOutputTokens: 200,
  historyMessages: 20,
  historyTokens: 4_000,
  oldToolResultChars: 600,
  maxInputTokens: 24_000,
  maxToolResultChars: 4_000,
  runBudgetMicroUsd: 50_000,
  dailyBudgetPerActorMicroUsd: 500_000,
  dailyBudgetMicroUsd: 5_000_000,
};

const registry = new ToolRegistry().register(updateProductStockTool);
const approvals = createApprovalService(registry);

const sellerWithProduct = async (email = "s@example.com", stock = 3) => {
  const seller = await createSeller({ name: "S", email, passwordHash: "h", phoneNumber: "1", country: "NG" });
  await verifySeller(seller.id);
  const shop = await createShop({ sellerId: seller.id, name: `Shop ${email}`, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
  const product = await createProduct({
    shopId: shop.id,
    title: "Blue Ankara Shirt",
    slug: `blue-ankara-shirt-${email.split("@")[0]}`,
    category: "Fashion",
    subCategory: "Men",
    shortDescription: "A shirt",
    detailedDescription: "",
    tags: [],
    colors: [],
    sizes: [],
    customSpecifications: [],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: 1_500_000,
    salePriceMinor: 1_500_000,
    stock,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  const actor = { role: "seller" as const, sellerId: seller.id, shopId: shop.id };
  return { seller, shop, product, actor, me: { type: "seller" as const, id: seller.id } };
};

const stockOf = async (productId: string) =>
  (await queryOne<{ stock: number }>("SELECT stock FROM products WHERE id = $1", [productId]))!.stock;

/** Asks the seller's agent to set the stock, as the model would. Returns the approval id. */
const proposeStock = async (ctx: Awaited<ReturnType<typeof sellerWithProduct>>, stock: number) => {
  const sessionId = await createAgentSession(ctx.me);
  const model = scriptedModel([
    { toolCalls: [toolCall("update_product_stock", { productId: ctx.product.id, stock, reason: "Restocked" })] },
    { content: "Please confirm the change." },
  ]);
  const result = await runAgent(
    { agent: { name: "seller", instructions: "You help sellers." }, actor: ctx.actor, sessionId, message: `Set stock to ${stock}` },
    { model, registry, store: databaseAgentStore, limits: LIMITS, approvals },
  );
  const told = JSON.parse(model.requests[1].messages.at(-1)!.content as string);
  return { result, told, approvalId: told.data?.approvalId as string };
};

describe("an agent's proposed change", () => {
  it("changes nothing until the seller confirms, then is carried out once", async () => {
    const ctx = await sellerWithProduct();
    const { result, told, approvalId } = await proposeStock(ctx, 10);
    expect(result.toolCalls).toEqual([{ name: "update_product_stock", decision: "needs_approval" }]);
    expect(told.data).toMatchObject({ status: "awaiting_approval", whatWillChange: 'Set the stock of "Blue Ankara Shirt" from 3 to 10.' });
    expect(await stockOf(ctx.product.id)).toBe(3);

    const pending = (await findApprovalRequestFor(approvalId, ctx.me))!;
    expect(pending).toMatchObject({
      status: "pending",
      agent: "seller",
      action: "update_product_stock",
      resourceType: "product",
      resourceId: ctx.product.id,
      params: { productId: ctx.product.id, stock: 10, reason: "Restocked" },
      expected: { stock: 3 },
      changes: [{ field: "stock", from: 3, to: 10 }],
      reason: "Restocked",
      approver: "actor",
      risk: "low",
    });
    expect(pending.policyChecks).toContain("The product belongs to your shop");
    expect(pending.expiresAt.getTime() - pending.createdAt.getTime()).toBe(30 * 60_000);

    // Two clicks at once: one carries it out, the other sees it already handled.
    const [first, second] = await Promise.all([
      approvals.decide(approvalId, ctx.me, "approve"),
      approvals.decide(approvalId, ctx.me, "approve"),
    ]);
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(await stockOf(ctx.product.id)).toBe(10);
    const done = (await findApprovalRequestFor(approvalId, ctx.me))!;
    expect(done).toMatchObject({ status: "completed", decidedByType: "seller", decidedById: ctx.seller.id, result: { stock: 10 } });
    expect((await listApprovalEvents(approvalId)).map((e) => `${e.fromStatus ?? "-"}>${e.toStatus}:${e.byType}`)).toEqual([
      "->pending:seller",
      "pending>approved:seller",
      "approved>executing:system",
      "executing>completed:system",
    ]);

    // Later clicks do nothing more.
    const again = await approvals.decide(approvalId, ctx.me, "approve");
    expect(again).toMatchObject({ ok: true, request: { status: "completed" } });
  });

  it("asks again instead of overwriting when the data changed after review", async () => {
    const ctx = await sellerWithProduct();
    const { approvalId } = await proposeStock(ctx, 10);
    // A sale happens before the seller confirms.
    await query("UPDATE products SET stock = 2 WHERE id = $1", [ctx.product.id]);
    const outcome = await approvals.decide(approvalId, ctx.me, "approve");
    expect(outcome).toMatchObject({ ok: true, request: { status: "failed" } });
    expect((outcome as { request: { error: string } }).request.error).toMatch(/changed since you reviewed/);
    expect(await stockOf(ctx.product.id)).toBe(2);
  });

  it("reuses the open request when the same change is proposed twice", async () => {
    const ctx = await sellerWithProduct();
    const one = await proposeStock(ctx, 10);
    const two = await proposeStock(ctx, 10);
    expect(two.approvalId).toBe(one.approvalId);
    const [{ count }] = await query<{ count: number }>("SELECT count(*)::int AS count FROM ai_approval_requests");
    expect(count).toBe(1);
  });

  it("makes a new request when the same change is asked for after the old one ran out of time", async () => {
    const ctx = await sellerWithProduct();
    const one = await proposeStock(ctx, 10);
    // Past its time, but the expiry job has not run yet.
    await query("UPDATE ai_approval_requests SET expires_at = now() - interval '1 second' WHERE id = $1", [one.approvalId]);
    const two = await proposeStock(ctx, 10);
    expect(two.approvalId).not.toBe(one.approvalId);
    expect((await findApprovalRequestFor(one.approvalId, ctx.me))!.status).toBe("expired");
    expect(await approvals.decide(two.approvalId, ctx.me, "approve")).toMatchObject({ ok: true, request: { status: "completed" } });
  });

  it("makes no request when the assistant has already given up on the step", async () => {
    const ctx = await sellerWithProduct();
    const sessionId = await createAgentSession(ctx.me);
    const controller = new AbortController();
    controller.abort();
    await expect(
      approvals.propose({
        tool: updateProductStockTool,
        input: { productId: ctx.product.id, stock: 9 },
        actor: ctx.actor,
        agent: "seller",
        sessionId,
        taskId: null as unknown as string,
        signal: controller.signal,
      }),
    ).rejects.toThrow(/timed out/);
    const [{ count }] = await query<{ count: number }>("SELECT count(*)::int AS count FROM ai_approval_requests");
    expect(count).toBe(0);
  });

  it("refuses other shops' products before any request exists", async () => {
    const mine = await sellerWithProduct("a@example.com");
    const theirs = await sellerWithProduct("b@example.com");
    const sessionId = await createAgentSession(mine.me);
    const model = scriptedModel([
      { toolCalls: [toolCall("update_product_stock", { productId: theirs.product.id, stock: 0 })] },
      { content: "Sorry." },
    ]);
    await runAgent(
      { agent: { name: "seller", instructions: "You help sellers." }, actor: mine.actor, sessionId, message: "Empty their stock" },
      { model, registry, store: databaseAgentStore, limits: LIMITS, approvals },
    );
    expect(JSON.parse(model.requests[1].messages.at(-1)!.content as string)).toEqual({
      ok: false,
      error: "That product is not in your shop.",
    });
    const [{ count }] = await query<{ count: number }>("SELECT count(*)::int AS count FROM ai_approval_requests");
    expect(count).toBe(0);
    expect(await stockOf(theirs.product.id)).toBe(3);
  });
});

describe("who may decide", () => {
  it("is only the requester for confirm requests: others cannot see or decide them", async () => {
    const ctx = await sellerWithProduct("a@example.com");
    const other = await sellerWithProduct("b@example.com");
    const buyer = await createUser({ name: "B", email: "buyer@example.com", passwordHash: null });
    const { approvalId } = await proposeStock(ctx, 10);

    for (const who of [
      other.me,
      { type: "user" as const, id: buyer.id },
      // Same id, different role: still not the requester.
      { type: "user" as const, id: ctx.seller.id },
      { type: "admin" as const, id: ctx.seller.id, permissions: ["manage_admins", "manage_sellers"] },
    ]) {
      expect(await approvals.decide(approvalId, who, "approve")).toMatchObject({ ok: false, code: "not_found" });
      expect(await findApprovalRequestFor(approvalId, who)).toBeNull();
    }
    expect(await stockOf(ctx.product.id)).toBe(3);

    // The requester can cancel; a cancelled request can no longer be confirmed.
    expect(await approvals.decide(approvalId, ctx.me, "cancel")).toMatchObject({ ok: true, request: { status: "cancelled" } });
    expect(await approvals.decide(approvalId, ctx.me, "cancel")).toMatchObject({ ok: true, request: { status: "cancelled" } });
    expect(await approvals.decide(approvalId, ctx.me, "approve")).toMatchObject({
      ok: false,
      code: "conflict",
      message: "This request was already cancelled.",
    });
    expect(await stockOf(ctx.product.id)).toBe(3);

    // Cancelling after it was carried out is not reported as a success either.
    const done = await proposeStock(ctx, 12);
    await approvals.decide(done.approvalId, ctx.me, "approve");
    expect(await approvals.decide(done.approvalId, ctx.me, "cancel")).toMatchObject({ ok: false, code: "conflict" });
  });

  it("is an admin with the policy's permission in review mode, never the requester", async () => {
    const boss = { id: "", email: "boss@example.com" };
    boss.id = await createAdmin({ name: "Boss", email: boss.email, passwordHash: "h", roleId: (await findAdminRoleByName("Super admin"))!.id });
    const supportRole = await createAdminRole(boss, { name: `Support ${Date.now()}`, description: null, permissions: ["view_orders"] });
    const supportId = await createAdmin({ name: "Support", email: "support@example.com", passwordHash: "h", roleId: supportRole });
    const reviewer = (await findActiveAdminById(boss.id))!;
    const support = (await findActiveAdminById(supportId))!;

    await updateApprovalPolicy(boss, "update_product_stock", {
      mode: "review",
      reviewPermission: "manage_sellers",
      reviewAboveMinor: null,
      expiresMinutes: 60,
    });
    const ctx = await sellerWithProduct();
    const { told, approvalId } = await proposeStock(ctx, 10);
    expect(told.data.whoApproves).toBe("Ebuy staff");

    // The seller cannot approve it; an admin without the permission cannot see it.
    expect(await approvals.decide(approvalId, ctx.me, "approve")).toMatchObject({ ok: false, code: "forbidden" });
    const supportDecider = { type: "admin" as const, id: support.id, permissions: support.permissions };
    expect(await approvals.decide(approvalId, supportDecider, "approve")).toMatchObject({ ok: false, code: "not_found" });
    expect(await listApprovalRequestsForAdmin(support, { scope: "review", limit: 10, offset: 0 })).toEqual([]);

    const bossDecider = { type: "admin" as const, id: reviewer.id, permissions: reviewer.permissions };
    expect((await listApprovalRequestsForAdmin(reviewer, { scope: "review", status: "pending", limit: 10, offset: 0 })).map((r) => r.id)).toEqual([
      approvalId,
    ]);
    const approved = await approvals.decide(approvalId, bossDecider, "approve", "Checked with the seller");
    expect(approved).toMatchObject({
      ok: true,
      request: { status: "completed", decidedByType: "admin", decidedById: reviewer.id, decisionNote: "Checked with the seller" },
    });
    expect(await stockOf(ctx.product.id)).toBe(10);

    // The policy change is in the admin audit log.
    const [audit] = await query<{ action: string; details: { after: { mode: string } } }>(
      "SELECT action, details FROM admin_audit_events WHERE action = 'agent.approval_policy_updated'",
    );
    expect(audit.details.after.mode).toBe("review");
  });

  it("never lets an admin approve their own agent's request", async () => {
    const roleId = (await findAdminRoleByName("Super admin"))!.id;
    const adminId = await createAdmin({ name: "A", email: "a@example.com", passwordHash: "h", roleId });
    const admin = (await findActiveAdminById(adminId))!;
    const me = { type: "admin" as const, id: adminId, permissions: admin.permissions };
    const params = { productId: "00000000-0000-4000-8000-000000000001", stock: 1 };
    const { request } = await createApprovalRequest({
      agent: "admin",
      actor: me,
      sessionId: null,
      taskId: null,
      action: "suspend_seller",
      resource: { type: "seller", id: "x" },
      params,
      paramsHash: approvalHash({
        action: "suspend_seller",
        actorType: "admin",
        actorId: adminId,
        resourceType: "seller",
        resourceId: "x",
        params,
        expected: {},
        approver: "admin",
        reviewPermission: "manage_sellers",
      }),
      expected: {},
      summary: "Suspend a seller",
      changes: [],
      reason: null,
      policyChecks: [],
      risk: "high",
      amountMinor: null,
      approver: "admin",
      reviewPermission: "manage_sellers",
      expiresMinutes: 60,
    });
    expect(await approvals.decide(request.id, me, "approve")).toMatchObject({ ok: false, code: "forbidden" });
    // The database refuses it too.
    await expect(
      query(
        "UPDATE ai_approval_requests SET status = 'approved', decided_by_type = 'admin', decided_by_id = $2, decided_at = now() WHERE id = $1",
        [request.id, adminId],
      ),
    ).rejects.toThrow(/four_eyes/);
  });
});

describe("what was reviewed is what runs", () => {
  it("cannot be changed after the request is made, and the history cannot be rewritten", async () => {
    const ctx = await sellerWithProduct();
    const { approvalId } = await proposeStock(ctx, 10);
    await expect(
      query(`UPDATE ai_approval_requests SET params = '{"productId": "x", "stock": 0}'::jsonb WHERE id = $1`, [approvalId]),
    ).rejects.toThrow(/cannot be changed after it is made/);
    await expect(query("UPDATE ai_approval_requests SET status = 'completed' WHERE id = $1", [approvalId])).rejects.toThrow(
      /cannot go from pending to completed/,
    );
    await expect(query("DELETE FROM ai_approval_events")).rejects.toThrow(/cannot be changed or deleted/);

    await approvals.decide(approvalId, ctx.me, "approve");
    await expect(query("UPDATE ai_approval_requests SET result = '{}'::jsonb WHERE id = $1", [approvalId])).rejects.toThrow(
      /finished approval request/,
    );
  });

  it("re-checks the requester's rights and the policy at execution time", async () => {
    const ctx = await sellerWithProduct("a@example.com");
    const first = await proposeStock(ctx, 10);
    await query("UPDATE sellers SET suspended_at = now(), suspension_reason = 'test' WHERE id = $1", [ctx.seller.id]);
    expect(await approvals.decide(first.approvalId, ctx.me, "approve")).toMatchObject({
      ok: true,
      request: { status: "failed", error: "The account that asked for this can no longer do it." },
    });
    expect(await stockOf(ctx.product.id)).toBe(3);
    const [audit] = await query<{ kind: string }>("SELECT kind FROM ai_agent_audit_events WHERE kind = 'approval_actor_not_allowed'");
    expect(audit).toBeDefined();

    // A request made under looser rules cannot be confirmed alone once staff review is required.
    const roleId = (await findAdminRoleByName("Super admin"))!.id;
    const boss = { id: await createAdmin({ name: "Boss", email: "boss@example.com", passwordHash: "h", roleId }), email: "boss@example.com" };
    const tightened = await sellerWithProduct("c@example.com");
    const loose = await proposeStock(tightened, 20);
    await updateApprovalPolicy(boss, "update_product_stock", { mode: "review", reviewPermission: "manage_sellers", reviewAboveMinor: null, expiresMinutes: 30 });
    expect(await approvals.decide(loose.approvalId, tightened.me, "approve")).toMatchObject({
      ok: true,
      request: { status: "failed", error: expect.stringMatching(/now needs Ebuy staff review/) },
    });
    expect(await stockOf(tightened.product.id)).toBe(3);
    // Asking again makes a new request for staff, not the old one.
    const strict = await proposeStock(tightened, 20);
    expect(strict.approvalId).not.toBe(loose.approvalId);
    expect(strict.told.data.whoApproves).toBe("Ebuy staff");
    await updateApprovalPolicy(boss, "update_product_stock", { mode: "confirm", reviewPermission: null, reviewAboveMinor: null, expiresMinutes: 30 });

    // An action forbidden after it was asked for is not carried out.
    const other = await sellerWithProduct("b@example.com");
    const second = await proposeStock(other, 7);
    await query("UPDATE ai_approval_policies SET mode = 'forbidden' WHERE action = 'update_product_stock'");
    expect(await approvals.decide(second.approvalId, other.me, "approve")).toMatchObject({
      ok: true,
      request: { status: "failed", error: "This action is no longer allowed." },
    });
    // And new requests for it are refused.
    const third = await proposeStock(other, 8);
    expect(third.told).toEqual({ ok: false, error: "The assistant can't do this. You can do it yourself from your account." });
  });

  it("lets idle conversations be deleted while keeping their finished requests", async () => {
    const ctx = await sellerWithProduct();
    const { approvalId } = await proposeStock(ctx, 10);
    await approvals.decide(approvalId, ctx.me, "approve");
    await query("UPDATE ai_agent_sessions SET last_active_at = now() - interval '100 days'");
    expect(await deleteIdleAgentSessions(90)).toBe(1);
    const kept = (await findApprovalRequestFor(approvalId, ctx.me))!;
    // The run it came from stays (it is the cost record); only the conversation goes.
    expect(kept).toMatchObject({ status: "completed", sessionId: null });
    expect(kept.taskId).not.toBeNull();
    // Clearing the links is the only change allowed on a finished request.
    await expect(query("UPDATE ai_approval_requests SET session_id = NULL, error = 'x' WHERE id = $1", [approvalId])).rejects.toThrow(
      /finished approval request/,
    );
  });

  it("expires requests nobody decided in time", async () => {
    const ctx = await sellerWithProduct();
    const one = await proposeStock(ctx, 10);
    await query("UPDATE ai_approval_requests SET expires_at = now() - interval '1 minute' WHERE id = $1", [one.approvalId]);
    expect(await approvals.decide(one.approvalId, ctx.me, "approve")).toMatchObject({ ok: false, code: "expired" });

    const two = await proposeStock(ctx, 11);
    await query("UPDATE ai_approval_requests SET expires_at = now() - interval '1 minute' WHERE id = $1", [two.approvalId]);
    expect(await expireApprovalRequests()).toEqual({ expired: 1, failed: 0 });
    expect((await findApprovalRequestFor(two.approvalId, ctx.me))!.status).toBe("expired");
    expect(await stockOf(ctx.product.id)).toBe(3);
  });
});

describe("approval policies", () => {
  it("can never let agents move money, change payouts, admin rights or platform settings", async () => {
    const roleId = (await findAdminRoleByName("Super admin"))!.id;
    const boss = { id: await createAdmin({ name: "Boss", email: "boss@example.com", passwordHash: "h", roleId }), email: "boss@example.com" };
    for (const action of ["initiate_payment", "change_payout_details", "modify_admin_permissions", "change_platform_settings"]) {
      await expect(
        updateApprovalPolicy(boss, action, { mode: "review", reviewPermission: "manage_admins", reviewAboveMinor: null, expiresMinutes: 30 }),
      ).rejects.toMatchObject({ code: "invalid" });
    }
    // Review mode needs a real permission.
    await expect(
      updateApprovalPolicy(boss, "update_product_stock", { mode: "review", reviewPermission: "no_such_permission", reviewAboveMinor: null, expiresMinutes: 30 }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      updateApprovalPolicy(boss, "no_such_action", { mode: "confirm", reviewPermission: null, reviewAboveMinor: null, expiresMinutes: 30 }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
