import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { expireUnpaidOrders, placeOrder } from "./orders";
import { confirmPayment, startPayment } from "./payments";
import {
  findAdminOrder,
  getPlatformStats,
  listAllOrders,
  listRefundQueue,
  markPaymentRefunded,
} from "./admin-orders";

beforeEach(async () => {
  await resetTables();
  await query("TRUNCATE admins CASCADE");
});
afterAll(closePool);

let n = 0;

const setup = async () => {
  n += 1;
  const seller = await createSeller({
    name: "S",
    email: `s${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  const shop = await createShop({
    sellerId: seller.id,
    name: "Shop",
    bio: "b",
    category: "c",
    address: "a",
    openingHours: "o",
  });
  const product = await createProduct({
    shopId: shop.id,
    title: "Item",
    slug: `item-${n}`,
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
    regularPriceMinor: 100000,
    salePriceMinor: 100000,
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
  const order = async (paymentMethod: "online" | "cash_on_delivery" = "online") => {
    await addToCart(buyer.id, product.id, 1);
    return (
      await placeOrder({
        userId: buyer.id,
        idempotencyKey: `k-${Math.random()}`,
        paymentMethod,
        address: address!,
        shippingPerShopMinor: 0,
        commissionBps: 0,
        reservationMinutes: 30,
      })
    ).order;
  };
  const [admin] = await query<{ id: string }>(
    `INSERT INTO admins (name, email, password_hash, role_id)
     VALUES ('A', $1, 'h', (SELECT id FROM admin_roles WHERE name = 'Super admin')) RETURNING id`,
    [`admin${n}@example.com`],
  );
  return { buyer, order, adminId: admin.id };
};

describe("admin orders", () => {
  it("lists every order, optionally by status", async () => {
    const { order } = await setup();
    await order("online");
    await order("cash_on_delivery");

    expect(await listAllOrders({ limit: 10, offset: 0 })).toHaveLength(2);
    const confirmed = await listAllOrders({ status: "confirmed", limit: 10, offset: 0 });
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]).toMatchObject({ buyerName: "Bola", shopCount: 1, totalMinor: 100000 });
  });

  it("finds orders by the start of the order number, in any letter case", async () => {
    const { order } = await setup();
    const placed = await order("cash_on_delivery");
    const prefix = placed.orderNumber.slice(0, 7).toLowerCase();
    expect((await listAllOrders({ orderNumber: prefix, limit: 10, offset: 0 })).map((o) => o.id)).toContain(placed.id);
    expect(await listAllOrders({ orderNumber: placed.orderNumber, limit: 10, offset: 0 })).toHaveLength(1);
    expect(await listAllOrders({ orderNumber: "EB-999999", limit: 10, offset: 0 })).toEqual([]);
    // Only the start of the number matches, not a digit in the middle.
    const middle = placed.orderNumber.slice(4);
    expect(await listAllOrders({ orderNumber: middle, limit: 10, offset: 0 })).toEqual([]);
  });

  it("queues the amount Paystack actually received when it differs from the order", async () => {
    const { buyer, order } = await setup();
    const placed = await order("online");
    await startPayment(placed.id, buyer.id, "ref-short");
    await confirmPayment("ref-short", {
      status: "success",
      amountMinor: placed.totalMinor - 500,
      currency: "ngn",
      payload: {},
    });

    const [item] = await listRefundQueue();
    expect(item).toMatchObject({
      reference: "ref-short",
      reason: "amount_mismatch",
      amountMinor: placed.totalMinor - 500,
      currency: "NGN",
      chargedAmountMinor: placed.totalMinor,
      chargedCurrency: "NGN",
    });
  });

  it("shows one order with its buyer, shop parts and every payment attempt", async () => {
    const { buyer, order } = await setup();
    const placed = await order("online");
    await startPayment(placed.id, buyer.id, "ref-detail-1");
    await confirmPayment("ref-detail-1", { status: "failed", amountMinor: 0, currency: "NGN", payload: {} });
    await startPayment(placed.id, buyer.id, "ref-detail-2");

    const detail = await findAdminOrder(placed.id);
    expect(detail?.buyer).toMatchObject({ id: buyer.id, name: "Bola" });
    expect(detail?.order.shopOrders).toHaveLength(1);
    expect(detail?.order.shopOrders[0].statusHistory.map((e) => e.status)).toEqual(["awaiting_payment"]);
    expect(detail?.payments.map((p) => [p.reference, p.status])).toEqual([
      ["ref-detail-1", "failed"],
      ["ref-detail-2", "initialized"],
    ]);
    expect(await findAdminOrder("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("queues late payments for refund and records the refund once", async () => {
    const { buyer, order, adminId } = await setup();
    const placed = await order("online");
    await startPayment(placed.id, buyer.id, "ref-late");
    await query("UPDATE orders SET reserved_until = now() - interval '1 minute' WHERE id = $1", [
      placed.id,
    ]);
    await expireUnpaidOrders(10);
    await confirmPayment("ref-late", {
      status: "success",
      amountMinor: placed.totalMinor,
      currency: "NGN",
      payload: {},
    });

    const [item] = await listRefundQueue();
    expect(item).toMatchObject({
      reference: "ref-late",
      amountMinor: placed.totalMinor,
      orderStatus: "expired",
      reason: "order_not_payable",
      sellerSharesPaidMinor: 0,
    });

    // When sellers were paid through a split, the queue shows what to reclaim.
    await query("UPDATE payments SET split = $2::jsonb WHERE reference = $1", [
      "ref-late",
      JSON.stringify({
        paidBySplit: [{ shopOrderId: "x", subaccountCode: "ACCT_a", shareMinor: 90000 }],
        manual: [],
        platformMinor: 10000,
      }),
    ]);
    expect((await listRefundQueue())[0].sellerSharesPaidMinor).toBe(90000);

    const actor = { id: adminId, email: `admin${n}@example.com` };
    expect(await markPaymentRefunded(item.paymentId, actor, "Paystack refund RF-1")).toBe("refunded");
    expect(await markPaymentRefunded(item.paymentId, actor, "again")).toBe("already_refunded");
    // Exactly one audit entry, for the refund actually recorded.
    const audit = await query<{ action: string; target_id: string }>(
      "SELECT action, target_id FROM admin_audit_events",
    );
    expect(audit).toEqual([{ action: "payment.refund_recorded", target_id: item.paymentId }]);
    expect(await listRefundQueue()).toEqual([]);
  });

  it("will not mark a payment that is not owed as refunded", async () => {
    const { buyer, order, adminId } = await setup();
    const placed = await order("online");
    await startPayment(placed.id, buyer.id, "ref-ok");
    await confirmPayment("ref-ok", {
      status: "success",
      amountMinor: placed.totalMinor,
      currency: "NGN",
      payload: {},
    });
    const [payment] = await query<{ id: string }>("SELECT id FROM payments WHERE reference = 'ref-ok'");
    expect(await markPaymentRefunded(payment.id, { id: adminId, email: "a@example.com" }, "x")).toBe("not_found");
  });

  it("reports platform totals from paid and confirmed orders only", async () => {
    const { buyer, order } = await setup();
    await order("cash_on_delivery");
    const paid = await order("online");
    await order("online"); // left unpaid
    await startPayment(paid.id, buyer.id, "ref-paid");
    await confirmPayment("ref-paid", {
      status: "success",
      amountMinor: paid.totalMinor,
      currency: "NGN",
      payload: {},
    });

    const stats = await getPlatformStats();
    expect(stats.ordersByStatus).toEqual({ confirmed: 1, paid: 1, pending_payment: 1 });
    expect(stats.salesLast30Days).toEqual([{ currency: "NGN", totalMinor: 200000, orders: 2 }]);
    expect(stats).toMatchObject({ buyers: 1, sellers: 1, liveProducts: 1, refundsOwed: 0 });
  });
});
