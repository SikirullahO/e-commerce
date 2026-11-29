import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { advanceShopOrder, cancelUserOrder, expireUnpaidOrders, placeOrder } from "./orders";
import { confirmPayment, startPayment } from "./payments";
import { saveProductReview } from "./reviews";
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  purgeOldNotifications,
  Recipient,
} from "./notifications";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const setup = async (stock = 50) => {
  n += 1;
  const seller = await createSeller({
    name: "S",
    email: `note-seller${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  const shop = await createShop({
    sellerId: seller.id,
    name: `Note Shop ${n}`,
    bio: "b",
    category: "c",
    address: "a",
    openingHours: "o",
  });
  const product = await createProduct({
    shopId: shop.id,
    title: "Lamp",
    slug: `note-lamp-${n}`,
    category: "Fashion",
    subCategory: "Men",
    shortDescription: "d",
    detailedDescription: "",
    tags: ["t"],
    colors: [],
    sizes: [],
    customSpecifications: [],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: 100_000,
    salePriceMinor: 100_000,
    stock,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  const user = await createUser({ name: "Bola", email: `note-buyer${n}@example.com`, passwordHash: null });
  const address = await createUserAddress(user.id, {
    label: "Home",
    fullName: "Bola",
    phoneNumber: "08012345678",
    line1: "1 Road",
    city: "Ikeja",
    state: "Lagos",
    country: "NG",
    isDefault: true,
  });
  let key = 0;
  const order = async (paymentMethod: "online" | "cash_on_delivery", quantity = 1) => {
    await addToCart(user.id, product.id, quantity);
    key += 1;
    return (
      await placeOrder({
        userId: user.id,
        idempotencyKey: `note-key-${n}-${key}`,
        paymentMethod,
        address: address!,
        shippingPerShopMinor: 0,
        commissionBps: 500,
        reservationMinutes: 30,
      })
    ).order;
  };
  const buyer: Recipient = { type: "user", id: user.id };
  const sellerRecipient: Recipient = { type: "seller", id: seller.id };
  return { seller, shop, product, user, address: address!, order, buyer, sellerRecipient };
};

const kinds = async (recipient: Recipient) =>
  (await listNotifications(recipient, { limit: 50, offset: 0 })).map((x) => x.kind).reverse();

describe("order notifications", () => {
  it("tells the seller about a pay-on-delivery order and the buyer about each step", async () => {
    const { shop, order, buyer, sellerRecipient } = await setup();
    const placed = await order("cash_on_delivery");
    expect(await kinds(sellerRecipient)).toEqual(["new_order"]);
    for (const step of ["packed", "shipped", "out_for_delivery", "delivered"] as const) {
      await advanceShopOrder(placed.shopOrders[0].id, shop.id, step);
    }
    expect(await kinds(buyer)).toEqual([
      "order_confirmed",
      "order_packed",
      "order_shipped",
      "order_out_for_delivery",
      "order_delivered",
    ]);
    const [delivered] = await listNotifications(buyer, { limit: 1, offset: 0 });
    expect(delivered).toMatchObject({
      title: `Order ${placed.orderNumber} was delivered`,
      link: `/orders/${placed.id}`,
      readAt: null,
    });
  });

  it("waits for payment before telling the seller about an online order", async () => {
    const { user, order, buyer, sellerRecipient } = await setup();
    const placed = await order("online");
    expect(await kinds(sellerRecipient)).toEqual([]);
    expect(await kinds(buyer)).toEqual([]);

    await startPayment(placed.id, user.id, "ref-note");
    await confirmPayment("ref-note", {
      status: "success",
      amountMinor: placed.totalMinor,
      currency: "NGN",
      payload: {},
    });
    expect(await kinds(sellerRecipient)).toEqual(["new_order"]);
    expect(await kinds(buyer)).toEqual(["payment_received"]);
  });

  it("tells only the buyer when an unpaid order expires or a payment fails", async () => {
    const { user, order, buyer, sellerRecipient } = await setup();
    const failing = await order("online");
    await startPayment(failing.id, user.id, "ref-fail");
    await confirmPayment("ref-fail", { status: "failed", amountMinor: 0, currency: "NGN", payload: {} });
    expect(await kinds(buyer)).toEqual(["payment_failed"]);

    await query("UPDATE orders SET reserved_until = now() - interval '1 minute' WHERE id = $1", [failing.id]);
    await expireUnpaidOrders(10);
    expect(await kinds(buyer)).toEqual(["payment_failed", "order_expired"]);
    expect(await kinds(sellerRecipient)).toEqual([]);
  });

  it("tells the seller when the buyer cancels", async () => {
    const { user, order, buyer, sellerRecipient } = await setup();
    const placed = await order("cash_on_delivery");
    await cancelUserOrder(placed.id, user.id);
    expect(await kinds(buyer)).toEqual(["order_confirmed", "order_cancelled"]);
    expect(await kinds(sellerRecipient)).toEqual(["new_order", "order_cancelled_by_buyer"]);
  });
});

describe("seller notifications", () => {
  it("notifies a new review once, not when it is edited", async () => {
    const { shop, product, user, order, sellerRecipient } = await setup();
    const placed = await order("cash_on_delivery");
    for (const step of ["packed", "shipped", "out_for_delivery", "delivered"] as const) {
      await advanceShopOrder(placed.shopOrders[0].id, shop.id, step);
    }
    await saveProductReview(user.id, product.id, { rating: 4, review: null });
    await saveProductReview(user.id, product.id, { rating: 2, review: "Changed my mind" });
    expect((await kinds(sellerRecipient)).filter((k) => k === "new_review")).toHaveLength(1);
  });

  it("warns once when stock falls to the threshold, and again when it runs out", async () => {
    // Default threshold is 10.
    const { order, sellerRecipient } = await setup(11);
    await order("cash_on_delivery", 1); // 10: crosses the threshold
    await order("cash_on_delivery", 1); // 9: already low, no repeat
    const lowAt10 = (await kinds(sellerRecipient)).filter((k) => k === "low_stock");
    expect(lowAt10).toHaveLength(1);
    await order("cash_on_delivery", 9); // 0: out of stock is its own warning
    const low = (await listNotifications(sellerRecipient, { limit: 50, offset: 0 })).filter(
      (x) => x.kind === "low_stock",
    );
    expect(low.map((x) => x.title)).toEqual(["Lamp is out of stock", "Lamp is running low"]);
  });
});

describe("reading notifications", () => {
  it("keeps each recipient's notifications private", async () => {
    const mine = await setup();
    const other = await setup();
    await mine.order("cash_on_delivery");
    const [note] = await listNotifications(mine.buyer, { limit: 1, offset: 0 });

    expect(await listNotifications(other.buyer, { limit: 10, offset: 0 })).toEqual([]);
    expect(await markNotificationRead(other.buyer, note.id)).toBe(false);
    // A seller cannot read a buyer's notification by id either.
    expect(await markNotificationRead(mine.sellerRecipient, note.id)).toBe(false);
    expect(await countUnreadNotifications(mine.buyer)).toBe(1);

    expect(await markNotificationRead(mine.buyer, note.id)).toBe(true);
    expect(await countUnreadNotifications(mine.buyer)).toBe(0);
  });

  it("marks all read, lists unread only on request, and purges old ones", async () => {
    const { shop, order, buyer } = await setup();
    const placed = await order("cash_on_delivery");
    await advanceShopOrder(placed.shopOrders[0].id, shop.id, "packed");
    expect(await listNotifications(buyer, { limit: 10, offset: 0, unreadOnly: true })).toHaveLength(2);
    expect(await markAllNotificationsRead(buyer)).toBe(2);
    expect(await listNotifications(buyer, { limit: 10, offset: 0, unreadOnly: true })).toEqual([]);

    await query("UPDATE notifications SET created_at = now() - interval '91 days'");
    expect(await purgeOldNotifications(100)).toBeGreaterThan(0);
    expect(await listNotifications(buyer, { limit: 10, offset: 0 })).toEqual([]);
  });

  it("only stores links inside the app", async () => {
    const { user } = await setup();
    await expect(
      query(
        `INSERT INTO notifications (user_id, kind, title, body, link)
         VALUES ($1, 'order_packed', 't', 'b', 'https://evil.example')`,
        [user.id],
      ),
    ).rejects.toThrow();
    await expect(
      query(
        `INSERT INTO notifications (user_id, kind, title, body, link)
         VALUES ($1, 'order_packed', 't', 'b', '//evil.example')`,
        [user.id],
      ),
    ).rejects.toThrow();
  });
});

describe("notification safety", () => {
  it("tells the buyer once about a multi-shop order, and each seller once", async () => {
    const shops = [await setup(), await setup(), await setup()];
    const [first] = shops;
    // The first buyer orders one item from each shop.
    for (const other of shops) await addToCart(first.user.id, other.product.id, 1);
    const { order } = await placeOrder({
      userId: first.user.id,
      idempotencyKey: `multi-${n}`,
      paymentMethod: "online",
      address: first.address,
      shippingPerShopMinor: 0,
      commissionBps: 500,
      reservationMinutes: 30,
    });
    expect(order.shopOrders).toHaveLength(3);
    await startPayment(order.id, first.user.id, `ref-multi-${n}`);
    await confirmPayment(`ref-multi-${n}`, {
      status: "success",
      amountMinor: order.totalMinor,
      currency: "NGN",
      payload: {},
    });
    expect(await kinds(first.buyer)).toEqual(["payment_received"]);
    for (const shop of shops) expect(await kinds(shop.sellerRecipient)).toEqual(["new_order"]);
  });

  it("never blocks a purchase because of a long product title, and keeps creation order", async () => {
    const { product, order, sellerRecipient } = await setup(1);
    await query("UPDATE products SET title = $2 WHERE id = $1", [product.id, "L".repeat(300)]);
    await order("cash_on_delivery", 1); // stock 1 -> 0
    const notes = await listNotifications(sellerRecipient, { limit: 10, offset: 0 });
    // Newest first: the stock warning was written after the new-order message.
    expect(notes.map((x) => x.kind)).toEqual(["low_stock", "new_order"]);
    expect(notes[0].title.length).toBeLessThanOrEqual(200);
    expect(notes[0].title).toBe(`${"L".repeat(79)}… is out of stock`);
  });
});
