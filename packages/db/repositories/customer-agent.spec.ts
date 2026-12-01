import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query, queryOne } from "../index";
import { createSeller, createUser } from "./accounts";
import { createUserAddress } from "./addresses";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart, getCart } from "./cart";
import { placeOrder } from "./orders";
import { setPersonalization } from "./recommendations";
import { createAgentSession, deleteAgentSession, visibleAgentMessages } from "./agents";
import {
  deleteCustomerMemory,
  deleteUnusedCustomerMemory,
  listCustomerMemory,
  MAX_MEMORY_NOTES,
  saveCustomerMemory,
} from "./customer-memory";
import { AgentLimits, runAgent, ToolRegistry } from "@packages/agents";
import { customerAgent, customerContext } from "@packages/agents/agents/customer";
import { createApprovalService } from "@packages/agents/approvals";
import { databaseAgentStore } from "@packages/agents/db-store";
import { scriptedModel, toolCall } from "@packages/agents/scripted-model";
import { addToCartTool } from "@packages/agents/tools/cart";
import { getProductDetailsTool, searchProductsTool } from "@packages/agents/tools/catalog";
import { getMyCartTool, getMyOrdersTool, getOrderDetailsTool } from "@packages/agents/tools/customer";
import { forgetPreferenceTool, rememberPreferenceTool } from "@packages/agents/tools/memory";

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
  maxToolResultChars: 4_000,
  runBudgetMicroUsd: 50_000,
  dailyBudgetPerActorMicroUsd: 500_000,
  dailyBudgetMicroUsd: 5_000_000,
};

const registry = new ToolRegistry()
  .register(searchProductsTool)
  .register(getProductDetailsTool)
  .register(getMyOrdersTool)
  .register(getOrderDetailsTool)
  .register(getMyCartTool)
  .register(rememberPreferenceTool)
  .register(forgetPreferenceTool)
  .register(addToCartTool);
const approvals = createApprovalService(registry);
const agent = customerAgent({ shippingPerShopNaira: 1500, returnWindowDays: 7 });
const signal = new AbortController().signal;

let n = 0;
const shopWithShirt = async (stock = 5) => {
  n += 1;
  const seller = await createSeller({ name: "S", email: `s${n}@example.com`, passwordHash: "h", phoneNumber: "1", country: "NG" });
  await verifySeller(seller.id);
  const shop = await createShop({ sellerId: seller.id, name: `Ada Fabrics ${n}`, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
  return createProduct({
    shopId: shop.id,
    title: "Blue Ankara Shirt",
    slug: `blue-ankara-shirt-${n}`,
    category: "Fashion",
    subCategory: "Men",
    shortDescription: "A shirt",
    detailedDescription: "",
    tags: ["shirt"],
    colors: ["Blue", "Red"],
    sizes: ["M", "L"],
    customSpecifications: [{ name: "Material", value: "Cotton" }],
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
};

const buyer = async () => {
  n += 1;
  const user = await createUser({ name: "B", email: `b${n}@example.com`, passwordHash: null });
  await query("UPDATE users SET personalization_enabled = true WHERE id = $1", [user.id]);
  const address = await createUserAddress(user.id, {
    label: "Home",
    fullName: "Bola",
    phoneNumber: "08012345678",
    line1: "12 Allen Ave",
    city: "Ikeja",
    state: "Lagos",
    country: "NG",
    isDefault: true,
  });
  return { user, address: address!, actor: { role: "customer" as const, userId: user.id }, me: { type: "user" as const, id: user.id } };
};

const ask = async (who: Awaited<ReturnType<typeof buyer>>, steps: Parameters<typeof scriptedModel>[0], message = "help") => {
  const sessionId = await createAgentSession(who.me);
  const model = scriptedModel(steps);
  const result = await runAgent(
    { agent, actor: who.actor, sessionId, message, context: await customerContext(who.user.id) },
    { model, registry, store: databaseAgentStore, limits: LIMITS, approvals },
  );
  /** What the model was told by the n-th tool call. */
  const toolResult = (i: number) => JSON.parse(model.requests[i + 1].messages.filter((m) => m.role === "tool").at(-1)!.content as string);
  return { result, model, toolResult, sessionId };
};

describe("the customer's own orders", () => {
  it("are found by number or id for their owner only, without the delivery address", async () => {
    const product = await shopWithShirt();
    const ada = await buyer();
    const bola = await buyer();
    await addToCart(ada.user.id, product.id, 2, { selectedColor: "Blue", selectedSize: "M" });
    const { order } = await placeOrder({
      userId: ada.user.id,
      idempotencyKey: "k1",
      paymentMethod: "cash_on_delivery",
      address: ada.address,
      shippingPerShopMinor: 150_000,
      commissionBps: 500,
      reservationMinutes: 30,
    });

    const mine = await getOrderDetailsTool.run({ order: order.orderNumber }, { actor: ada.actor, signal });
    expect(mine).toMatchObject({
      found: true,
      order: { orderNumber: order.orderNumber, total: 31_500, delivery: 1_500, link: `/orders/${order.id}` },
    });
    expect(JSON.stringify(mine)).not.toMatch(/Allen|08012345678|Bola/);
    expect(await getOrderDetailsTool.run({ order: order.id }, { actor: ada.actor, signal })).toMatchObject({ found: true });

    // Another customer cannot see it by number or id.
    expect(await getOrderDetailsTool.run({ order: order.orderNumber }, { actor: bola.actor, signal })).toEqual({ found: false });
    expect(await getOrderDetailsTool.run({ order: order.id }, { actor: bola.actor, signal })).toEqual({ found: false });
    expect(await getMyOrdersTool.run({ limit: undefined }, { actor: bola.actor, signal })).toEqual({ orders: [] });
    const list = (await getMyOrdersTool.run({ limit: undefined }, { actor: ada.actor, signal })) as { orders: { shops: { items: string[] }[] }[] };
    expect(list.orders[0].shops[0].items).toEqual(["2 × Blue Ankara Shirt"]);
  });
});

describe("adding to the cart through the assistant", () => {
  it("only proposes; the customer confirms, and it is added once", async () => {
    const product = await shopWithShirt();
    const ada = await buyer();
    const { result, toolResult } = await ask(ada, [
      { toolCalls: [toolCall("add_to_cart", { productId: product.id, quantity: 2, color: "blue", size: "M" })] },
      { content: "Please confirm." },
    ]);
    expect(toolResult(0).data).toMatchObject({
      status: "awaiting_approval",
      whatWillChange: 'Add 2 × "Blue Ankara Shirt" (Blue, M) at ₦15,000 each to your cart.',
    });
    expect(await getCart(ada.user.id)).toEqual([]);

    const [approval] = result.approvals;
    const [first, second] = await Promise.all([
      approvals.decide(approval.id, ada.me, "approve"),
      approvals.decide(approval.id, ada.me, "approve"),
    ]);
    expect(first.ok && second.ok).toBe(true);
    const cart = await getCart(ada.user.id);
    expect(cart.map((line) => [line.quantity, line.selectedColor, line.selectedSize])).toEqual([[2, "Blue", "M"]]);
  });

  it("asks again if the cart changed in between, and refuses impossible requests up front", async () => {
    const product = await shopWithShirt(3);
    const ada = await buyer();
    const { result } = await ask(ada, [
      { toolCalls: [toolCall("add_to_cart", { productId: product.id, quantity: 1, color: "Red", size: "L" })] },
      { content: "Confirm?" },
    ]);
    await addToCart(ada.user.id, product.id, 1, { selectedColor: "Red", selectedSize: "L" });
    expect(await approvals.decide(result.approvals[0].id, ada.me, "approve")).toMatchObject({
      ok: true,
      request: { status: "failed", error: expect.stringMatching(/cart changed/) },
    });
    expect((await getCart(ada.user.id))[0].quantity).toBe(1);

    for (const [input, why] of [
      [{ productId: product.id, quantity: 1 }, "Choose a colour first: Blue, Red."],
      [{ productId: product.id, quantity: 1, color: "Green", size: "M" }, "That colour is not available. Choices: Blue, Red."],
      [{ productId: product.id, quantity: 4, color: "Red", size: "M" }, "Only 3 left in stock."],
      [{ productId: "00000000-0000-4000-8000-000000000000", quantity: 1 }, "That product is not available."],
    ] as const) {
      const { toolResult } = await ask(ada, [{ toolCalls: [toolCall("add_to_cart", input)] }, { content: "Sorry." }]);
      expect(toolResult(0)).toEqual({ ok: false, error: why });
    }
  });
});

describe("the assistant's memory", () => {
  it("keeps stated preferences for that customer only, and never personal details", async () => {
    const ada = await buyer();
    const bola = await buyer();
    const { toolResult } = await ask(ada, [
      { toolCalls: [toolCall("remember_preference", { topic: "size", note: "wears size 42 shoes" })] },
      { content: "Noted." },
    ]);
    expect(toolResult(0)).toMatchObject({ ok: true, data: { saved: true } });

    for (const note of [
      "my email is ada@example.com",
      "call me on 0803 123 4567",
      "my number is +2348031234567",
      "deliver to 5 Allen Street",
      "account number 0123456789",
      "my card pin is 1234",
      "my BVN is 22222222222",
    ]) {
      expect(await rememberPreferenceTool.run({ topic: "other", note }, { actor: ada.actor, signal })).toMatchObject({ saved: false });
    }
    // Ordinary preferences that only look similar are kept.
    for (const note of ["laptop with a dedicated graphics card", "prefers flat shoes", "budget 50000-100000", "sizes 40 41 42 43 44"]) {
      expect(await rememberPreferenceTool.run({ topic: "other", note }, { actor: bola.actor, signal })).toMatchObject({ saved: true });
    }
    // Nothing is saved once the assistant has given up on the step.
    const gaveUp = new AbortController();
    gaveUp.abort();
    await expect(rememberPreferenceTool.run({ topic: "brand", note: "likes Tecno" }, { actor: bola.actor, signal: gaveUp.signal })).rejects.toThrow(
      /timed out/,
    );
    expect((await listCustomerMemory(bola.user.id)).map((x) => x.note)).not.toContain("likes Tecno");
    await query("DELETE FROM ai_customer_memory WHERE user_id = $1", [bola.user.id]);
    // Saying it twice keeps one note.
    await rememberPreferenceTool.run({ topic: "size", note: "Wears size 42 shoes" }, { actor: ada.actor, signal });
    const notes = await listCustomerMemory(ada.user.id);
    expect(notes.map((x) => x.note)).toEqual(["wears size 42 shoes"]);
    expect(await listCustomerMemory(bola.user.id)).toEqual([]);

    // The next conversation starts with it, marked as the customer's own words.
    const context = await customerContext(ada.user.id);
    expect(context).toContain('[size] "wears size 42 shoes"');
    expect(await customerContext(bola.user.id)).toBe("You have no remembered preferences for this customer yet.");

    // Another customer cannot delete it, even with the id.
    expect(await deleteCustomerMemory(bola.user.id, notes[0].id)).toBe(false);
    expect(await forgetPreferenceTool.run({ noteId: notes[0].id }, { actor: bola.actor, signal })).toEqual({ forgotten: false });
    expect(await forgetPreferenceTool.run({ noteId: notes[0].id }, { actor: ada.actor, signal })).toEqual({ forgotten: true });
  });

  it("is limited, off when personalisation is off, deleted with it, and forgotten when unused", async () => {
    const ada = await buyer();
    for (let i = 0; i < MAX_MEMORY_NOTES; i += 1) {
      expect(await saveCustomerMemory(ada.user.id, { topic: "brand", note: `brand ${i}` })).toMatchObject({ status: "saved" });
    }
    expect(await saveCustomerMemory(ada.user.id, { topic: "brand", note: "one more" })).toEqual({ status: "full" });

    await setPersonalization(ada.user.id, false);
    expect(await listCustomerMemory(ada.user.id)).toEqual([]);
    expect(await saveCustomerMemory(ada.user.id, { topic: "size", note: "42" })).toEqual({ status: "personalization_off" });
    expect(await customerContext(ada.user.id)).toMatch(/Personalisation is off/);

    await setPersonalization(ada.user.id, true);
    await saveCustomerMemory(ada.user.id, { topic: "size", note: "42" });
    await query("UPDATE ai_customer_memory SET last_used_at = now() - interval '400 days'");
    expect(await deleteUnusedCustomerMemory(365)).toBe(1);
  });
});

describe("conversations", () => {
  it("show the customer only their messages and the answers, and can be deleted by them only", async () => {
    await shopWithShirt();
    const ada = await buyer();
    const bola = await buyer();
    const { sessionId } = await ask(
      ada,
      [{ toolCalls: [toolCall("search_products", { query: "shirt" })] }, { content: "Here is a shirt." }],
      "Any shirts?",
    );
    expect((await visibleAgentMessages(sessionId, ada.me, 50)).map((m) => [m.role, m.content])).toEqual([
      ["user", "Any shirts?"],
      ["assistant", "Here is a shirt."],
    ]);
    expect(await visibleAgentMessages(sessionId, bola.me, 50)).toEqual([]);
    expect(await deleteAgentSession(sessionId, bola.me)).toBe(false);
    expect(await deleteAgentSession(sessionId, ada.me)).toBe(true);
    expect(await queryOne("SELECT 1 FROM ai_agent_messages WHERE session_id = $1", [sessionId])).toBeNull();
  });
});
