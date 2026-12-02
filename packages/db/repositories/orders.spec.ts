import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart, getCart } from "./cart";
import { createUserAddress } from "./addresses";
import { CheckoutError } from "./order-plan";
import { createDiscountCode } from "./discount-codes";
import { saveDeliveryRates } from "./delivery-rates";
import {
  cancelUserOrder,
  expireUnpaidOrders,
  findUserOrder,
  listUserOrders,
  placeOrder,
  PlaceOrderInput,
  previewOrder,
} from "./orders";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const newShop = async () => {
  n += 1;
  const seller = await createSeller({
    name: "S",
    email: `s${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  return createShop({
    sellerId: seller.id,
    name: `Shop ${n}`,
    bio: "b",
    category: "c",
    address: "a",
    openingHours: "o",
  });
};

const newProduct = async (
  shopId: string,
  overrides: { stock?: number; priceMinor?: number; cashOnDelivery?: boolean } = {},
) => {
  n += 1;
  return createProduct({
    shopId,
    title: `Item ${n}`,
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
    regularPriceMinor: overrides.priceMinor ?? 100000,
    salePriceMinor: overrides.priceMinor ?? 100000,
    stock: overrides.stock ?? 5,
    cashOnDelivery: overrides.cashOnDelivery ?? true,
    status: "Active",
    images: [{ fileId: `f-${n}`, url: `https://x/${n}.jpg` }],
    discountCodeIds: [],
  });
};

const newBuyer = async () => {
  n += 1;
  const user = await createUser({ name: "B", email: `b${n}@example.com`, passwordHash: null });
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
  return { user, address: address! };
};

const checkout = (
  buyer: Awaited<ReturnType<typeof newBuyer>>,
  overrides: Partial<PlaceOrderInput> = {},
) =>
  placeOrder({
    userId: buyer.user.id,
    idempotencyKey: `key-${Math.random()}`,
    paymentMethod: "online",
    address: buyer.address,
    shippingPerShopMinor: 150000,
    commissionBps: 1000,
    reservationMinutes: 30,
    ...overrides,
  });

const stockOf = async (productId: string) =>
  (await query<{ stock: number }>("SELECT stock FROM products WHERE id = $1", [productId]))[0]
    .stock;

describe("delivery prices", () => {
  it("charge each shop's own price for the buyer's state, and the flat fee otherwise", async () => {
    const [ibadan, kano, plain] = [await newShop(), await newShop(), await newShop()];
    await saveDeliveryRates(ibadan.id, { originState: "Oyo", sameStateMinor: 100000, sameRegionMinor: 200000, elsewhereMinor: 400000 });
    await saveDeliveryRates(kano.id, { originState: "Kano", sameStateMinor: 50000, sameRegionMinor: null, elsewhereMinor: 350000 });
    const buyer = await newBuyer(); // in Lagos: same region as Oyo, far from Kano
    for (const shop of [ibadan, kano, plain]) await addToCart(buyer.user.id, (await newProduct(shop.id)).id, 1);

    const settings = { paymentMethod: "online" as const, shippingPerShopMinor: 150000, commissionBps: 1000 };
    const before = await previewOrder(buyer.user.id, { ...settings, destination: null });
    expect(before).toMatchObject({ deliveryKnown: false, shippingMinor: 0 });
    const preview = await previewOrder(buyer.user.id, { ...settings, destination: buyer.address });
    expect(preview.shippingMinor).toBe(200000 + 350000 + 150000);

    // A total other than the one shown (say the seller changed a price meanwhile) is refused.
    await expect(checkout(buyer, { expectedTotal: preview.totalMinor / 100 - 1 })).rejects.toMatchObject({ problems: [{ code: "total_changed" }] });
    const { order } = await checkout(buyer, { expectedTotal: preview.totalMinor / 100 });
    expect(order.shippingMinor).toBe(preview.shippingMinor);
    expect(order.totalMinor).toBe(preview.totalMinor);
    const zones = await query<{ shop_id: string; shipping_minor: string; delivery_zone: string | null }>(
      "SELECT shop_id, shipping_minor, delivery_zone FROM shop_orders WHERE order_id = $1",
      [order.id],
    );
    const byShop = Object.fromEntries(zones.map((z) => [z.shop_id, [Number(z.shipping_minor), z.delivery_zone]]));
    expect(byShop).toEqual({ [ibadan.id]: [200000, "same_region"], [kano.id]: [350000, "elsewhere"], [plain.id]: [150000, null] });
  });

  it("refuse an order a shop does not deliver to, and place nothing", async () => {
    const shop = await newShop();
    await saveDeliveryRates(shop.id, { originState: "Kano", sameStateMinor: 50000, sameRegionMinor: null, elsewhereMinor: null });
    const product = await newProduct(shop.id);
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, product.id, 1);
    await expect(checkout(buyer)).rejects.toMatchObject({
      problems: [{ code: "not_delivered", productId: product.id, reason: "zone_not_served" }],
    });
    expect(await stockOf(product.id)).toBe(5);
    expect(await query("SELECT id FROM orders WHERE user_id = $1", [buyer.user.id])).toEqual([]);
  });
});

describe("placeOrder", () => {
  it("splits the order by shop, reserves stock and empties the cart", async () => {
    const shopA = await newShop();
    const shopB = await newShop();
    const a = await newProduct(shopA.id, { priceMinor: 199999 });
    const b = await newProduct(shopB.id, { priceMinor: 50000 });
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, a.id, 2);
    await addToCart(buyer.user.id, b.id, 1);

    const { order, replayed } = await checkout(buyer);

    expect(replayed).toBe(false);
    expect(order).toMatchObject({
      status: "pending_payment",
      currency: "NGN",
      subtotalMinor: 2 * 199999 + 50000,
      shippingMinor: 300000,
      totalMinor: 2 * 199999 + 50000 + 300000,
    });
    expect(order.orderNumber).toMatch(/^EB-\d{6}$/);
    expect(order.reservedUntil).toBeInstanceOf(Date);
    expect(order.shippingAddress).toMatchObject({ fullName: "Bola", city: "Ikeja" });
    expect(order.shopOrders).toHaveLength(2);
    expect(order.shopOrders.every((s) => s.status === "awaiting_payment")).toBe(true);
    const items = order.shopOrders.flatMap((s) => s.items);
    expect(items.map((i) => i.lineTotalMinor).sort((x, y) => x - y)).toEqual([50000, 399998]);

    expect(await stockOf(a.id)).toBe(3);
    expect(await stockOf(b.id)).toBe(4);
    expect(await getCart(buyer.user.id)).toEqual([]);
  });

  it("returns the same order when the request is repeated", async () => {
    const shop = await newShop();
    const product = await newProduct(shop.id);
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, product.id, 1);

    const first = await checkout(buyer, { idempotencyKey: "same" });
    const [second, third] = await Promise.all([
      checkout(buyer, { idempotencyKey: "same" }),
      checkout(buyer, { idempotencyKey: "same" }),
    ]);

    expect(second.replayed && third.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(await listUserOrders(buyer.user.id, { limit: 10, offset: 0 })).toHaveLength(1);
    expect(await stockOf(product.id)).toBe(4);
  });

  it("sells the last unit to only one of two buyers checking out at once", async () => {
    const shop = await newShop();
    const product = await newProduct(shop.id, { stock: 1 });
    const one = await newBuyer();
    const two = await newBuyer();
    await addToCart(one.user.id, product.id, 1);
    await addToCart(two.user.id, product.id, 1);

    const results = await Promise.allSettled([checkout(one), checkout(two)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(CheckoutError);
    expect(await stockOf(product.id)).toBe(0);
  });

  it("rejects the whole checkout and keeps the cart when stock is short", async () => {
    const shop = await newShop();
    const plenty = await newProduct(shop.id, { stock: 10 });
    const scarce = await newProduct(shop.id, { stock: 1 });
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, plenty.id, 2);
    await addToCart(buyer.user.id, scarce.id, 2);

    await expect(checkout(buyer)).rejects.toMatchObject({
      problems: [{ code: "insufficient_stock", productId: scarce.id, available: 1 }],
    });
    expect(await stockOf(plenty.id)).toBe(10);
    expect(await getCart(buyer.user.id)).toHaveLength(2);
  });

  it("confirms cash on delivery orders without a reservation", async () => {
    const shop = await newShop();
    const product = await newProduct(shop.id);
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, product.id, 1);

    const { order } = await checkout(buyer, { paymentMethod: "cash_on_delivery" });
    expect(order.status).toBe("confirmed");
    expect(order.reservedUntil).toBeNull();
    expect(order.shopOrders[0].status).toBe("processing");
  });

  it("keeps the price paid even if the product price changes later", async () => {
    const shop = await newShop();
    const product = await newProduct(shop.id, { priceMinor: 100000 });
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, product.id, 1);
    const { order } = await checkout(buyer);

    await query("UPDATE products SET sale_price_minor = 1, regular_price_minor = 1 WHERE id = $1", [
      product.id,
    ]);
    const reloaded = await findUserOrder(order.id, buyer.user.id);
    expect(reloaded?.shopOrders[0].items[0].unitPriceMinor).toBe(100000);
  });
});

describe("expiry and cancellation", () => {
  it("expires unpaid orders after the reservation and returns stock", async () => {
    const shop = await newShop();
    const product = await newProduct(shop.id, { stock: 3 });
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, product.id, 2);
    const { order } = await checkout(buyer);
    expect(await stockOf(product.id)).toBe(1);

    expect(await expireUnpaidOrders(10)).toEqual([]);
    await query("UPDATE orders SET reserved_until = now() - interval '1 minute' WHERE id = $1", [
      order.id,
    ]);
    expect(await expireUnpaidOrders(10)).toEqual([order.id]);

    expect(await stockOf(product.id)).toBe(3);
    const expired = await findUserOrder(order.id, buyer.user.id);
    expect(expired?.status).toBe("expired");
    expect(expired?.shopOrders[0].status).toBe("cancelled");
    // Running again does not return stock twice.
    expect(await expireUnpaidOrders(10)).toEqual([]);
    expect(await stockOf(product.id)).toBe(3);
  });

  it("lets only the buyer cancel, once, and returns stock", async () => {
    const shop = await newShop();
    const product = await newProduct(shop.id, { stock: 3 });
    const buyer = await newBuyer();
    const other = await newBuyer();
    await addToCart(buyer.user.id, product.id, 1);
    const { order } = await checkout(buyer);

    expect(await findUserOrder(order.id, other.user.id)).toBeNull();
    expect(await cancelUserOrder(order.id, other.user.id)).toBe("not_found");
    expect(await cancelUserOrder(order.id, buyer.user.id)).toBe("cancelled");
    expect(await cancelUserOrder(order.id, buyer.user.id)).toBe("not_cancellable");
    expect(await stockOf(product.id)).toBe(3);
  });
});

describe("discount codes at checkout", () => {
  it("applies a valid code, records it and previews the same totals", async () => {
    const shop = await newShop();
    const product = await newProduct(shop.id, { priceMinor: 100000 });
    const sellerId = (await query<{ id: string }>("SELECT seller_id AS id FROM shops WHERE id = $1", [shop.id]))[0].id;
    const code = await createDiscountCode({
      sellerId,
      publicName: "Launch",
      code: "LAUNCH10",
      discountType: "percentage",
      percentOff: 10,
    });
    await query("INSERT INTO product_discount_codes VALUES ($1, $2)", [product.id, code.id]);
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, product.id, 2);

    const preview = await previewOrder(buyer.user.id, {
      destination: buyer.address,
      paymentMethod: "online",
      shippingPerShopMinor: 150000,
      commissionBps: 1000,
      couponCode: "launch10",
    });
    expect(preview.discountMinor).toBe(20000);

    const { order } = await checkout(buyer, { couponCode: "launch10" });
    expect(order).toMatchObject({
      discountMinor: 20000,
      totalMinor: preview.totalMinor,
    });
    const [row] = await query<{ code: string | null }>(
      "SELECT discount_code AS code FROM orders WHERE id = $1",
      [order.id],
    );
    expect(row.code).toBe("LAUNCH10");
  });

  it("rejects unknown and expired codes", async () => {
    const shop = await newShop();
    const product = await newProduct(shop.id);
    const buyer = await newBuyer();
    await addToCart(buyer.user.id, product.id, 1);

    await expect(checkout(buyer, { couponCode: "NOPE" })).rejects.toMatchObject({
      problems: [{ code: "invalid_coupon" }],
    });

    const sellerId = (
      await query<{ id: string }>("SELECT seller_id AS id FROM shops WHERE id = $1", [shop.id])
    )[0].id;
    await query(
      `INSERT INTO discount_codes (seller_id, public_name, code, discount_type, percent_off,
         starts_at, ends_at)
       VALUES ($1, 'Old', 'EXPIRED', 'percentage', 10, now() - interval '2 days', now() - interval '1 day')`,
      [sellerId],
    );
    await expect(checkout(buyer, { couponCode: "EXPIRED" })).rejects.toMatchObject({
      problems: [{ code: "invalid_coupon" }],
    });
    // The cart is untouched after a rejected checkout.
    expect(await getCart(buyer.user.id)).toHaveLength(1);
  });
});
