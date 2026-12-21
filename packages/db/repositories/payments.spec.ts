import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { expireUnpaidOrders, findUserOrder, placeOrder } from "./orders";
import {
  confirmPayment,
  findOrderSplitParts,
  findPaymentByReference,
  setPaymentSplit,
  startPayment,
} from "./payments";
import { savePayoutAccount } from "./payout-accounts";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const unpaidOrder = async (paymentMethod: "online" | "cash_on_delivery" = "online") => {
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
    name: `Shop ${n}`,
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
    regularPriceMinor: 450010,
    salePriceMinor: 450010,
    stock: 5,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  const user = await createUser({ name: "B", email: `b${n}@example.com`, passwordHash: null });
  const address = await createUserAddress(user.id, {
    label: "Home",
    fullName: "B",
    phoneNumber: "08012345678",
    line1: "1 Road",
    city: "Ikeja",
    state: "Lagos",
    country: "NG",
    isDefault: true,
  });
  await addToCart(user.id, product.id, 2);
  const { order } = await placeOrder({
    userId: user.id,
    idempotencyKey: `k-${n}`,
    paymentMethod,
    address: address!,
    shippingPerShopMinor: 150000,
    commissionBps: 1000,
    reservationMinutes: 30,
  });
  return { user, order };
};

const success = (amountMinor: number, currency = "NGN") => ({
  status: "success" as const,
  amountMinor,
  currency,
  payload: { gateway_response: "Approved" },
});

describe("startPayment", () => {
  it("charges the order total, not a client amount", async () => {
    const { user, order } = await unpaidOrder();
    const result = await startPayment(order.id, user.id, "ref-1");

    expect(result.status).toBe("started");
    if (result.status !== "started") return;
    expect(result.payment).toMatchObject({
      amountMinor: order.totalMinor,
      currency: "NGN",
      status: "initialized",
    });
    expect(result.buyerEmail).toBe(user.email);
  });

  it("refuses other buyers, cash on delivery and orders past their reservation", async () => {
    const { order } = await unpaidOrder();
    const other = await createUser({ name: "O", email: "o@example.com", passwordHash: null });
    expect(await startPayment(order.id, other.id, "ref-x")).toEqual({ status: "not_found" });

    const cod = await unpaidOrder("cash_on_delivery");
    expect((await startPayment(cod.order.id, cod.user.id, "ref-c")).status).toBe("not_payable");

    const late = await unpaidOrder();
    await query("UPDATE orders SET reserved_until = now() - interval '1 second' WHERE id = $1", [
      late.order.id,
    ]);
    expect((await startPayment(late.order.id, late.user.id, "ref-l")).status).toBe("not_payable");
  });
});

describe("confirmPayment", () => {
  it("marks the order paid when the verified amount matches", async () => {
    const { user, order } = await unpaidOrder();
    await startPayment(order.id, user.id, "ref-1");

    expect(await confirmPayment("ref-1", success(order.totalMinor))).toBe("paid");

    const paid = await findUserOrder(order.id, user.id);
    expect(paid?.status).toBe("paid");
    expect(paid?.paidAt).toBeInstanceOf(Date);
    expect(paid?.reservedUntil).toBeNull();
    expect(paid?.shopOrders[0].status).toBe("processing");
  });

  it("applies the result once when the webhook and verify call race", async () => {
    const { user, order } = await unpaidOrder();
    await startPayment(order.id, user.id, "ref-1");

    const results = await Promise.all([
      confirmPayment("ref-1", success(order.totalMinor)),
      confirmPayment("ref-1", success(order.totalMinor)),
    ]);
    expect(results.sort()).toEqual(["already_processed", "paid"]);
  });

  it("rejects a payment whose amount or currency differs from the order", async () => {
    const { user, order } = await unpaidOrder();
    await startPayment(order.id, user.id, "ref-low");
    await startPayment(order.id, user.id, "ref-usd");

    expect(await confirmPayment("ref-low", success(order.totalMinor - 1))).toBe("amount_mismatch");
    expect(await confirmPayment("ref-usd", success(order.totalMinor, "USD"))).toBe(
      "amount_mismatch",
    );
    expect((await findUserOrder(order.id, user.id))?.status).toBe("pending_payment");
    expect(await findPaymentByReference("ref-low")).toMatchObject({
      status: "failed",
      failureReason: "amount_mismatch",
      requiresRefund: true,
    });
    // What actually arrived is kept, because that is what must be refunded.
    const received = await query<{ reference: string; amount: number; currency: string }>(
      `SELECT reference, received_amount_minor::float8 AS amount, received_currency AS currency
       FROM payments WHERE reference IN ('ref-low', 'ref-usd') ORDER BY reference`,
    );
    expect(received).toEqual([
      { reference: "ref-low", amount: order.totalMinor - 1, currency: "NGN" },
      { reference: "ref-usd", amount: order.totalMinor, currency: "USD" },
    ]);
  });

  it("records failed and abandoned attempts without touching the order", async () => {
    const { user, order } = await unpaidOrder();
    await startPayment(order.id, user.id, "ref-1");
    expect(
      await confirmPayment("ref-1", { status: "abandoned", amountMinor: 0, currency: "NGN", payload: {} }),
    ).toBe("not_successful");
    expect((await findPaymentByReference("ref-1"))?.status).toBe("abandoned");
    expect((await findUserOrder(order.id, user.id))?.status).toBe("pending_payment");
  });

  it("leaves a payment that is still in progress untouched", async () => {
    const { user, order } = await unpaidOrder();
    await startPayment(order.id, user.id, "ref-1");
    // Providers map their own in-progress statuses to "pending" (see packages/payments).
    for (const status of ["pending"] as const) {
      expect(
        await confirmPayment("ref-1", { status, amountMinor: 0, currency: "NGN", payload: {} }),
      ).toBe("pending");
    }
    expect((await findPaymentByReference("ref-1"))?.status).toBe("initialized");

    // The payment can still succeed afterwards.
    expect(
      await confirmPayment("ref-1", {
        status: "success",
        amountMinor: order.totalMinor,
        currency: "NGN",
        payload: {},
      }),
    ).toBe("paid");
  });

  it("flags a refund when money arrives after the order expired", async () => {
    const { user, order } = await unpaidOrder();
    await startPayment(order.id, user.id, "ref-1");
    await query("UPDATE orders SET reserved_until = now() - interval '1 minute' WHERE id = $1", [
      order.id,
    ]);
    await expireUnpaidOrders(10);

    expect(await confirmPayment("ref-1", success(order.totalMinor))).toBe("refund_required");
    expect((await findUserOrder(order.id, user.id))?.status).toBe("expired");
    expect(await findPaymentByReference("ref-1")).toMatchObject({
      requiresRefund: true,
      failureReason: "order_not_payable",
    });
  });

  it("flags a refund for a second successful payment of the same order", async () => {
    const { user, order } = await unpaidOrder();
    await startPayment(order.id, user.id, "ref-1");
    await startPayment(order.id, user.id, "ref-2");

    expect(await confirmPayment("ref-1", success(order.totalMinor))).toBe("paid");
    expect(await confirmPayment("ref-2", success(order.totalMinor))).toBe("refund_required");
    expect(await findPaymentByReference("ref-2")).toMatchObject({
      status: "failed",
      failureReason: "duplicate_payment",
      requiresRefund: true,
    });
  });

  it("ignores unknown references", async () => {
    expect(await confirmPayment("nope", success(100))).toBe("unknown_reference");
  });
});

describe("payment splits", () => {
  it("finds each shop's payout and connected subaccount, and records the split", async () => {
    const { user, order } = await unpaidOrder();
    const [part] = await findOrderSplitParts(order.id, "paystack");
    expect(part).toEqual({
      shopOrderId: order.shopOrders[0].id,
      sellerPayoutMinor: order.shopOrders[0].sellerPayoutMinor,
      providerAccountCode: null,
    });

    const [{ sellerId }] = await query<{ sellerId: string }>(
      `SELECT s.seller_id AS "sellerId" FROM shops s JOIN shop_orders so ON so.shop_id = s.id
       WHERE so.order_id = $1`,
      [order.id],
    );
    await savePayoutAccount({
      sellerId,
      bankCode: "057",
      bankName: "Zenith Bank",
      accountName: "S",
      accountNumberLast4: "1234",
      provider: "paystack",
      providerAccountCode: "ACCT_test",
    });
    expect((await findOrderSplitParts(order.id, "paystack"))[0].providerAccountCode).toBe("ACCT_test");

    await startPayment(order.id, user.id, "ref-split");
    await setPaymentSplit("ref-split", { platformMinor: 1 });
    const [row] = await query<{ split: unknown }>("SELECT split FROM payments WHERE reference = $1", [
      "ref-split",
    ]);
    expect(row.split).toEqual({ platformMinor: 1 });
  });
});
