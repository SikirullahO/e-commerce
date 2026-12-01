import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { placeOrder } from "./orders";
import { setSellerSuspension } from "./admin-sellers";
import {
  countUnreadConversations,
  findConversation,
  findConversationWith,
  listChatReports,
  listConversations,
  listMessages,
  markConversationRead,
  MESSAGES_PER_MINUTE,
  NEW_CONVERSATIONS_PER_DAY,
  openChatReport,
  Participant,
  reportConversation,
  resolveChatReport,
  sendBuyerMessageToShop,
  sendMessage,
  sendSellerMessageAboutOrder,
} from "./chat";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;
const admin = { id: "00000000-0000-4000-8000-0000000000cc", email: "moderator@example.com" };

const shop = async (name = "Ada Fabrics", verified = true) => {
  n += 1;
  const seller = await createSeller({ name, email: `seller${n}@example.com`, passwordHash: "h", phoneNumber: "1", country: "NG" });
  if (verified) await verifySeller(seller.id);
  const created = await createShop({ sellerId: seller.id, name, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
  const product = await createProduct({
    shopId: created.id,
    title: "Ankara shirt",
    slug: `ankara-${n}`,
    category: "Fashion",
    subCategory: "Men",
    shortDescription: "d",
    detailedDescription: "",
    tags: [],
    colors: [],
    sizes: [],
    customSpecifications: [],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: 500000,
    salePriceMinor: 500000,
    stock: 10,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  return { seller, shop: created, product, as: { side: "seller", shopId: created.id } as Participant };
};

const buyer = async (name = "Bola") => {
  n += 1;
  const user = await createUser({ name, email: `buyer${n}@example.com`, passwordHash: null });
  return { user, as: { side: "buyer", userId: user.id } as Participant };
};

const codOrder = async (userId: string, productId: string) => {
  const address = await createUserAddress(userId, {
    label: "Home",
    fullName: "B",
    phoneNumber: "08012345678",
    line1: "1 Road",
    city: "Ikeja",
    state: "Lagos",
    country: "NG",
    isDefault: true,
  });
  await addToCart(userId, productId, 1);
  n += 1;
  return (
    await placeOrder({
      userId,
      idempotencyKey: `k-${n}`,
      paymentMethod: "cash_on_delivery",
      address: address!,
      shippingPerShopMinor: 0,
      commissionBps: 0,
      reservationMinutes: 30,
    })
  ).order;
};

const notifications = (column: "user_id" | "seller_id", id: string) =>
  query<{ kind: string; title: string; link: string }>(
    `SELECT kind, title, link FROM notifications WHERE ${column} = $1 AND kind = 'new_message' ORDER BY created_at`,
    [id],
  );

describe("starting and replying", () => {
  it("lets a buyer message a shop, about a product, and the seller reply", async () => {
    const s = await shop();
    const b = await buyer();

    const first = await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Is this in stock?", productId: s.product.id });
    expect(first.status).toBe("sent");
    const conversationId = first.status === "sent" ? first.conversationId : "";
    // Writing to the same shop again continues the same conversation.
    const again = await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Size L please" });
    expect(again).toMatchObject({ status: "sent", conversationId });
    expect(await findConversationWith(b.as, { shopId: s.shop.id })).toBe(conversationId);

    expect(await sendMessage(s.as, conversationId, { body: "Yes, we have L." })).toMatchObject({ status: "sent" });

    const messages = await listMessages(b.as, conversationId, { limit: 50 });
    expect(messages?.map((m) => [m.sender, m.body])).toEqual([
      ["buyer", "Is this in stock?"],
      ["buyer", "Size L please"],
      ["seller", "Yes, we have L."],
    ]);
    expect(messages?.[0].product).toEqual({ id: s.product.id, title: "Ankara shirt", slug: s.product.slug });

    const [summary] = await listConversations(s.as, { limit: 10, offset: 0 });
    expect(summary).toMatchObject({ id: conversationId, buyer: { name: "Bola" }, lastMessage: { sender: "seller" } });
  });

  it("only lets a buyer start a chat with a shop buyers can see", async () => {
    const hidden = await shop("Hidden", false);
    const b = await buyer();
    expect(await sendBuyerMessageToShop(b.user.id, hidden.shop.id, { body: "Hello" })).toEqual({ status: "unavailable" });
    expect(await sendBuyerMessageToShop(b.user.id, "00000000-0000-4000-8000-000000000000", { body: "Hello" })).toEqual({
      status: "unavailable",
    });
  });

  it("keeps an existing chat open after the seller is suspended, so orders can be sorted out", async () => {
    const s = await shop();
    const b = await buyer();
    await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Hello" });
    await setSellerSuspension(s.seller.id, admin, { suspend: "Under review." });
    expect((await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Where is my order?" })).status).toBe("sent");
  });

  it("lets a seller start a chat only with a buyer who ordered from them", async () => {
    const s = await shop();
    const other = await shop("Other shop");
    const b = await buyer();
    const order = await codOrder(b.user.id, s.product.id);

    expect(await sendSellerMessageAboutOrder(other.shop.id, order.id, { body: "Hi" })).toEqual({ status: "unavailable" });
    const sent = await sendSellerMessageAboutOrder(s.shop.id, order.id, { body: "Your order ships tomorrow." });
    expect(sent.status).toBe("sent");
    const messages = await listMessages(b.as, sent.status === "sent" ? sent.conversationId : "", { limit: 10 });
    expect(messages?.[0].order).toEqual({ id: order.id, orderNumber: order.orderNumber });
    expect(await findConversationWith(s.as, { orderId: order.id })).toBe(sent.status === "sent" ? sent.conversationId : "");
  });
});

describe("privacy and limits", () => {
  it("never shows or accepts messages in someone else's conversation", async () => {
    const s = await shop();
    const other = await shop("Other shop");
    const b = await buyer();
    const stranger = await buyer("Stranger");
    const sent = await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Hello" });
    const id = sent.status === "sent" ? sent.conversationId : "";

    expect(await listMessages(stranger.as, id, { limit: 10 })).toBeNull();
    expect(await listMessages(other.as, id, { limit: 10 })).toBeNull();
    expect(await findConversation(stranger.as, id)).toBeNull();
    expect(await sendMessage(other.as, id, { body: "Hi" })).toEqual({ status: "not_found" });
    expect(await markConversationRead(stranger.as, id, 999)).toBe(false);
    expect(await reportConversation(other.as, id, "Spam message here")).toBe("not_found");
    expect(await listConversations(stranger.as, { limit: 10, offset: 0 })).toEqual([]);
  });

  it("refuses a product or order that is not part of the conversation", async () => {
    const s = await shop();
    const other = await shop("Other shop");
    const b = await buyer();
    const otherOrder = await codOrder(b.user.id, other.product.id);
    expect(await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "This?", productId: other.product.id })).toEqual({
      status: "invalid_context",
    });
    expect(await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "My order", orderId: otherOrder.id })).toEqual({
      status: "invalid_context",
    });
  });

  it("limits how fast one buyer can send", async () => {
    const s = await shop();
    const b = await buyer();
    for (let i = 0; i < MESSAGES_PER_MINUTE; i += 1) {
      expect((await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: `m${i}` })).status).toBe("sent");
    }
    expect(await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "one more" })).toEqual({ status: "rate_limited" });
  });

  it("keeps messages unchangeable, but lets a removed product or order drop off", async () => {
    const s = await shop();
    const b = await buyer();
    await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Hello", productId: s.product.id });
    await expect(query("UPDATE conversation_messages SET body = 'edited'")).rejects.toThrow(/cannot be changed/);
    await expect(query("DELETE FROM conversation_messages")).rejects.toThrow(/cannot be changed/);

    // Purging a deleted product clears the link; the message stays.
    await query("DELETE FROM products WHERE id = $1", [s.product.id]);
    const [message] = await query<{ body: string; product_id: string | null }>(
      "SELECT body, product_id FROM conversation_messages",
    );
    expect(message).toEqual({ body: "Hello", product_id: null });

    // Deleting the whole conversation removes its messages.
    await query("DELETE FROM conversations");
    expect(await query("SELECT 1 FROM conversation_messages")).toEqual([]);
  });

  it("counts only chats the buyer started towards their daily limit", async () => {
    const b = await buyer();
    for (let i = 0; i < NEW_CONVERSATIONS_PER_DAY; i += 1) {
      const s = await shop(`Shop ${i}`);
      const order = await codOrder(b.user.id, s.product.id);
      expect((await sendSellerMessageAboutOrder(s.shop.id, order.id, { body: "Thanks for your order" })).status).toBe("sent");
    }
    const fresh = await shop("New shop");
    expect((await sendBuyerMessageToShop(b.user.id, fresh.shop.id, { body: "Hello" })).status).toBe("sent");
  });

  it("does not let a seller find a conversation through another shop's order", async () => {
    const s = await shop();
    const other = await shop("Other shop");
    const b = await buyer();
    await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Hello" });
    const otherOrder = await codOrder(b.user.id, other.product.id);
    expect(await findConversationWith(s.as, { orderId: otherOrder.id })).toBeNull();
  });
});

describe("unread and notifications", () => {
  it("counts unread messages per side and notifies once per burst", async () => {
    const s = await shop();
    const b = await buyer();
    const first = await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Hello" });
    const id = first.status === "sent" ? first.conversationId : "";
    await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Are you there?" });

    expect(await countUnreadConversations(s.as)).toBe(1);
    expect(await countUnreadConversations(b.as)).toBe(0);
    expect((await listConversations(s.as, { limit: 10, offset: 0 }))[0].unreadCount).toBe(2);
    // Two messages in a row: the seller is notified once.
    const sellerNotes = await notifications("seller_id", s.seller.id);
    expect(sellerNotes).toEqual([{ kind: "new_message", title: "New message from Bola", link: `/dashboard/inbox?c=${id}` }]);

    const messages = await listMessages(s.as, id, { limit: 10 });
    expect(await markConversationRead(s.as, id, messages![1].id)).toBe(true);
    expect(await countUnreadConversations(s.as)).toBe(0);
    // Reading never goes past the last message or backwards.
    await markConversationRead(s.as, id, 10 ** 12);
    await markConversationRead(s.as, id, 0);
    expect((await findConversation(b.as, id))?.otherLastReadId).toBe(messages![1].id);

    // Caught up, so the next message notifies again.
    await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Thanks" });
    expect(await notifications("seller_id", s.seller.id)).toHaveLength(2);

    await sendMessage(s.as, id, { body: "You're welcome" });
    expect(await notifications("user_id", b.user.id)).toEqual([
      { kind: "new_message", title: "New message from Ada Fabrics", link: `/inbox?c=${id}` },
    ]);
  });

  it("pages older messages and returns only new ones when polling", async () => {
    const s = await shop();
    const b = await buyer();
    const first = await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "one" });
    const id = first.status === "sent" ? first.conversationId : "";
    await sendMessage(s.as, id, { body: "two" });
    await sendMessage(b.as, id, { body: "three" });

    const latest = await listMessages(b.as, id, { limit: 2 });
    expect(latest?.map((m) => m.body)).toEqual(["two", "three"]);
    expect((await listMessages(b.as, id, { beforeId: latest![0].id, limit: 2 }))?.map((m) => m.body)).toEqual(["one"]);
    expect((await listMessages(b.as, id, { afterId: latest![0].id, limit: 10 }))?.map((m) => m.body)).toEqual(["three"]);
  });
});

describe("reports", () => {
  it("lets either side report once, and admins read and resolve it with an audit trail", async () => {
    const s = await shop();
    const b = await buyer();
    const sent = await sendBuyerMessageToShop(b.user.id, s.shop.id, { body: "Pay me outside Ebuy" });
    const id = sent.status === "sent" ? sent.conversationId : "";

    expect(await reportConversation(s.as, id, "Asking to pay outside the platform")).toBe("reported");
    expect(await reportConversation(s.as, id, "Again")).toBe("already_reported");
    expect((await findConversation(s.as, id))?.reported).toBe(true);
    expect((await findConversation(b.as, id))?.reported).toBe(false);

    const [report] = await listChatReports({ resolved: false, limit: 10, offset: 0 });
    expect(report).toMatchObject({ conversationId: id, reportedBy: "seller", buyerName: "Bola", shopName: "Ada Fabrics", messageCount: 1 });

    const opened = await openChatReport(report.id, admin);
    expect(opened?.messages.map((m) => m.body)).toEqual(["Pay me outside Ebuy"]);
    expect(await resolveChatReport(report.id, admin, "Warned the buyer by email.")).toBe("resolved");
    expect(await resolveChatReport(report.id, admin, "Again")).toBe("already_resolved");
    expect(await listChatReports({ resolved: false, limit: 10, offset: 0 })).toEqual([]);
    // After resolution the seller may report again.
    expect(await reportConversation(s.as, id, "It happened again")).toBe("reported");

    const audit = await query<{ action: string }>("SELECT action FROM admin_audit_events ORDER BY id");
    expect(audit.map((a) => a.action)).toEqual(["chat.report_viewed", "chat.report_resolved"]);
  });

  it("has nothing to report in an empty conversation", async () => {
    const s = await shop();
    const b = await buyer();
    await query("INSERT INTO conversations (user_id, shop_id) VALUES ($1, $2)", [b.user.id, s.shop.id]);
    const [c] = await query<{ id: string }>("SELECT id FROM conversations");
    expect(await reportConversation(b.as, c.id, "Nothing here yet")).toBe("empty");
  });
});
