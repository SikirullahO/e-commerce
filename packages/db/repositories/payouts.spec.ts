import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { advanceShopOrder, placeOrder } from "./orders";
import { confirmPayment, setPaymentSplit, startPayment } from "./payments";
import { savePayoutAccount } from "./payout-accounts";
import {
  getSellerEarningsSummary,
  listOwedSellers,
  listOwedShopOrders,
  listPayouts,
  listSellerTransactions,
  recordSellerPayout,
} from "./payouts";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;
const actor = { id: "00000000-0000-4000-8000-0000000000bb", email: "finance@example.com" };
const HOLD = 3;
const GTBANK = { bankName: "GTBank", accountNumberLast4: "1234" };

/** A verified seller with one product, and a buyer ready to check out. */
const marketplace = async (withBank = true) => {
  n += 1;
  const seller = await createSeller({
    name: `Seller ${n}`,
    email: `seller${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  if (withBank) {
    await savePayoutAccount({
      sellerId: seller.id,
      bankCode: "058",
      bankName: "GTBank",
      accountName: "Ada Obi",
      accountNumberLast4: "1234",
      provider: "paystack",
      providerAccountCode: null,
    });
  }
  const shop = await createShop({
    sellerId: seller.id,
    name: `Shop ${n}`,
    bio: "b",
    category: "Fashion",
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
    tags: [],
    colors: [],
    sizes: [],
    customSpecifications: [],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: 1000000,
    salePriceMinor: 1000000,
    stock: 50,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  const buyer = await createUser({ name: "B", email: `buyer${n}@example.com`, passwordHash: null });
  const address = await createUserAddress(buyer.id, {
    label: "Home",
    fullName: "B",
    phoneNumber: "08012345678",
    line1: "1 Road",
    city: "Ikeja",
    state: "Lagos",
    country: "NG",
    isDefault: true,
  });

  /** Places an order (₦10,000 goods + ₦1,500 shipping, 5% commission), paid online unless COD. */
  const order = async (options: { cod?: boolean; bySplit?: boolean } = {}) => {
    n += 1;
    await addToCart(buyer.id, product.id, 1);
    const { order: placed } = await placeOrder({
      userId: buyer.id,
      idempotencyKey: `k-${n}`,
      paymentMethod: options.cod ? "cash_on_delivery" : "online",
      address: address!,
      shippingPerShopMinor: 150000,
      commissionBps: 500,
      reservationMinutes: 30,
    });
    const shopOrderId = placed.shopOrders[0].id;
    if (!options.cod) {
      const reference = `ref-${n}`;
      await startPayment(placed.id, buyer.id, reference);
      await setPaymentSplit(reference, {
        paidBySplit: options.bySplit ? [{ shopOrderId, subaccountCode: "ACCT_x", shareMinor: 1100000 }] : [],
        manual: options.bySplit ? [] : [{ shopOrderId, amountMinor: 1100000 }],
        platformMinor: 50000,
      });
      await confirmPayment(reference, { status: "success", amountMinor: placed.totalMinor, currency: "NGN", payload: {} });
    }
    return { orderNumber: placed.orderNumber, shopOrderId };
  };

  const deliver = async (shopOrderId: string) => {
    for (const step of ["packed", "shipped", "out_for_delivery", "delivered"] as const) {
      expect(await advanceShopOrder(shopOrderId, shop.id, step)).toBe("updated");
    }
  };

  return { seller, shop, order, deliver };
};

/** Moves a delivery back in time, past the hold. */
const deliveredDaysAgo = (shopOrderId: string, days: number) =>
  query(
    `UPDATE shop_order_status_events SET created_at = now() - make_interval(days => $2)
     WHERE shop_order_id = $1 AND status = 'delivered'`,
    [shopOrderId, days],
  );

const settlements = async (sellerId: string) =>
  Object.fromEntries(
    (await listSellerTransactions(sellerId, { holdDays: HOLD, limit: 50, offset: 0 })).map((t) => [
      t.orderNumber,
      t.settlement,
    ]),
  );

describe("seller earnings", () => {
  it("shows how each order is paid to the seller", async () => {
    const m = await marketplace();
    const held = await m.order();
    const split = await m.order({ bySplit: true });
    const cod = await m.order({ cod: true });
    expect(await settlements(m.seller.id)).toEqual({
      [held.orderNumber]: "awaiting_delivery",
      [split.orderNumber]: "paystack_split",
      [cod.orderNumber]: "cash_on_delivery",
    });

    await m.deliver(held.shopOrderId);
    expect((await settlements(m.seller.id))[held.orderNumber]).toBe("on_hold");
    await deliveredDaysAgo(held.shopOrderId, HOLD + 1);
    expect((await settlements(m.seller.id))[held.orderNumber]).toBe("due");

    // Cash counts as collected only once the pay-on-delivery order is delivered.
    expect((await getSellerEarningsSummary(m.seller.id, HOLD))[0].cashCollectedMinor).toBe(0);
    await m.deliver(cod.shopOrderId);

    // ₦11,500 per order: ₦10,000 goods + ₦1,500 shipping; 5% commission on goods = ₦500.
    expect(await getSellerEarningsSummary(m.seller.id, HOLD)).toEqual([
      {
        currency: "NGN",
        paidOutMinor: 0,
        paidBySplitMinor: 1100000,
        dueMinor: 1100000,
        onHoldMinor: 0,
        awaitingDeliveryMinor: 0,
        cashCollectedMinor: 1150000,
        cashCommissionMinor: 50000,
      },
    ]);
  });

  it("leaves out unpaid and cancelled orders", async () => {
    const m = await marketplace();
    const buyerCancels = await m.order({ cod: true });
    await query("UPDATE orders SET status = 'cancelled' WHERE order_number = $1", [buyerCancels.orderNumber]);
    await query("UPDATE shop_orders SET status = 'cancelled' WHERE id = $1", [buyerCancels.shopOrderId]);
    expect(await listSellerTransactions(m.seller.id, { holdDays: HOLD, limit: 50, offset: 0 })).toEqual([]);
  });
});

describe("manual payouts", () => {
  it("records a transfer for due orders, once, and tells the seller", async () => {
    const m = await marketplace();
    const a = await m.order();
    const b = await m.order();
    const notYet = await m.order();
    for (const o of [a, b]) {
      await m.deliver(o.shopOrderId);
      await deliveredDaysAgo(o.shopOrderId, 5);
    }

    const [owed] = await listOwedSellers(HOLD);
    expect(owed).toMatchObject({ sellerId: m.seller.id, dueMinor: 2200000, dueOrders: 2, bankName: "GTBank" });
    expect((await listOwedShopOrders(m.seller.id, { holdDays: HOLD })).map((o) => o.orderNumber)).toEqual(
      [a.orderNumber, b.orderNumber].sort(),
    );

    // An order not delivered yet cannot be included.
    expect(
      await recordSellerPayout(actor, {
        sellerId: m.seller.id,
        shopOrderIds: [a.shopOrderId, notYet.shopOrderId],
        reference: "TRF-001",
        note: null,
        holdDays: HOLD,
        paidTo: GTBANK,
      }),
    ).toEqual({ status: "not_due", orderNumbers: [notYet.orderNumber], unknownCount: 0 });

    const recorded = await recordSellerPayout(actor, {
      sellerId: m.seller.id,
      shopOrderIds: [a.shopOrderId, b.shopOrderId, a.shopOrderId],
      reference: "TRF-001",
      note: "GTBank transfer",
      holdDays: HOLD,
      paidTo: GTBANK,
    });
    expect(recorded).toMatchObject({ status: "recorded", amountMinor: 2200000, currency: "NGN" });

    // Paying the same order again is refused.
    expect(
      await recordSellerPayout(actor, {
        sellerId: m.seller.id,
        shopOrderIds: [a.shopOrderId],
        reference: "TRF-002",
        note: null,
        holdDays: HOLD,
        paidTo: GTBANK,
      }),
    ).toEqual({ status: "not_due", orderNumbers: [a.orderNumber], unknownCount: 0 });

    expect(await listOwedSellers(HOLD)).toEqual([]);
    expect((await settlements(m.seller.id))[a.orderNumber]).toBe("paid_out");
    const [payout] = await listPayouts({ limit: 10, offset: 0 });
    expect(payout).toMatchObject({
      sellerId: m.seller.id,
      amountMinor: 2200000,
      reference: "TRF-001",
      bankName: "GTBank",
      accountNumberLast4: "1234",
      paidByEmail: "finance@example.com",
      orderNumbers: [a.orderNumber, b.orderNumber].sort(),
    });
    expect(await listPayouts({ sellerId: "00000000-0000-4000-8000-000000000000", limit: 10, offset: 0 })).toEqual([]);

    const [note] = await query<{ kind: string; body: string }>(
      "SELECT kind, body FROM notifications WHERE seller_id = $1 AND kind = 'payout_sent'",
      [m.seller.id],
    );
    expect(note.body).toBe("Ebuy sent NGN 22,000.00 to your GTBank account ending 1234. Transfer reference: TRF-001.");
    const [formats] = await query<{ jpy: string; kwd: string }>(
      "SELECT format_minor_amount(5000, 'JPY') AS jpy, format_minor_amount(1234, 'KWD') AS kwd",
    );
    expect(formats).toEqual({ jpy: "JPY 5,000", kwd: "KWD 1.234" });
    const audit = await query<{ action: string }>("SELECT action FROM admin_audit_events");
    expect(audit).toEqual([{ action: "payout.recorded" }]);
  });

  it("refuses another seller's orders, split-paid orders and sellers without a bank account", async () => {
    const m = await marketplace();
    const other = await marketplace(false);
    const mine = await m.order();
    const split = await m.order({ bySplit: true });
    const theirs = await other.order();
    for (const [market, o] of [[m, mine], [m, split], [other, theirs]] as const) {
      await market.deliver(o.shopOrderId);
      await deliveredDaysAgo(o.shopOrderId, 5);
    }
    const pay = (sellerId: string, shopOrderIds: string[]) =>
      recordSellerPayout(actor, { sellerId, shopOrderIds, reference: "TRF-9", note: null, holdDays: HOLD, paidTo: GTBANK });

    expect(await pay(m.seller.id, [theirs.shopOrderId])).toEqual({ status: "not_due", orderNumbers: [theirs.orderNumber], unknownCount: 0 });
    expect(await pay(m.seller.id, [split.shopOrderId])).toEqual({ status: "not_due", orderNumbers: [split.orderNumber], unknownCount: 0 });
    expect(await pay(other.seller.id, [theirs.shopOrderId])).toEqual({ status: "no_bank_account" });
    expect(await pay(m.seller.id, ["00000000-0000-4000-8000-000000000000"])).toEqual({
      status: "not_due",
      orderNumbers: [],
      unknownCount: 1,
    });
    // The seller changed bank after the admin saw (and paid) the old one.
    await savePayoutAccount({
      sellerId: m.seller.id,
      bankCode: "044",
      bankName: "Access Bank",
      accountName: "Ada Obi",
      accountNumberLast4: "9876",
      provider: "paystack",
      providerAccountCode: null,
    });
    expect(await pay(m.seller.id, [mine.shopOrderId])).toEqual({ status: "account_changed" });
    expect(await query("SELECT 1 FROM seller_payouts")).toEqual([]);
  });

  it("keeps payout records unchangeable and consistent", async () => {
    const m = await marketplace();
    const o = await m.order();
    await m.deliver(o.shopOrderId);
    await deliveredDaysAgo(o.shopOrderId, 5);
    await recordSellerPayout(actor, { sellerId: m.seller.id, shopOrderIds: [o.shopOrderId], reference: "TRF-1", note: null, holdDays: HOLD, paidTo: GTBANK });

    await expect(query("UPDATE seller_payouts SET amount_minor = 1")).rejects.toThrow(/cannot be changed/);
    await expect(query("DELETE FROM seller_payout_items")).rejects.toThrow(/cannot be changed/);
    await expect(query("TRUNCATE seller_payouts CASCADE")).rejects.toThrow(/cannot be changed/);
    // A payout whose amount does not match its orders is refused at commit.
    await expect(
      query(
        `INSERT INTO seller_payouts (seller_id, currency, amount_minor, reference, bank_name, account_name,
           account_number_last4, paid_by, paid_by_email)
         VALUES ($1, 'NGN', 999, 'X', 'B', 'A', '1234', $2, 'x@example.com')`,
        [m.seller.id, actor.id],
      ),
    ).rejects.toThrow(/add up to 0/);
  });
});
