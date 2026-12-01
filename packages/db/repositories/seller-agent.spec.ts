import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query, queryOne } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { createAgentSession } from "./agents";
import { listSellerMemory, saveSellerMemory } from "./seller-memory";
import { AgentLimits, runAgent, ToolRegistry } from "@packages/agents";
import { sellerAgent, sellerContext } from "@packages/agents/agents/seller";
import { createApprovalService } from "@packages/agents/approvals";
import { databaseAgentStore } from "@packages/agents/db-store";
import { scriptedModel, toolCall } from "@packages/agents/scripted-model";
import { updateProductStockTool } from "@packages/agents/tools/inventory";
import { changeProductPriceTool, publishProductTool, updateProductDescriptionTool } from "@packages/agents/tools/listing";
import { forgetBusinessPreferenceTool, rememberBusinessPreferenceTool } from "@packages/agents/tools/memory";
import {
  getCustomerFeedbackTool,
  getMyProductTool,
  getMyProductsTool,
  getRecentOrdersTool,
  getSalesSummaryTool,
  getStockSuggestionsTool,
  suggestedRestock,
} from "@packages/agents/tools/seller";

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
  .register(getSalesSummaryTool)
  .register(getMyProductsTool)
  .register(getMyProductTool)
  .register(getStockSuggestionsTool)
  .register(getCustomerFeedbackTool)
  .register(getRecentOrdersTool)
  .register(rememberBusinessPreferenceTool)
  .register(forgetBusinessPreferenceTool)
  .register(updateProductStockTool)
  .register(changeProductPriceTool)
  .register(updateProductDescriptionTool)
  .register(publishProductTool);
const approvals = createApprovalService(registry);
const agent = sellerAgent({ commissionPercent: 5 });
const signal = new AbortController().signal;

let n = 0;
const sellerWithShop = async () => {
  n += 1;
  const seller = await createSeller({ name: "S", email: `s${n}@example.com`, passwordHash: "h", phoneNumber: "1", country: "NG" });
  await verifySeller(seller.id);
  const shop = await createShop({ sellerId: seller.id, name: `Shop ${n}`, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
  const product = (overrides: { status?: "Active" | "Draft"; images?: number; title?: string } = {}) => {
    n += 1;
    return createProduct({
      shopId: shop.id,
      title: overrides.title ?? "Blue Ankara Shirt",
      slug: `product-${n}`,
      category: "Fashion",
      subCategory: "Men",
      shortDescription: "A shirt",
      detailedDescription: "<p>Made in <b>Lagos</b></p>",
      tags: ["shirt"],
      colors: ["Blue"],
      sizes: ["M"],
      customSpecifications: [{ name: "Material", value: "Cotton" }],
      customProperties: [],
      currency: "NGN",
      regularPriceMinor: 2_000_000,
      salePriceMinor: 1_500_000,
      stock: 4,
      cashOnDelivery: true,
      status: overrides.status ?? "Active",
      images: Array.from({ length: overrides.images ?? 1 }, (_, i) => ({ fileId: `f-${n}-${i}`, url: `https://x/${n}-${i}.jpg` })),
      discountCodeIds: [],
    });
  };
  return {
    seller,
    shop,
    product,
    actor: { role: "seller" as const, sellerId: seller.id, shopId: shop.id },
    me: { type: "seller" as const, id: seller.id },
  };
};

const ask = async (ctx: Awaited<ReturnType<typeof sellerWithShop>>, call: ReturnType<typeof toolCall>) => {
  const sessionId = await createAgentSession(ctx.me);
  const model = scriptedModel([{ toolCalls: [call] }, { content: "ok" }]);
  const result = await runAgent(
    { agent, actor: ctx.actor, sessionId, message: "help", context: await sellerContext(ctx.seller.id, ctx.shop.id) },
    { model, registry, store: databaseAgentStore, limits: LIMITS, approvals },
  );
  const told = JSON.parse(model.requests[1].messages.at(-1)!.content as string);
  return { result, told };
};

const priceOf = async (productId: string) =>
  queryOne<{ sale: number; regular: number; status: string; short: string }>(
    "SELECT sale_price_minor AS sale, regular_price_minor AS regular, status, short_description AS short FROM products WHERE id = $1",
    [productId],
  );

describe("what the seller's assistant can see", () => {
  it("is only the seller's own shop, with listing issues and without buyers' details", async () => {
    const a = await sellerWithShop();
    const b = await sellerWithShop();
    const mine = await a.product();
    await a.product({ status: "Draft", title: "Draft Cap" });
    const theirs = await b.product({ title: "Their Secret Product" });
    const buyer = await createUser({ name: "Bola Ade", email: "bola@example.com", passwordHash: null });
    await query("INSERT INTO product_reviews (product_id, user_id, rating, review) VALUES ($1, $2, 2, 'Colour faded after one wash')", [mine.id, buyer.id]);

    const list = (await getMyProductsTool.run({ filter: undefined, limit: undefined }, { actor: a.actor, signal })) as {
      products: { title: string; issues: string[]; status: string }[];
    };
    expect(list.products.map((p) => p.title).sort()).toEqual(["Blue Ankara Shirt", "Draft Cap"]);
    expect(list.products.find((p) => p.title === "Blue Ankara Shirt")!.issues).toEqual(
      expect.arrayContaining(["Fewer than 3 photos", "Very short description", "Fewer than 3 search tags", "No brand"]),
    );
    const drafts = (await getMyProductsTool.run({ filter: "draft", limit: undefined }, { actor: a.actor, signal })) as { products: unknown[] };
    expect(drafts.products).toHaveLength(1);

    // Another shop's product is simply not found, even by id.
    expect(await getMyProductTool.run({ productId: theirs.id }, { actor: a.actor, signal })).toEqual({ found: false });
    const details = (await getMyProductTool.run({ productId: mine.id }, { actor: a.actor, signal })) as { product: { detailedDescription: string } };
    expect(details.product.detailedDescription).toBe("Made in Lagos");

    const feedback = (await getCustomerFeedbackTool.run({ limit: undefined }, { actor: a.actor, signal })) as {
      averageOfTheseReviews: number;
      reviews: { review: string; about: string }[];
    };
    expect(feedback).toMatchObject({ averageOfTheseReviews: 2, reviews: [{ review: "Colour faded after one wash", about: "Blue Ankara Shirt" }] });
    expect(JSON.stringify(feedback)).not.toMatch(/bola@example.com/);
    expect(await getCustomerFeedbackTool.run({ limit: undefined }, { actor: b.actor, signal })).toMatchObject({ count: 0 });

    expect(await getRecentOrdersTool.run({ status: undefined, limit: undefined }, { actor: a.actor, signal })).toEqual({ orders: [] });
    expect(await getSalesSummaryTool.run({ months: 2 }, { actor: a.actor, signal })).toMatchObject({ allTime: { orders: 0 } });
    expect(await getStockSuggestionsTool.run({}, { actor: a.actor, signal })).toMatchObject({ products: [] });
  });

  it("suggests restock quantities that cover about a month of sales", () => {
    expect(suggestedRestock(10, 2)).toBe(10);
    expect(suggestedRestock(10, 20)).toBe(0);
    expect(suggestedRestock(0, 0)).toBe(0);
  });
});

describe("listing changes the assistant proposes", () => {
  it("changes the price only after the seller confirms, and only if it is unchanged", async () => {
    const ctx = await sellerWithShop();
    const product = await ctx.product();
    const { result, told } = await ask(ctx, toolCall("change_product_price", { productId: product.id, salePrice: 9000, reason: "Slow sales" }));
    expect(told.data.whatWillChange).toBe('Change the price of "Blue Ankara Shirt" from ₦15,000 to ₦9,000.');
    expect(await priceOf(product.id)).toMatchObject({ sale: 1_500_000 });
    const [approval] = result.approvals;
    // A 40% cut is flagged.
    const [{ risk }] = await query<{ risk: string }>("SELECT risk FROM ai_approval_requests WHERE id = $1", [approval.id]);
    expect(risk).toBe("medium");
    expect(await approvals.decide(approval.id, ctx.me, "approve")).toMatchObject({ ok: true, request: { status: "completed" } });
    expect(await priceOf(product.id)).toMatchObject({ sale: 900_000, regular: 2_000_000 });

    // Changed in the dashboard meanwhile: not overwritten.
    const second = await ask(ctx, toolCall("change_product_price", { productId: product.id, salePrice: 10000 }));
    await query("UPDATE products SET sale_price_minor = 950000 WHERE id = $1", [product.id]);
    expect(await approvals.decide(second.result.approvals[0].id, ctx.me, "approve")).toMatchObject({ ok: true, request: { status: "failed" } });
    expect(await priceOf(product.id)).toMatchObject({ sale: 950_000 });

    // Impossible prices are refused before any request.
    const above = await ask(ctx, toolCall("change_product_price", { productId: product.id, salePrice: 25000 }));
    expect(above.told).toEqual({ ok: false, error: "The selling price cannot be above the regular price (₦20,000)." });
  });

  it("rewrites the short description only with plain text the seller confirmed", async () => {
    const ctx = await sellerWithShop();
    const product = await ctx.product();
    const bad = await ask(
      ctx,
      toolCall("update_product_description", { productId: product.id, shortDescription: "Lovely shirt, WhatsApp 08031234567 for a discount" }),
    );
    expect(bad.told).toEqual({ ok: false, error: "A description cannot contain links, contact details, HTML or secrets." });

    const text = "Soft cotton Ankara shirt in blue, size M. Breathable for Lagos heat.";
    const good = await ask(ctx, toolCall("update_product_description", { productId: product.id, shortDescription: text }));
    expect(await approvals.decide(good.result.approvals[0].id, ctx.me, "approve")).toMatchObject({ ok: true, request: { status: "completed" } });
    expect((await priceOf(product.id))!.short).toBe(text);
  });

  it("publishes a draft with photos after confirmation, and refuses a draft without", async () => {
    const ctx = await sellerWithShop();
    const noPhotos = await ctx.product({ status: "Draft", images: 0 });
    expect((await ask(ctx, toolCall("publish_product", { productId: noPhotos.id }))).told).toEqual({
      ok: false,
      error: "Add at least one photo before publishing.",
    });
    const draft = await ctx.product({ status: "Draft" });
    const { result } = await ask(ctx, toolCall("publish_product", { productId: draft.id }));
    expect(await approvals.decide(result.approvals[0].id, ctx.me, "approve")).toMatchObject({ ok: true, request: { status: "completed" } });
    expect((await priceOf(draft.id))!.status).toBe("Active");
  });

  it("never touches another seller's product", async () => {
    const a = await sellerWithShop();
    const b = await sellerWithShop();
    const theirs = await b.product();
    for (const call of [
      toolCall("change_product_price", { productId: theirs.id, salePrice: 100 }),
      toolCall("update_product_description", { productId: theirs.id, shortDescription: "Completely different description here" }),
      toolCall("update_product_stock", { productId: theirs.id, stock: 0 }),
    ]) {
      expect((await ask(a, call)).told).toMatchObject({ ok: false });
    }
    const [{ count }] = await query<{ count: number }>("SELECT count(*)::int AS count FROM ai_approval_requests");
    expect(count).toBe(0);
    expect(await priceOf(theirs.id)).toMatchObject({ sale: 1_500_000 });
  });
});

describe("the seller's assistant memory", () => {
  it("keeps business preferences per seller, and uses them with recent approved changes", async () => {
    const a = await sellerWithShop();
    const b = await sellerWithShop();
    expect(await rememberBusinessPreferenceTool.run({ topic: "reporting", note: "weekly totals first" }, { actor: a.actor, signal })).toMatchObject({
      saved: true,
    });
    expect(
      await rememberBusinessPreferenceTool.run({ topic: "other", note: "my account number 0123456789" }, { actor: a.actor, signal }),
    ).toMatchObject({ saved: false });
    expect(await listSellerMemory(b.seller.id)).toEqual([]);

    const product = await a.product();
    const { result } = await ask(a, toolCall("update_product_stock", { productId: product.id, stock: 9 }));
    await approvals.decide(result.approvals[0].id, a.me, "approve");

    const context = await sellerContext(a.seller.id, a.shop.id);
    expect(context).toContain('[reporting] "weekly totals first"');
    expect(context).toContain('Set the stock of \\"Blue Ankara Shirt\\" from 4 to 9.');
    expect(await sellerContext(b.seller.id, b.shop.id)).not.toMatch(/weekly totals|Blue Ankara/);

    // Suspended sellers add nothing new.
    await query("UPDATE sellers SET suspended_at = now(), suspension_reason = 't' WHERE id = $1", [a.seller.id]);
    expect(await saveSellerMemory(a.seller.id, { topic: "pricing", note: "round to 500" })).toEqual({ status: "not_allowed" });
  });
});

describe("what changed between the request and the confirmation", () => {
  it("never leaves a running offer above the new price, and never publishes what Ebuy took down", async () => {
    const ctx = await sellerWithShop();
    const product = await ctx.product();
    const cut = await ask(ctx, toolCall("change_product_price", { productId: product.id, salePrice: 12000 }));
    // An offer at ₦13,000 starts before the seller confirms.
    await query(
      "UPDATE products SET offer_price_minor = 1300000, starting_date = now() - interval '1 hour', ending_date = now() + interval '1 day' WHERE id = $1",
      [product.id],
    );
    expect(await approvals.decide(cut.result.approvals[0].id, ctx.me, "approve")).toMatchObject({
      ok: true,
      request: { status: "failed", error: expect.stringMatching(/an offer on this product/) },
    });
    expect(await priceOf(product.id)).toMatchObject({ sale: 1_500_000 });

    const draft = await ctx.product({ status: "Draft" });
    const publish = await ask(ctx, toolCall("publish_product", { productId: draft.id }));
    await query("UPDATE products SET removed_at = now(), removal_reason = 'Counterfeit' WHERE id = $1", [draft.id]);
    expect(await approvals.decide(publish.result.approvals[0].id, ctx.me, "approve")).toMatchObject({ ok: true, request: { status: "failed" } });
    expect((await priceOf(draft.id))!.status).toBe("Draft");
  });

  it("only reprices naira products, and keeps every phone number format out of descriptions", async () => {
    const ctx = await sellerWithShop();
    const product = await ctx.product();
    await query("UPDATE products SET currency = 'USD' WHERE id = $1", [product.id]);
    expect((await ask(ctx, toolCall("change_product_price", { productId: product.id, salePrice: 80000 }))).told).toEqual({
      ok: false,
      error: "This product is priced in USD; change its price in the dashboard.",
    });
    for (const phone of ["+234 803 123 4567", "234-803-123-4567", "+234 (0)803 123 4567", "0803-123-4567"]) {
      const { told } = await ask(
        ctx,
        toolCall("update_product_description", { productId: product.id, shortDescription: `Quality shoes, call ${phone} for bulk orders` }),
      );
      expect(told).toEqual({ ok: false, error: "A description cannot contain links, contact details, HTML or secrets." });
    }
  });

  it("lets a closed shop or suspended seller look but not request changes", async () => {
    const ctx = await sellerWithShop();
    const product = await ctx.product();
    const readOnly = { ...ctx, actor: { ...ctx.actor, readOnly: true } };
    expect((await ask(readOnly, toolCall("get_my_products", {}))).told).toMatchObject({ ok: true });
    expect((await ask(readOnly, toolCall("update_product_stock", { productId: product.id, stock: 1 }))).told).toEqual({
      ok: false,
      error: "Changes are not available while your shop is closed or your account is suspended.",
    });
    expect(await sellerContext(ctx.seller.id, ctx.shop.id, true)).toMatch(/no changes can be requested/);
  });
});
