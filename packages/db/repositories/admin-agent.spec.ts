import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query, queryOne } from "../index";
import { createSeller, createUser } from "./accounts";
import { createUserAddress } from "./addresses";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { placeOrder } from "./orders";
import { createAdmin, createAdminRole, findActiveAdminById, findAdminRoleByName } from "./admins";
import { createAgentSession } from "./agents";
import { listingForReview } from "./admin-insights";
import { canDecideApproval, findApprovalRequestForAdmin, listApprovalRequestsForAdmin } from "./approvals";
import { AgentLimits, runAgent, ToolRegistry } from "@packages/agents";
import { adminAgent, adminContext } from "@packages/agents/agents/admin";
import { createApprovalService } from "@packages/agents/approvals";
import { databaseAgentStore } from "@packages/agents/db-store";
import { scriptedModel, toolCall } from "@packages/agents/scripted-model";
import {
  checkListingTool,
  findProductsForReviewTool,
  findSellersTool,
  getAiActivityTool,
  getChatReportsTool,
  getMarketplaceOverviewTool,
  getOpenDisputesTool,
  getOperationalAlertsTool,
  getRefundQueueTool,
  getSellerPerformanceTool,
  listingFindings,
} from "@packages/agents/tools/admin";
import { suspendSellerTool, takeDownProductTool } from "@packages/agents/tools/moderation";

beforeEach(resetTables);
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
  maxToolResultChars: 6_000,
  runBudgetMicroUsd: 50_000,
  dailyBudgetPerActorMicroUsd: 500_000,
  dailyBudgetMicroUsd: 5_000_000,
};

const registry = new ToolRegistry()
  .register(getMarketplaceOverviewTool)
  .register(getOperationalAlertsTool)
  .register(findSellersTool)
  .register(getSellerPerformanceTool)
  .register(findProductsForReviewTool)
  .register(checkListingTool)
  .register(getOpenDisputesTool)
  .register(getRefundQueueTool)
  .register(getChatReportsTool)
  .register(getAiActivityTool)
  .register(suspendSellerTool)
  .register(takeDownProductTool);
const approvals = createApprovalService(registry);
const agent = adminAgent();

let n = 0;
const newAdmin = async (permissions: "all" | string[]) => {
  n += 1;
  let roleId = (await findAdminRoleByName("Super admin"))!.id;
  if (permissions !== "all") {
    const bossId = await createAdmin({ name: "Boss", email: `boss${n}@example.com`, passwordHash: "h", roleId });
    roleId = await createAdminRole(
      { id: bossId, email: `boss${n}@example.com` },
      { name: `Role ${n}`, description: null, permissions: permissions as never },
    );
  }
  const id = await createAdmin({ name: `Admin ${n}`, email: `admin${n}@example.com`, passwordHash: "h", roleId });
  const admin = (await findActiveAdminById(id))!;
  return {
    admin,
    actor: { role: "admin" as const, adminId: id, permissions: admin.permissions },
    me: { type: "admin" as const, id, permissions: admin.permissions },
  };
};

const sellerWithProduct = async (overrides: { title?: string; shortDescription?: string; price?: number } = {}) => {
  n += 1;
  const seller = await createSeller({ name: `Seller ${n}`, email: `s${n}@example.com`, passwordHash: "h", phoneNumber: "1", country: "NG" });
  await verifySeller(seller.id);
  const shop = await createShop({ sellerId: seller.id, name: `Shop ${n}`, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
  const product = await createProduct({
    shopId: shop.id,
    title: overrides.title ?? "Blue Ankara Shirt",
    slug: `p-${n}`,
    category: "Fashion",
    subCategory: "Men",
    shortDescription: overrides.shortDescription ?? "A cotton shirt",
    detailedDescription: "",
    tags: ["shirt"],
    colors: [],
    sizes: [],
    customSpecifications: [],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: overrides.price ?? 1_500_000,
    salePriceMinor: overrides.price ?? 1_500_000,
    stock: 10,
    cashOnDelivery: true,
    status: "Active",
    images: [{ fileId: `f-${n}`, url: `https://x/${n}.jpg` }],
    discountCodeIds: [],
  });
  return { seller, shop, product };
};

const ask = async (who: Awaited<ReturnType<typeof newAdmin>>, call: ReturnType<typeof toolCall>) => {
  const sessionId = await createAgentSession({ type: "admin", id: who.admin.id });
  const model = scriptedModel([{ toolCalls: [call] }, { content: "ok" }]);
  const result = await runAgent(
    { agent, actor: who.actor, sessionId, message: "help", context: adminContext(who.admin.permissions) },
    { model, registry, store: databaseAgentStore, limits: LIMITS, approvals },
  );
  return { result, model, told: JSON.parse(model.requests[1].messages.at(-1)!.content as string) };
};

describe("what the operations assistant can see", () => {
  it("follows the admin's permissions: other tools are neither offered nor run", async () => {
    const support = await newAdmin(["view_orders", "moderate_chats"]);
    const { model, told } = await ask(support, toolCall("get_seller_performance", { sellerId: "00000000-0000-4000-8000-000000000000" }));
    expect(model.requests[0].tools.map((t) => t.name)).toEqual(["get_chat_reports"]);
    expect(told).toEqual({ ok: false, error: "Your role does not allow this." });
  });

  it("finds slow orders and seller risk without buyers' personal details", async () => {
    const boss = await newAdmin("all");
    const { seller, product } = await sellerWithProduct();
    const buyer = await createUser({ name: "Bola Ade", email: "bola@example.com", passwordHash: null });
    const address = await createUserAddress(buyer.id, {
      label: "Home",
      fullName: "Bola Ade",
      phoneNumber: "08012345678",
      line1: "12 Allen Ave",
      city: "Ikeja",
      state: "Lagos",
      country: "NG",
      isDefault: true,
    });
    await addToCart(buyer.id, product.id, 1);
    const { order } = await placeOrder({
      userId: buyer.id,
      idempotencyKey: "k1",
      paymentMethod: "cash_on_delivery",
      address: address!,
      shippingPerShopMinor: 150_000,
      commissionBps: 500,
      reservationMinutes: 30,
    });
    await query("UPDATE shop_orders SET created_at = now() - interval '5 days' WHERE order_id = $1", [order.id]);

    const alerts = (await getOperationalAlertsTool.run({}, { actor: boss.actor, signal: new AbortController().signal })) as {
      slowShopOrders: number;
      slowestShops: { shopName: string }[];
    };
    expect(alerts.slowShopOrders).toBe(1);
    const performance = await getSellerPerformanceTool.run({ sellerId: seller.id }, { actor: boss.actor, signal: new AbortController().signal });
    expect(performance).toMatchObject({ found: true, seller: { slowToShipNow: 1, last90Days: { shopOrders: 1 } } });
    const sellers = await findSellersTool.run({ status: undefined, search: undefined, limit: undefined }, { actor: boss.actor, signal: new AbortController().signal });
    const overview = await getMarketplaceOverviewTool.run({}, { actor: boss.actor, signal: new AbortController().signal });
    for (const result of [alerts, performance, sellers, overview]) {
      expect(JSON.stringify(result)).not.toMatch(/bola@example\.com|08012345678|Allen|s\d+@example\.com/);
    }
    expect(await getRefundQueueTool.run({ limit: undefined }, { actor: boss.actor, signal: new AbortController().signal })).toMatchObject({
      totals: { fromCases: { count: 0 }, fromPayments: { count: 0 } },
      fromCases: [],
      fromPayments: [],
    });
    expect(await getOpenDisputesTool.run({ limit: undefined }, { actor: boss.actor, signal: new AbortController().signal })).toEqual({ disputes: [] });
    expect(await getChatReportsTool.run({ limit: undefined }, { actor: boss.actor, signal: new AbortController().signal })).toEqual({ reports: [] });
  });

  it("flags listings against policy without flagging ordinary wording", async () => {
    const suspicious = await sellerWithProduct({
      title: "Gucci bag first copy",
      shortDescription: "Order on WhatsApp +234 803 123 4567, pay directly",
      price: 50_000,
    });
    const clean = await sellerWithProduct({ title: "AAA batteries", shortDescription: "Pack of 4, faux leather case" });
    const ordinary = await sellerWithProduct({ title: "Cordless glue gun", shortDescription: "Comes in an ivory colour" });
    const weapon = await sellerWithProduct({ title: "Pistol for sale", shortDescription: "With ammunition" });
    expect(listingFindings((await listingForReview(ordinary.product.id))!)).toEqual([]);
    expect(listingFindings((await listingForReview(weapon.product.id))!)).toContain("Mentions a possibly prohibited item");
    const findings = listingFindings((await listingForReview(suspicious.product.id))!);
    expect(findings).toEqual(
      expect.arrayContaining(["Contains a phone number", "Asks buyers to deal outside Ebuy", "Wording suggests a counterfeit or copy"]),
    );
    expect(listingFindings((await listingForReview(clean.product.id))!)).toEqual([]);
  });

  it("reports AI activity", async () => {
    const auditor = await newAdmin(["view_audit_log"]);
    await ask(auditor, toolCall("get_ai_activity", { days: 7 }));
    const activity = (await getAiActivityTool.run({ days: 7 }, { actor: auditor.actor, signal: new AbortController().signal })) as {
      runs: number;
      byAgent: { agent: string }[];
      toolDecisions: Record<string, number>;
    };
    expect(activity.runs).toBe(1);
    expect(activity.byAgent.map((a) => a.agent)).toEqual(["admin"]);
    expect(activity.toolDecisions.executed).toBe(1);
  });
});

describe("moderation actions the assistant prepares", () => {
  it("need another admin with the permission; the change is audited under the approver", async () => {
    const requester = await newAdmin(["manage_sellers"]);
    const reviewer = await newAdmin(["manage_sellers"]);
    const outsider = await newAdmin(["view_dashboard"]);
    const { seller } = await sellerWithProduct();

    const { result, told } = await ask(requester, toolCall("suspend_seller", { sellerId: seller.id, reason: "Many cancelled orders and slow shipping" }));
    expect(told.data).toMatchObject({ status: "awaiting_approval", whoApproves: "Ebuy staff" });
    const [request] = result.approvals;
    expect(request.approver).toBe("admin");

    // Not the requester, not someone without the permission.
    expect(await approvals.decide(request.id, requester.me, "approve")).toMatchObject({ ok: false, code: "forbidden" });
    expect(await approvals.decide(request.id, outsider.me, "approve")).toMatchObject({ ok: false, code: "not_found" });
    expect(await queryOne("SELECT 1 FROM sellers WHERE id = $1 AND suspended_at IS NOT NULL", [seller.id])).toBeNull();

    expect(await approvals.decide(request.id, reviewer.me, "approve")).toMatchObject({ ok: true, request: { status: "completed" } });
    const [row] = await query<{ suspension_reason: string }>("SELECT suspension_reason FROM sellers WHERE id = $1", [seller.id]);
    expect(row.suspension_reason).toBe("Many cancelled orders and slow shipping");
    const [audit] = await query<{ admin_id: string; details: { viaAssistantRequest: string; requestedBy: string } }>(
      "SELECT admin_id, details FROM admin_audit_events WHERE action = 'seller.suspended'",
    );
    expect(audit).toMatchObject({ admin_id: reviewer.admin.id, details: { viaAssistantRequest: request.id, requestedBy: requester.admin.id } });
  });

  it("takes a product down only after review, and refuses what is already done", async () => {
    const requester = await newAdmin(["moderate_products"]);
    const reviewer = await newAdmin(["moderate_products"]);
    const { product } = await sellerWithProduct({ title: "Rolex master copy" });
    const { result } = await ask(requester, toolCall("take_down_product", { productId: product.id, reason: "Listing describes a counterfeit watch" }));
    expect(await approvals.decide(result.approvals[0].id, reviewer.me, "approve")).toMatchObject({ ok: true, request: { status: "completed" } });
    expect(await queryOne("SELECT 1 FROM products WHERE id = $1 AND removed_at IS NOT NULL", [product.id])).not.toBeNull();

    const again = await ask(requester, toolCall("take_down_product", { productId: product.id, reason: "Listing describes a counterfeit watch" }));
    expect(again.told).toEqual({ ok: false, error: "That product is already taken down." });
  });

  it("are never approved by the requester or an admin without the permission, even if the rules are loosened", async () => {
    const requester = await newAdmin(["manage_sellers", "manage_admins"]);
    const viewer = await newAdmin(["view_dashboard"]);
    const { seller } = await sellerWithProduct();
    // Someone loosens the rules so the requester could confirm it alone.
    await query("UPDATE ai_approval_policies SET mode = 'confirm', review_permission = NULL WHERE action = 'suspend_seller'");
    try {
      const { result } = await ask(requester, toolCall("suspend_seller", { sellerId: seller.id, reason: "Testing loosened approval rules" }));
      expect(await approvals.decide(result.approvals[0].id, requester.me, "approve")).toMatchObject({
        ok: true,
        request: { status: "failed", error: "Another administrator must approve this; you cannot approve your own request." },
      });
      // Review by an admin without manage_sellers is refused at execution too.
      await query("UPDATE ai_approval_policies SET mode = 'review', review_permission = 'view_dashboard' WHERE action = 'suspend_seller'");
      const second = await ask(requester, toolCall("suspend_seller", { sellerId: seller.id, reason: "Testing a weaker review permission" }));
      expect(await approvals.decide(second.result.approvals[0].id, viewer.me, "approve")).toMatchObject({
        ok: true,
        request: { status: "failed", error: "The approving administrator does not have the permission for this." },
      });
      expect(await queryOne("SELECT 1 FROM sellers WHERE id = $1 AND suspended_at IS NOT NULL", [seller.id])).toBeNull();
    } finally {
      await query("UPDATE ai_approval_policies SET mode = 'review', review_permission = 'manage_sellers' WHERE action = 'suspend_seller'");
    }
  });

  it("are not offered to admins without the permission", async () => {
    const viewer = await newAdmin(["view_dashboard"]);
    const { model, told } = await ask(viewer, toolCall("take_down_product", { productId: "00000000-0000-4000-8000-000000000000", reason: "Testing the permission check" }));
    expect(model.requests[0].tools.map((t) => t.name).sort()).toEqual(["get_marketplace_overview", "get_operational_alerts"]);
    expect(told).toEqual({ ok: false, error: "Your role does not allow this." });
  });
});

describe("the approval dashboard", () => {
  it("shows reviewers what they may decide, auditors everything, and lets neither decide beyond their rights", async () => {
    const requester = await newAdmin(["manage_sellers"]);
    const reviewer = await newAdmin(["manage_sellers"]);
    const auditor = await newAdmin(["view_audit_log"]);
    const moderator = await newAdmin(["moderate_products"]);
    const { seller, product } = await sellerWithProduct();
    const suspend = (await ask(requester, toolCall("suspend_seller", { sellerId: seller.id, reason: "Repeated cancellations this month" }))).result
      .approvals[0];
    const takeDown = (await ask(moderator, toolCall("take_down_product", { productId: product.id, reason: "Listing looks like a counterfeit" })))
      .result.approvals[0];

    const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
    // Reviewers see what their permissions cover; the auditor's review list is empty, their full list has both.
    expect(ids(await listApprovalRequestsForAdmin(reviewer.admin, { scope: "review", limit: 10, offset: 0 }))).toEqual([suspend.id]);
    // The requester's own request is not in their "to review" list.
    expect(await listApprovalRequestsForAdmin(requester.admin, { scope: "review", limit: 10, offset: 0 })).toEqual([]);
    expect(await listApprovalRequestsForAdmin(auditor.admin, { scope: "review", limit: 10, offset: 0 })).toEqual([]);
    const all = await listApprovalRequestsForAdmin(auditor.admin, { scope: "all", limit: 10, offset: 0 });
    expect(ids(all)).toEqual([suspend.id, takeDown.id].sort());
    // Filters, and the requester found by name with names attached.
    const byName = await listApprovalRequestsForAdmin(auditor.admin, {
      scope: "all",
      requester: requester.admin.name,
      action: "suspend_seller",
      risk: "high",
      actorType: "admin",
      status: "pending",
      limit: 10,
      offset: 0,
    });
    expect(byName.map((r) => [r.id, r.requesterName, r.requesterEmail])).toEqual([[suspend.id, requester.admin.name, requester.admin.email]]);
    expect(await listApprovalRequestsForAdmin(auditor.admin, { scope: "all", risk: "low", limit: 10, offset: 0 })).toEqual([]);

    // Seeing is not deciding: the auditor gets the full history but cannot approve.
    const detail = (await findApprovalRequestForAdmin(suspend.id, auditor.me))!;
    expect(detail.events.map((e) => [e.toStatus, e.byName])).toEqual([["pending", requester.admin.name]]);
    expect(canDecideApproval(detail.request, auditor.me)).toBe(false);
    expect(canDecideApproval(detail.request, requester.me)).toBe(false);
    expect(canDecideApproval(detail.request, reviewer.me)).toBe(true);
    expect(await approvals.decide(suspend.id, auditor.me, "approve")).toMatchObject({ ok: false, code: "not_found" });
    // Someone with neither right sees nothing.
    expect(await findApprovalRequestForAdmin(suspend.id, moderator.me)).toBeNull();

    // After the reviewer decides, the history names who did what.
    await approvals.decide(suspend.id, reviewer.me, "approve", "Checked the orders");
    const done = (await findApprovalRequestForAdmin(suspend.id, auditor.me))!;
    expect(done.request).toMatchObject({ status: "completed", deciderName: reviewer.admin.name });
    expect(done.events.map((e) => [e.toStatus, e.byType])).toEqual([
      ["pending", "admin"],
      ["approved", "admin"],
      ["executing", "system"],
      ["completed", "system"],
    ]);
    expect(done.events[1].details).toEqual({ note: "Checked the orders" });
  });
});
