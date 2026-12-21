import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { advanceShopOrder, cancelUserOrder, placeOrder } from "./orders";
import { getSellerStats } from "./seller-stats";

beforeEach(resetTables);
afterAll(closePool);

const setup = async () => {
  const seller = await createSeller({
    name: "S",
    email: "stats-seller@example.com",
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  const shop = await createShop({
    sellerId: seller.id,
    name: "Stats Shop",
    bio: "b",
    category: "c",
    address: "a",
    openingHours: "o",
  });
  const product = await createProduct({
    shopId: shop.id,
    title: "Item",
    slug: "stats-item",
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
    regularPriceMinor: 1_000_000,
    salePriceMinor: 1_000_000,
    stock: 50,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  const buyer = await createUser({ name: "B", email: "stats-buyer@example.com", passwordHash: null });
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

  let key = 0;
  const order = async (paymentMethod: "online" | "cash_on_delivery") => {
    await addToCart(buyer.id, product.id, 1);
    key += 1;
    return (
      await placeOrder({
        userId: buyer.id,
        idempotencyKey: `stats-key-${key}`,
        paymentMethod,
        address: address!,
        // ₦10,000 item + ₦1,500 shipping, 5% commission on the goods.
        shippingPerShopMinor: 150_000,
        commissionBps: 500,
        reservationMinutes: 30,
      })
    ).order;
  };
  return { shop, buyer, order };
};

describe("getSellerStats", () => {
  it("is all zeros for a new shop, with one entry per month", async () => {
    const { shop } = await setup();
    const stats = await getSellerStats(shop.id, { currency: "NGN", months: 6 });
    expect(stats.months).toHaveLength(6);
    expect(stats.months.every((m) => m.salesMinor === 0 && m.orders === 0)).toBe(true);
    expect(stats.months[5].month).toMatch(/^\d{4}-\d{2}$/);
    expect(stats.totals).toEqual({ salesMinor: 0, earningsMinor: 0, orders: 0 });
  });

  it("counts confirmed sales, skips unpaid and cancelled ones, and groups by month", async () => {
    const { shop, buyer, order } = await setup();
    const thisMonth = await order("cash_on_delivery");
    const older = await order("cash_on_delivery");
    await order("online"); // not paid: not a sale
    const cancelled = await order("cash_on_delivery");
    await cancelUserOrder(cancelled.id, buyer.id);

    // Move one sale two months back.
    await query(
      "UPDATE shop_orders SET created_at = now() - interval '2 months' WHERE order_id = $1",
      [older.id],
    );
    await advanceShopOrder(thisMonth.shopOrders[0].id, shop.id, "packed");

    const stats = await getSellerStats(shop.id, { currency: "NGN", months: 6 });
    const perOrder = { sales: 1_150_000, earnings: 1_150_000 - 50_000 };
    expect(stats.totals).toEqual({
      salesMinor: 2 * perOrder.sales,
      earningsMinor: 2 * perOrder.earnings,
      orders: 2,
    });
    expect(stats.months[5]).toMatchObject({ salesMinor: perOrder.sales, orders: 1 });
    expect(stats.months[3]).toMatchObject({ salesMinor: perOrder.sales, orders: 1 });
    expect(stats.pipeline).toEqual({ toPack: 1, packed: 1, onTheWay: 0, delivered: 0 });
  });

  it("only counts the asked currency in money totals", async () => {
    const { shop } = await setup();
    const stats = await getSellerStats(shop.id, { currency: "USD", months: 3 });
    expect(stats.months).toHaveLength(3);
    expect(stats.totals.salesMinor).toBe(0);
  });
});
