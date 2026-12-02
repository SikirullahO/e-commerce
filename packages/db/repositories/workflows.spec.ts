import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query, queryOne } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { createAdmin, createAdminRole, findActiveAdminById, findAdminRoleByName } from "./admins";
import { createAgentSession, latestAgentSession } from "./agents";
import { claimQueuedWorkflows, enqueueWorkflow, failStuckWorkflows, saveWorkflowProgress, WorkflowRun } from "./workflows";
import { AgentLimits, runAgent, ToolRegistry } from "@packages/agents";
import { createApprovalService } from "@packages/agents/approvals";
import { customerAgent } from "@packages/agents/agents/customer";
import { databaseAgentStore } from "@packages/agents/db-store";
import { scriptedModel, toolCall } from "@packages/agents/scripted-model";
import * as admin from "@packages/agents/tools/admin";
import { askShopTool, getCustomerQuestionsTool } from "@packages/agents/tools/handoff";
import * as listing from "@packages/agents/tools/listing";
import { suspendSellerTool, takeDownProductTool } from "@packages/agents/tools/moderation";
import * as seller from "@packages/agents/tools/seller";
import { workflowDefinitions } from "@packages/agents/workflows/definitions";
import { runWorkflow } from "@packages/agents/workflows/engine";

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

const registry = new ToolRegistry();
for (const tool of [
  seller.getSalesSummaryTool,
  seller.getRecentOrdersTool,
  seller.getStockSuggestionsTool,
  seller.getMyProductsTool,
  seller.getCustomerFeedbackTool,
  listing.changeProductPriceTool,
  admin.getOperationalAlertsTool,
  admin.getMarketplaceOverviewTool,
  admin.getOpenDisputesTool,
  admin.getRefundQueueTool,
  admin.getChatReportsTool,
  admin.getAiActivityTool,
  admin.checkListingTool,
  suspendSellerTool,
  takeDownProductTool,
  askShopTool,
  getCustomerQuestionsTool,
]) {
  registry.register(tool as never);
}
const approvals = createApprovalService(registry);
const definitions = workflowDefinitions({ commissionPercent: 5 });

let n = 0;
const shop = async (overrides: { title?: string; shortDescription?: string } = {}) => {
  n += 1;
  const s = await createSeller({ name: `Seller ${n}`, email: `s${n}@example.com`, passwordHash: "h", phoneNumber: "1", country: "NG" });
  await verifySeller(s.id);
  const sh = await createShop({ sellerId: s.id, name: `Shop ${n}`, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
  const product = await createProduct({
    shopId: sh.id,
    title: overrides.title ?? "Blue Shirt",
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
    regularPriceMinor: 1_000_000,
    salePriceMinor: 1_000_000,
    stock: 5,
    cashOnDelivery: true,
    status: "Active",
    images: [{ fileId: `f-${n}`, url: `https://x/${n}.jpg` }],
    discountCodeIds: [],
  });
  return { seller: s, shop: sh, product, ref: { type: "seller" as const, id: s.id } };
};

const newAdmin = async (permissions: "all" | string[]) => {
  n += 1;
  let roleId = (await findAdminRoleByName("Super admin"))!.id;
  if (permissions !== "all") {
    const bossId = await createAdmin({ name: "Boss", email: `boss${n}@example.com`, passwordHash: "h", roleId });
    roleId = await createAdminRole({ id: bossId, email: `boss${n}@example.com` }, { name: `Role ${n}`, description: null, permissions: permissions as never });
  }
  const id = await createAdmin({ name: `Admin ${n}`, email: `a${n}@example.com`, passwordHash: "h", roleId });
  return { admin: (await findActiveAdminById(id))!, ref: { type: "admin" as const, id } };
};

/** Queues and claims a run, then runs it with a scripted model. */
const run = async (kind: WorkflowRun["kind"], ref: { type: "seller" | "admin"; id: string }, steps: Parameters<typeof scriptedModel>[0], budget?: number) => {
  await enqueueWorkflow({ kind, actor: ref, trigger: "manual", budgetMicroUsd: budget ?? definitions[kind].budgetMicroUsd });
  const [claimed] = await claimQueuedWorkflows(5);
  const model = scriptedModel(steps, { inputUsdPerMillion: 1, outputUsdPerMillion: 1 });
  const finished = await runWorkflow(claimed, definitions[kind], { model, registry, store: databaseAgentStore, approvals, limits: LIMITS });
  return { finished: finished!, model };
};

describe("workflows", () => {
  it("write a seller's report with only the step's tools, and tell the seller", async () => {
    const s = await shop();
    const { finished, model } = await run("seller_weekly_report", s.ref, [
      // The model tries a change it was not given: the step's tools do not include it.
      { toolCalls: [toolCall("get_sales_summary", { months: 2 }, "a"), toolCall("change_product_price", { productId: s.product.id, salePrice: 1 }, "b")], inputTokens: 100 },
      { content: "Sales: nothing yet this month.\nStock: all fine.", inputTokens: 100 },
    ]);
    expect(finished).toMatchObject({ status: "completed", result: "Sales: nothing yet this month.\nStock: all fine." });
    expect(finished.steps.map((step) => [step.name, step.status])).toEqual([["report", "completed"]]);
    expect(model.requests[0].tools.map((t) => t.name).sort()).toEqual([
      "get_customer_feedback",
      "get_my_products",
      "get_recent_orders",
      "get_sales_summary",
      "get_stock_suggestions",
    ]);
    const calls = await query<{ tool_name: string; decision: string }>("SELECT tool_name, decision FROM ai_agent_tool_calls ORDER BY id");
    expect(calls).toEqual([
      { tool_name: "get_sales_summary", decision: "executed" },
      { tool_name: "change_product_price", decision: "unknown_tool" },
    ]);
    expect(await queryOne("SELECT 1 FROM ai_approval_requests")).toBeNull();
    // The run is linked to the workflow; its conversation is not the seller's chat.
    expect(await query("SELECT workflow_run_id FROM ai_agent_tasks")).toEqual([{ workflow_run_id: finished.id }]);
    expect(await latestAgentSession(s.ref)).toBeNull();
    const [note] = await query<{ kind: string; link: string; body: string }>("SELECT kind, link, body FROM notifications WHERE seller_id = $1", [s.seller.id]);
    expect(note).toEqual({ kind: "ai_report", link: "/dashboard/ai-reports", body: "Sales: nothing yet this month." });
  });

  it("never give an admin more than their permissions, and stop when rights are lost", async () => {
    const viewer = await newAdmin(["view_dashboard"]);
    const { finished, model } = await run("admin_daily_briefing", viewer.ref, [{ content: "All quiet." }]);
    expect(finished.status).toBe("completed");
    expect(model.requests[0].tools.map((t) => t.name).sort()).toEqual(["get_marketplace_overview", "get_operational_alerts"]);

    // A seller suspended after the report was queued gets nothing.
    const s = await shop();
    await enqueueWorkflow({ kind: "seller_weekly_report", actor: s.ref, trigger: "schedule", budgetMicroUsd: 30_000 });
    await query("UPDATE sellers SET suspended_at = now(), suspension_reason = 't' WHERE id = $1", [s.seller.id]);
    const [claimed] = await claimQueuedWorkflows(5);
    const stopped = await runWorkflow(claimed, definitions.seller_weekly_report, {
      model: scriptedModel([{ content: "never" }]),
      registry,
      store: databaseAgentStore,
      approvals,
      limits: LIMITS,
    });
    expect(stopped).toMatchObject({ status: "failed", error: "The account this was for can no longer run it.", steps: [] });
  });

  it("start once however often they are asked for, and are taken by one worker only", async () => {
    const s = await shop();
    const first = await enqueueWorkflow({ kind: "seller_weekly_report", actor: s.ref, trigger: "manual", budgetMicroUsd: 30_000 });
    const second = await enqueueWorkflow({ kind: "seller_weekly_report", actor: s.ref, trigger: "schedule", budgetMicroUsd: 30_000 });
    expect(second).toMatchObject({ created: false, run: { id: first.run.id } });
    const [a, b] = await Promise.all([claimQueuedWorkflows(5), claimQueuedWorkflows(5)]);
    expect(a.length + b.length).toBe(1);
  });

  it("stop when the shared budget runs out", async () => {
    const s = await shop();
    const { finished } = await run("seller_weekly_report", s.ref, [{ toolCalls: [toolCall("get_sales_summary", {})], inputTokens: 5_000 }, { content: "x" }], 1_000);
    expect(finished).toMatchObject({ status: "failed", steps: [{ name: "report", status: "failed" }] });
    expect(finished.error).toMatch(/did not finish/);
  });

  it("sweep recent listings in code and only prepare take-down requests for review", async () => {
    const moderator = await newAdmin(["moderate_products"]);
    await shop();
    const bad = await shop({ title: "Designer bag first copy", shortDescription: "WhatsApp 08031234567 to pay directly" });
    const { finished } = await run("admin_moderation_sweep", moderator.ref, [
      { toolCalls: [toolCall("check_listing", { productId: bad.product.id }, "a")] },
      { toolCalls: [toolCall("take_down_product", { productId: bad.product.id, reason: "Counterfeit wording and a phone number" }, "b")] },
      { content: "Prepared one take-down request." },
    ]);
    expect(finished.status).toBe("completed");
    expect(finished.steps.map((step) => [step.name, step.status, step.note ?? null])).toEqual([
      ["scan", "completed", null],
      ["requests", "completed", "1 request(s) prepared for review"],
    ]);
    expect(finished.result).toMatch(/Checked 2 live listing\(s\).*1 had serious findings/);
    // Nothing was taken down: another admin must approve.
    const [request] = await query<{ action: string; approver: string; status: string }>("SELECT action, approver, status FROM ai_approval_requests");
    expect(request).toEqual({ action: "take_down_product", approver: "admin", status: "pending" });
    expect(await queryOne("SELECT 1 FROM products WHERE removed_at IS NOT NULL")).toBeNull();
  });

  it("keep what a stopped sweep prepared, and show an interrupted step as failed", async () => {
    const moderator = await newAdmin(["moderate_products"]);
    const bad = await shop({ title: "Designer bag first copy", shortDescription: "WhatsApp 08031234567 to pay directly" });
    // The assistant prepares a request, then keeps looking until it runs out of steps.
    const looping = Array.from({ length: 10 }, (_, i) => ({ toolCalls: [toolCall("check_listing", { productId: bad.product.id }, `c${i}`)] }));
    const { finished } = await run("admin_moderation_sweep", moderator.ref, [
      { toolCalls: [toolCall("take_down_product", { productId: bad.product.id, reason: "Counterfeit wording and a phone number" }, "t")] },
      ...looping,
    ]);
    expect(finished.status).toBe("failed");
    expect(finished.error).toMatch(/did not finish/);
    expect(finished.result).toMatch(/Take down "Designer bag first copy".*waiting for another administrator's review/s);

    // A crash mid-step: the stuck run is failed and its step no longer shows as running.
    const s = await shop();
    await enqueueWorkflow({ kind: "seller_weekly_report", actor: s.ref, trigger: "manual", budgetMicroUsd: 30_000 });
    const [claimed] = await claimQueuedWorkflows(5);
    await saveWorkflowProgress(claimed.id, [{ name: "report", status: "running", startedAt: new Date().toISOString() }], 0);
    await query("UPDATE ai_workflow_runs SET started_at = now() - interval '1 hour' WHERE id = $1", [claimed.id]);
    expect(await failStuckWorkflows(20)).toBe(1);
    const [stuck] = await query<{ status: string; steps: { status: string }[] }>("SELECT status, steps FROM ai_workflow_runs WHERE id = $1", [claimed.id]);
    expect(stuck).toMatchObject({ status: "failed", steps: [{ status: "failed" }] });
  });

  it("skip the agent when the sweep finds nothing", async () => {
    const moderator = await newAdmin(["moderate_products"]);
    await shop();
    const { finished, model } = await run("admin_moderation_sweep", moderator.ref, [{ content: "never" }]);
    expect(finished).toMatchObject({ status: "completed", costMicroUsd: 0 });
    expect(finished.steps.map((step) => step.status)).toEqual(["completed", "skipped"]);
    expect(model.requests).toEqual([]);
  });
});

describe("customer-to-shop handoff", () => {
  it("passes a confirmed question into the shop's chat, which only that seller's assistant sees", async () => {
    const s = await shop();
    const other = await shop();
    const buyer = await createUser({ name: "Bola Ade", email: "bola@example.com", passwordHash: null });
    const sessionId = await createAgentSession({ type: "user", id: buyer.id });
    const model = scriptedModel([
      { toolCalls: [toolCall("ask_shop", { productId: s.product.id, question: "Is this shirt 100% cotton?" })] },
      { content: "Please confirm sending your question." },
    ]);
    const result = await runAgent(
      { agent: customerAgent({ shippingPerShopNaira: 1500, returnWindowDays: 7 }), actor: { role: "customer", userId: buyer.id }, sessionId, message: "Ask the shop" },
      { model, registry, store: databaseAgentStore, limits: LIMITS, approvals },
    );
    expect(result.approvals[0].summary).toBe(`Send this question about "Blue Shirt" to "Shop ${n - 1}".`);
    expect(await queryOne("SELECT 1 FROM conversation_messages")).toBeNull();

    expect(await approvals.decide(result.approvals[0].id, { type: "user", id: buyer.id }, "approve")).toMatchObject({
      ok: true,
      request: { status: "completed" },
    });
    const [message] = await query<{ body: string; sender: string }>("SELECT body, sender FROM conversation_messages");
    expect(message).toEqual({ body: "Is this shirt 100% cotton?", sender: "buyer" });

    const signal = new AbortController().signal;
    const mine = (await getCustomerQuestionsTool.run({ limit: undefined }, { actor: { role: "seller", sellerId: s.seller.id, shopId: s.shop.id }, signal })) as {
      conversations: { customer: string; unread: number; lastMessage: string }[];
    };
    expect(mine.conversations).toEqual([expect.objectContaining({ customer: "Bola", unread: 1, lastMessage: "Is this shirt 100% cotton?" })]);
    expect(JSON.stringify(mine)).not.toMatch(/bola@example\.com|Ade/);
    expect(await getCustomerQuestionsTool.run({ limit: undefined }, { actor: { role: "seller", sellerId: other.seller.id, shopId: other.shop.id }, signal })).toEqual({
      conversations: [],
      replyIn: "/dashboard/inbox",
    });
  });
});
