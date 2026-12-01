import crypto from "crypto";
import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { placeOrder } from "./orders";
import { AnalyticsAction, applyAnalyticsEvent } from "./analytics";
import {
  boughtTogether,
  getPersonalization,
  productInsights,
  recommendForCart,
  recommendForUser,
  setPersonalization,
  similarProducts,
  trendingProducts,
} from "./recommendations";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const shop = async (name = "Shop") => {
  n += 1;
  const seller = await createSeller({ name, email: `s${n}@example.com`, passwordHash: "h", phoneNumber: "1", country: "NG" });
  await verifySeller(seller.id);
  return createShop({ sellerId: seller.id, name: `${name} ${n}`, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
};

const product = async (
  shopId: string,
  title: string,
  options: { category?: string; subCategory?: string; priceMinor?: number; stock?: number } = {},
) => {
  n += 1;
  return createProduct({
    shopId,
    title,
    slug: `p-${n}`,
    category: options.category ?? "Fashion",
    subCategory: options.subCategory ?? "Men",
    shortDescription: "d",
    detailedDescription: "",
    tags: [],
    colors: [],
    sizes: [],
    customSpecifications: [],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: options.priceMinor ?? 1_000_000,
    salePriceMinor: options.priceMinor ?? 1_000_000,
    stock: options.stock ?? 10,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
};

const buyer = async (name = "Bola") => {
  n += 1;
  return createUser({ name, email: `b${n}@example.com`, passwordHash: null });
};

const act = async (userId: string, productId: string, action: AnalyticsAction = "product_view") => {
  const [p] = await query<{ shop_id: string }>("SELECT shop_id FROM products WHERE id = $1", [productId]);
  await applyAnalyticsEvent({
    eventId: crypto.randomUUID(),
    userId,
    action,
    productId,
    shopId: p.shop_id,
    occurredAt: new Date(),
  });
};

/** A pay-on-delivery order (counts as a purchase) of the given products. */
const buy = async (userId: string, productIds: string[]) => {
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
  for (const id of productIds) await addToCart(userId, id, 1);
  n += 1;
  await placeOrder({
    userId,
    idempotencyKey: `k-${n}`,
    paymentMethod: "cash_on_delivery",
    address: address!,
    shippingPerShopMinor: 0,
    commissionBps: 0,
    reservationMinutes: 30,
  });
};

const ids = (list: { productId: string }[]) => list.map((item) => item.productId);

describe("personal recommendations", () => {
  it("suggests what shoppers with the same interests looked at, with the reason", async () => {
    const s1 = await shop("A");
    const s2 = await shop("B");
    const kaftan = await product(s1.id, "Kaftan");
    const agbada = await product(s2.id, "Agbada", { category: "Fashion", subCategory: "Women" });
    const phone = await product(s2.id, "Phone", { category: "Electronics", subCategory: "Mobiles" });
    const me = await buyer();
    const other = await buyer("Chidi");

    await act(me.id, kaftan.id);
    await act(other.id, kaftan.id);
    await act(other.id, agbada.id);
    await act(other.id, phone.id);

    const recs = await recommendForUser(me.id, 5);
    expect(recs[0]).toMatchObject({ productId: agbada.id, reason: "because_you_viewed", basedOn: "Kaftan" });
    // What I already looked at is not suggested back to me.
    expect(ids(recs)).not.toContain(kaftan.id);
    // Electronics is not one of my categories, but a shopper like me viewed it.
    expect(ids(recs)).toContain(phone.id);
  });

  it("leaves out what the buyer bought or has in their cart", async () => {
    const s = await shop();
    const bought = await product(s.id, "Bought");
    const inCart = await product(s.id, "In cart");
    const fresh = await product((await shop()).id, "Fresh");
    const me = await buyer();
    await buy(me.id, [bought.id]);
    await addToCart(me.id, inCart.id, 1);

    const recs = ids(await recommendForUser(me.id, 10));
    expect(recs).not.toContain(bought.id);
    expect(recs).not.toContain(inCart.id);
    expect(recs).toContain(fresh.id);
  });

  it("uses only trending products when personalisation is off, and forgets the activity", async () => {
    const s = await shop();
    const kaftan = await product(s.id, "Kaftan");
    const me = await buyer();
    await act(me.id, kaftan.id);
    expect((await getPersonalization(me.id)).activityCount).toBe(1);

    await setPersonalization(me.id, false);
    expect(await getPersonalization(me.id)).toMatchObject({ enabled: false, activityCount: 0, inferredInterests: [] });
    // New activity is not kept either, though the product's anonymous count still goes up.
    await act(me.id, kaftan.id);
    expect((await getPersonalization(me.id)).activityCount).toBe(0);
    const [counter] = await query<{ views: number }>("SELECT views FROM product_analytics WHERE product_id = $1", [kaftan.id]);
    expect(counter.views).toBe(2);
    expect((await recommendForUser(me.id, 5)).every((r) => r.reason === "trending")).toBe(true);
  });

  it("never learns from buyers who turned personalisation off", async () => {
    const s = await shop();
    const kaftan = await product(s.id, "Kaftan");
    const secret = await product((await shop()).id, "Secret interest", { category: "Electronics", subCategory: "Mobiles" });
    const me = await buyer();
    const private_ = await buyer("Private");
    await act(me.id, kaftan.id);
    await act(private_.id, kaftan.id);
    await act(private_.id, secret.id);
    await setPersonalization(private_.id, false);

    const recs = await recommendForUser(me.id, 5);
    expect(recs.find((r) => r.productId === secret.id)?.reason ?? "trending").toBe("trending");
  });

  it("shows the buyer the interests inferred from their activity", async () => {
    const s = await shop();
    const kaftan = await product(s.id, "Kaftan");
    const phone = await product(s.id, "Phone", { category: "Electronics", subCategory: "Mobiles" });
    const me = await buyer();
    await act(me.id, kaftan.id, "add_to_cart");
    await act(me.id, phone.id);
    const summary = await getPersonalization(me.id);
    expect(summary.inferredInterests.map((i) => i.category)).toEqual(["Fashion", "Electronics"]);
    expect(summary.recentlyViewed.map((v) => v.title)).toEqual(["Phone"]);
  });
});

describe("product recommendations", () => {
  it("finds similar products in the same category, same subcategory first", async () => {
    const s1 = await shop();
    const s2 = await shop();
    const target = await product(s1.id, "Kaftan", { subCategory: "Men", priceMinor: 1_000_000 });
    const sameSub = await product(s2.id, "Senator", { subCategory: "Men", priceMinor: 1_100_000 });
    const sameCat = await product(s2.id, "Gown", { subCategory: "Women", priceMinor: 1_000_000 });
    const otherCat = await product(s2.id, "Phone", { category: "Electronics", subCategory: "Mobiles" });
    const sold = await product(s1.id, "Sold out", { stock: 0 });

    const recs = await similarProducts(target.id, 10);
    expect(ids(recs)).toEqual([sameSub.id, sameCat.id]);
    expect(recs[0]).toMatchObject({ reason: "similar_item", basedOn: "Men" });
    expect(ids(recs)).not.toContain(otherCat.id);
    expect(ids(recs)).not.toContain(sold.id);
  });

  it("finds what shoppers bought together, and nothing when no one did", async () => {
    const s = await shop();
    const shirt = await product(s.id, "Shirt");
    const tie = await product((await shop()).id, "Tie", { subCategory: "Kids" });
    const shoes = await product((await shop()).id, "Shoes", { subCategory: "Footwear" });
    expect(await boughtTogether(shirt.id, 5)).toEqual([]);

    await buy((await buyer()).id, [shirt.id, tie.id]);
    await buy((await buyer()).id, [shirt.id, tie.id, shoes.id]);
    const recs = await boughtTogether(shirt.id, 5);
    expect(recs.map((r) => [r.productId, r.basedOn])).toEqual([
      [tie.id, "2"],
      [shoes.id, "1"],
    ]);
  });

  it("suggests items that go with the cart", async () => {
    const s = await shop();
    const shirt = await product(s.id, "Shirt");
    const tie = await product((await shop()).id, "Tie");
    const me = await buyer();
    const other = await buyer();
    await act(other.id, shirt.id);
    await act(other.id, tie.id);
    await addToCart(me.id, shirt.id, 1);

    const [first] = await recommendForCart(me.id, 5);
    expect(first).toMatchObject({ productId: tie.id, reason: "goes_with_cart", basedOn: "Shirt" });
  });

  it("ranks trending by recent activity and shows at most two per shop", async () => {
    const big = await shop("Big");
    const a = await product(big.id, "A");
    const b = await product(big.id, "B");
    const c = await product(big.id, "C");
    const other = await product((await shop()).id, "Other");
    const viewer = await buyer();
    for (const p of [a, a, a, b, b, c, other]) await act(viewer.id, p.id);

    const recs = ids(await trendingProducts(10));
    expect(recs.slice(0, 2)).toEqual([a.id, b.id]);
    expect(recs).not.toContain(c.id); // a third product from the same shop
    expect(recs).toContain(other.id);
  });
});

describe("seller insights", () => {
  it("flags products with many views and no sales, and ones out of stock with demand", async () => {
    const s = await shop();
    const browsed = await product(s.id, "Browsed");
    const popular = await product(s.id, "Popular", { stock: 1 });
    await query("INSERT INTO product_analytics (product_id, shop_id, views) VALUES ($1, $2, 40)", [browsed.id, s.id]);
    await buy((await buyer()).id, [popular.id]);
    await query("UPDATE products SET stock = 0 WHERE id = $1", [popular.id]);

    const insights = await productInsights(s.id);
    expect(insights.map((i) => [i.title, i.kind])).toEqual([
      ["Popular", "out_of_stock_demand"],
      ["Browsed", "low_conversion"],
    ]);
  });
});
