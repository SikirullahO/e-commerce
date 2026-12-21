import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { advanceShopOrder, placeOrder } from "./orders";
import { confirmPayment, startPayment } from "./payments";
import { savePayoutAccount } from "./payout-accounts";
import { listSellerTransactions } from "./payouts";
import {
  addCaseMessage,
  CasePolicy,
  findCase,
  listOwedOrderRefunds,
  openDispute,
  recordOrderRefund,
  requestCancellation,
  requestReturn,
  resolveDispute,
  respondToCase,
  withdrawCase,
} from "./cases";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;
const POLICY: CasePolicy = { returnWindowDays: 7, answerDays: 3, escalationDays: 7 };
const admin = { id: "00000000-0000-4000-8000-0000000000dd", email: "disputes@example.com" };

/** A verified shop selling one ₦10,000 product (stock 10), and a buyer. */
const setup = async () => {
  n += 1;
  const seller = await createSeller({ name: "S", email: `s${n}@example.com`, passwordHash: "h", phoneNumber: "1", country: "NG" });
  await verifySeller(seller.id);
  await savePayoutAccount({
    sellerId: seller.id,
    bankCode: "058",
    bankName: "GTBank",
    accountName: "S",
    accountNumberLast4: "1234",
    provider: "paystack",
    providerAccountCode: null,
  });
  const shop = await createShop({ sellerId: seller.id, name: `Shop ${n}`, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
  const product = await createProduct({
    shopId: shop.id,
    title: "Kaftan",
    slug: `kaftan-${n}`,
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
    regularPriceMinor: 1000000,
    salePriceMinor: 1000000,
    stock: 10,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  const buyer = await createUser({ name: "Bola", email: `b${n}@example.com`, passwordHash: null });
  const address = await createUserAddress(buyer.id, {
    label: "Home",
    fullName: "Bola",
    phoneNumber: "08012345678",
    line1: "1 Road",
    city: "Ikeja",
    state: "Lagos",
    country: "NG",
    isDefault: true,
  });

  /** Two of the product (₦20,000) plus ₦1,500 shipping, 5% commission; paid online unless COD. */
  const order = async (cod = false) => {
    n += 1;
    await addToCart(buyer.id, product.id, 2);
    const { order: placed } = await placeOrder({
      userId: buyer.id,
      idempotencyKey: `k-${n}`,
      paymentMethod: cod ? "cash_on_delivery" : "online",
      address: address!,
      shippingPerShopMinor: 150000,
      commissionBps: 500,
      reservationMinutes: 30,
    });
    if (!cod) {
      await startPayment(placed.id, buyer.id, `ref-${n}`);
      await confirmPayment(`ref-${n}`, { status: "success", amountMinor: placed.totalMinor, currency: "NGN", payload: {} });
    }
    const shopOrder = placed.shopOrders[0];
    return { orderId: placed.id, shopOrderId: shopOrder.id, itemId: shopOrder.items[0].id };
  };
  const step = (shopOrderId: string, to: "packed" | "shipped" | "out_for_delivery" | "delivered") =>
    advanceShopOrder(shopOrderId, shop.id, to);
  const deliver = async (shopOrderId: string) => {
    for (const to of ["packed", "shipped", "out_for_delivery", "delivered"] as const) expect(await step(shopOrderId, to)).toBe("updated");
  };
  return { seller, shop, product, buyer, order, step, deliver };
};

const stockOf = async (productId: string) =>
  (await query<{ stock: number }>("SELECT stock FROM products WHERE id = $1", [productId]))[0].stock;
const caseId = (result: { status: string; caseId?: string }) => {
  expect(result.status).toBe("opened");
  return (result as { caseId: string }).caseId;
};
const ago = (table: string, column: string, id: string, days: number) =>
  query(`UPDATE ${table} SET ${column} = now() - make_interval(days => $2) WHERE id = $1`, [id, days]);

describe("cancellation requests", () => {
  it("lets the seller accept: the order is cancelled, stock returns and the buyer is refunded", async () => {
    const m = await setup();
    const o = await m.order();
    expect(await stockOf(m.product.id)).toBe(8);

    const id = caseId(await requestCancellation(m.buyer.id, o.shopOrderId, { reason: "changed_mind", details: "No longer needed" }));
    // The seller must answer before shipping.
    expect(await m.step(o.shopOrderId, "packed")).toBe("cancellation_pending");
    // Only one open request at a time.
    expect(await requestCancellation(m.buyer.id, o.shopOrderId, { reason: "other", details: "Again please" })).toEqual({
      status: "case_open",
    });

    expect(await respondToCase(m.shop.id, id, { action: "accept" })).toBe("done");
    expect(await stockOf(m.product.id)).toBe(10);
    const [so] = await query<{ status: string }>("SELECT status FROM shop_orders WHERE id = $1", [o.shopOrderId]);
    expect(so.status).toBe("cancelled");

    const [owed] = await listOwedOrderRefunds();
    expect(owed).toMatchObject({ caseId: id, kind: "cancellation", amountMinor: 2150000, paidBySplit: false });
    expect(await recordOrderRefund(admin, owed.id, "Paystack refund RF-9")).toBe("refunded");
    expect(await recordOrderRefund(admin, owed.id, "again")).toBe("already_refunded");
    expect(await listOwedOrderRefunds()).toEqual([]);

    const notes = await query<{ kind: string }>(
      "SELECT kind FROM notifications WHERE kind IN ('case_opened', 'case_updated') ORDER BY created_at",
    );
    expect(notes.map((x) => x.kind)).toEqual(["case_opened", "case_updated"]);
    const audit = await query<{ action: string }>("SELECT action FROM admin_audit_events");
    expect(audit).toEqual([{ action: "case.refund_recorded" }]);
  });

  it("is only for paid online orders that have not been sent", async () => {
    const m = await setup();
    const cod = await m.order(true);
    expect(await requestCancellation(m.buyer.id, cod.shopOrderId, { reason: "changed_mind", details: "No longer needed" })).toMatchObject({
      status: "not_eligible",
    });
    const sent = await m.order();
    await m.step(sent.shopOrderId, "packed");
    await m.step(sent.shopOrderId, "shipped");
    expect(await requestCancellation(m.buyer.id, sent.shopOrderId, { reason: "changed_mind", details: "No longer needed" })).toMatchObject({
      status: "not_eligible",
    });
  });
});

describe("disputes", () => {
  it("lets the buyer take a declined request to Ebuy, which can refund part and cancel the order", async () => {
    const m = await setup();
    const o = await m.order();
    const request = caseId(await requestCancellation(m.buyer.id, o.shopOrderId, { reason: "changed_mind", details: "Please cancel" }));
    expect(await respondToCase(m.shop.id, request, { action: "decline", response: "Already packed for you" })).toBe("done");

    const dispute = caseId(await openDispute(m.buyer.id, o.shopOrderId, { reason: "request_declined", details: "I asked in time" }, POLICY));
    expect((await findCase({ party: "admin" }, dispute))?.case.escalatedFrom).toBe(request);
    expect(await addCaseMessage({ party: "seller", shopId: m.shop.id }, dispute, "Here is my side")).toBe("done");
    expect(await addCaseMessage({ party: "admin" }, dispute, "Ebuy is looking into it")).toBe("done");

    expect(await resolveDispute(admin, dispute, { outcome: "refund_buyer", refundMinor: 9_999_999, note: "Too much" })).toBe("too_much");
    expect(await resolveDispute(admin, dispute, { outcome: "refund_buyer", refundMinor: 2150000, note: "Buyer asked in time" })).toBe("resolved");
    expect(await resolveDispute(admin, dispute, { outcome: "release_to_seller", note: "Changed mind" })).toBe("already_resolved");

    const [so] = await query<{ status: string }>("SELECT status FROM shop_orders WHERE id = $1", [o.shopOrderId]);
    expect(so.status).toBe("cancelled");
    expect((await listOwedOrderRefunds())[0]).toMatchObject({ kind: "dispute", amountMinor: 2150000 });
    const thread = await findCase({ party: "buyer", userId: m.buyer.id }, dispute);
    expect(thread?.messages.map((x) => x.author)).toEqual(["seller", "admin"]);
    expect(thread?.case).toMatchObject({ status: "resolved", outcome: "refund_buyer", refundMinor: 2150000 });
  });

  it("lets the buyer escalate a request the seller has not answered in time", async () => {
    const m = await setup();
    const o = await m.order();
    const request = caseId(await requestCancellation(m.buyer.id, o.shopOrderId, { reason: "changed_mind", details: "Please cancel" }));
    expect(await openDispute(m.buyer.id, o.shopOrderId, { reason: "seller_not_responding", details: "No answer yet" }, POLICY)).toMatchObject({
      status: "not_eligible",
    });
    await ago("order_cases", "created_at", request, POLICY.answerDays + 1);
    caseId(await openDispute(m.buyer.id, o.shopOrderId, { reason: "seller_not_responding", details: "No answer for days" }, POLICY));
    const [escalated] = await query<{ status: string }>("SELECT status FROM order_cases WHERE id = $1", [request]);
    expect(escalated.status).toBe("escalated");
  });

  it("keeps the order from shipping while an escalated cancellation waits for Ebuy", async () => {
    const m = await setup();
    const o = await m.order();
    const request = caseId(await requestCancellation(m.buyer.id, o.shopOrderId, { reason: "changed_mind", details: "Please cancel" }));
    await ago("order_cases", "created_at", request, POLICY.answerDays + 1);
    const dispute = caseId(await openDispute(m.buyer.id, o.shopOrderId, { reason: "seller_not_responding", details: "No answer" }, POLICY));
    expect(await m.step(o.shopOrderId, "packed")).toBe("cancellation_pending");

    // A partial refund lets the order go ahead; it is not cancelled.
    expect(await resolveDispute(admin, dispute, { outcome: "refund_buyer", refundMinor: 500000, note: "Partial goodwill refund" })).toBe(
      "resolved",
    );
    const [so] = await query<{ status: string }>("SELECT status FROM shop_orders WHERE id = $1", [o.shopOrderId]);
    expect(so.status).toBe("processing");
    expect(await m.step(o.shopOrderId, "packed")).toBe("updated");
    // A decided dispute cannot be opened again.
    await m.step(o.shopOrderId, "shipped");
    expect(await openDispute(m.buyer.id, o.shopOrderId, { reason: "not_received", details: "Still waiting" }, POLICY)).toMatchObject({
      status: "not_eligible",
    });
  });

  it("lets the buyer escalate a return the seller approved but never received", async () => {
    const m = await setup();
    const o = await m.order(true);
    await m.deliver(o.shopOrderId);
    const ret = caseId(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "damaged", details: "Broken", items: [{ orderItemId: o.itemId, quantity: 1 }] }, POLICY),
    );
    await respondToCase(m.shop.id, ret, { action: "approve" });
    expect(await openDispute(m.buyer.id, o.shopOrderId, { reason: "seller_not_responding", details: "I sent it back" }, POLICY)).toMatchObject({
      status: "not_eligible",
    });
    // updated_at is set by a trigger; skip it for this one change.
    await query(`
      BEGIN;
      SET LOCAL session_replication_role = replica;
      UPDATE order_cases SET updated_at = now() - interval '${POLICY.answerDays + 1} days' WHERE id = '${ret}';
      COMMIT;
    `);
    caseId(await openDispute(m.buyer.id, o.shopOrderId, { reason: "seller_not_responding", details: "I sent it back a week ago" }, POLICY));
  });

  it("does not refund items twice after Ebuy refunded them in a dispute", async () => {
    const m = await setup();
    const o = await m.order(true);
    await m.deliver(o.shopOrderId);
    const ret = caseId(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "damaged", details: "Broken", items: [{ orderItemId: o.itemId, quantity: 2 }] }, POLICY),
    );
    await respondToCase(m.shop.id, ret, { action: "decline", response: "Looks fine to us" });
    const dispute = caseId(await openDispute(m.buyer.id, o.shopOrderId, { reason: "request_declined", details: "It is broken" }, POLICY));
    // Cash order: the refund is decided and counted, though Ebuy does not pay it.
    expect(await resolveDispute(admin, dispute, { outcome: "refund_buyer", refundMinor: 2000000, note: "Photos show damage" })).toBe(
      "resolved",
    );
    expect(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "damaged", details: "Broken", items: [{ orderItemId: o.itemId, quantity: 1 }] }, POLICY),
    ).toMatchObject({ status: "not_eligible" });
  });

  it("is not available for an order that has not been sent and has no request", async () => {
    const m = await setup();
    const o = await m.order();
    expect(await openDispute(m.buyer.id, o.shopOrderId, { reason: "other", details: "Just because" }, POLICY)).toMatchObject({
      status: "not_eligible",
    });
  });
});

describe("returns", () => {
  it("refunds the returned items once the seller has them, and holds and reduces the payout", async () => {
    const m = await setup();
    const o = await m.order();
    await m.deliver(o.shopOrderId);

    // Too many of the item.
    expect(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "damaged", details: "Torn seam", items: [{ orderItemId: o.itemId, quantity: 3 }] }, POLICY),
    ).toEqual({ status: "invalid_items" });
    const id = caseId(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "damaged", details: "Torn seam", items: [{ orderItemId: o.itemId, quantity: 1 }] }, POLICY),
    );
    expect((await findCase({ party: "seller", shopId: m.shop.id }, id))?.case).toMatchObject({
      refundMinor: 1000000,
      items: [{ orderItemId: o.itemId, quantity: 1, title: "Kaftan", unitPriceMinor: 1000000 }],
    });

    // Delivered long ago, but the open return holds the payout.
    await query(
      `UPDATE shop_order_status_events SET created_at = now() - interval '30 days' WHERE shop_order_id = $1 AND status = 'delivered'`,
      [o.shopOrderId],
    );
    const settlement = async () => (await listSellerTransactions(m.seller.id, { holdDays: 7, limit: 10, offset: 0 }))[0];
    expect((await settlement()).settlement).toBe("on_hold");

    expect(await respondToCase(m.shop.id, id, { action: "received" })).toBe("not_allowed");
    expect(await respondToCase(m.shop.id, id, { action: "approve", response: "Send it to 1 Road" })).toBe("done");
    expect(await respondToCase(m.shop.id, id, { action: "received" })).toBe("done");
    expect((await listOwedOrderRefunds())[0]).toMatchObject({ kind: "return", amountMinor: 1000000 });

    // ₦21,500 order, ₦1,000 commission: the seller's ₦20,500 share less the ₦10,000 refund.
    expect(await settlement()).toMatchObject({ settlement: "due", sellerPayoutMinor: 1050000, refundedMinor: 1000000 });

    // Within the window again: the one item left can still be returned, but not two.
    await query(
      `UPDATE shop_order_status_events SET created_at = now() - interval '1 day' WHERE shop_order_id = $1 AND status = 'delivered'`,
      [o.shopOrderId],
    );
    expect(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "damaged", details: "Other one too", items: [{ orderItemId: o.itemId, quantity: 2 }] }, POLICY),
    ).toEqual({ status: "invalid_items" });
    caseId(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "damaged", details: "Other one too", items: [{ orderItemId: o.itemId, quantity: 1 }] }, POLICY),
    );
  });

  it("closes the return window, and lets the buyer withdraw", async () => {
    const m = await setup();
    const o = await m.order(true);
    await m.deliver(o.shopOrderId);
    const id = caseId(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "wrong_item", details: "Wrong colour", items: [{ orderItemId: o.itemId, quantity: 2 }] }, POLICY),
    );
    expect(await withdrawCase(m.buyer.id, id)).toBe("done");
    expect(await withdrawCase(m.buyer.id, id)).toBe("not_allowed");
    await query(
      `UPDATE shop_order_status_events SET created_at = now() - interval '8 days' WHERE shop_order_id = $1 AND status = 'delivered'`,
      [o.shopOrderId],
    );
    expect(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "wrong_item", details: "Wrong colour", items: [{ orderItemId: o.itemId, quantity: 1 }] }, POLICY),
    ).toMatchObject({ status: "not_eligible" });
  });

  it("does not create an Ebuy refund for pay-on-delivery returns (the seller refunds the cash)", async () => {
    const m = await setup();
    const o = await m.order(true);
    await m.deliver(o.shopOrderId);
    const id = caseId(
      await requestReturn(m.buyer.id, o.shopOrderId, { reason: "damaged", details: "Broken", items: [{ orderItemId: o.itemId, quantity: 1 }] }, POLICY),
    );
    await respondToCase(m.shop.id, id, { action: "approve" });
    await respondToCase(m.shop.id, id, { action: "received" });
    expect(await listOwedOrderRefunds()).toEqual([]);
  });
});

describe("privacy", () => {
  it("keeps cases to their buyer, their shop, and (for disputes) admins", async () => {
    const m = await setup();
    const other = await setup();
    const o = await m.order();
    const id = caseId(await requestCancellation(m.buyer.id, o.shopOrderId, { reason: "changed_mind", details: "No longer needed" }));

    expect(await findCase({ party: "buyer", userId: other.buyer.id }, id)).toBeNull();
    expect(await findCase({ party: "seller", shopId: other.shop.id }, id)).toBeNull();
    expect(await findCase({ party: "admin" }, id)).toBeNull(); // not a dispute
    expect(await respondToCase(other.shop.id, id, { action: "accept" })).toBe("not_found");
    expect(await withdrawCase(other.buyer.id, id)).toBe("not_found");
    expect(await requestCancellation(other.buyer.id, o.shopOrderId, { reason: "changed_mind", details: "Not my order" })).toEqual({
      status: "not_found",
    });
    expect(await addCaseMessage({ party: "admin" }, id, "Hello")).toBe("not_found");
  });
});
