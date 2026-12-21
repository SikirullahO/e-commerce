import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct, softDeleteShopProduct } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import { advanceShopOrder, placeOrder } from "./orders";
import {
  getProductReviewState,
  getShopReviewState,
  isProductVisible,
  listProductReviews,
  listSellerReviews,
  saveProductReview,
  saveShopReview,
} from "./reviews";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const setup = async () => {
  n += 1;
  const seller = await createSeller({
    name: "S",
    email: `review-seller${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  const shop = await createShop({
    sellerId: seller.id,
    name: `Review Shop ${n}`,
    bio: "b",
    category: "c",
    address: "a",
    openingHours: "o",
  });
  const product = await createProduct({
    shopId: shop.id,
    title: "Item",
    slug: `review-item-${n}`,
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
    stock: 20,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  return { shop, product };
};

/** A buyer who ordered the product, with the order taken to `upTo`. */
const buyer = async (
  name: string,
  shopId: string,
  productId: string,
  upTo: "processing" | "delivered" = "delivered",
) => {
  n += 1;
  const user = await createUser({ name, email: `review-buyer${n}@example.com`, passwordHash: null });
  const address = await createUserAddress(user.id, {
    label: "Home",
    fullName: name,
    phoneNumber: "08012345678",
    line1: "1 Road",
    city: "Ikeja",
    state: "Lagos",
    country: "NG",
    isDefault: true,
  });
  await addToCart(user.id, productId, 1);
  const { order } = await placeOrder({
    userId: user.id,
    idempotencyKey: `review-key-${n}`,
    paymentMethod: "cash_on_delivery",
    address: address!,
    shippingPerShopMinor: 0,
    commissionBps: 500,
    reservationMinutes: 30,
  });
  if (upTo === "delivered") {
    for (const step of ["packed", "shipped", "out_for_delivery", "delivered"] as const) {
      await advanceShopOrder(order.shopOrders[0].id, shopId, step);
    }
  }
  return user;
};

const productRow = async (productId: string) =>
  (
    await query<{ rating: number; reviewCount: number }>(
      `SELECT rating::float8 AS rating, review_count AS "reviewCount" FROM products WHERE id = $1`,
      [productId],
    )
  )[0];

describe("product reviews", () => {
  it("lets only a buyer whose order was delivered review, and edits replace the review", async () => {
    const { shop, product } = await setup();
    const waiting = await buyer("Ada Obi", shop.id, product.id, "processing");
    expect(await getProductReviewState(waiting.id, product.id)).toEqual({ canReview: false, review: null });
    expect(await saveProductReview(waiting.id, product.id, { rating: 5, review: "Great" })).toEqual({
      status: "not_eligible",
    });

    const received = await buyer("Bola Ade", shop.id, product.id);
    expect(await saveProductReview(received.id, product.id, { rating: 2, review: "Okay" })).toEqual({
      status: "saved",
      rating: 2,
      reviewCount: 1,
    });
    // Editing keeps one review and updates the average.
    expect(await saveProductReview(received.id, product.id, { rating: 4, review: null })).toEqual({
      status: "saved",
      rating: 4,
      reviewCount: 1,
    });
    expect(await productRow(product.id)).toEqual({ rating: 4, reviewCount: 1 });
    expect((await getProductReviewState(received.id, product.id)).review).toMatchObject({
      rating: 4,
      review: null,
    });
  });

  it("keeps the average exact when buyers review at the same moment", async () => {
    const { shop, product } = await setup();
    const buyers = await Promise.all(
      ["A One", "B Two", "C Three", "D Four"].map((name) => buyer(name, shop.id, product.id)),
    );
    await Promise.all(
      buyers.map((user, i) => saveProductReview(user.id, product.id, { rating: i + 2, review: null })),
    );
    // Ratings 2, 3, 4 and 5: average 3.5.
    expect(await productRow(product.id)).toEqual({ rating: 3.5, reviewCount: 4 });
  });

  it("lists reviews newest first with only the reviewer's first name", async () => {
    const { shop, product } = await setup();
    const first = await buyer("Chidi Okafor", shop.id, product.id);
    const second = await buyer("Ngozi Eze", shop.id, product.id);
    await saveProductReview(first.id, product.id, { rating: 5, review: "Lovely" });
    await saveProductReview(second.id, product.id, { rating: 3, review: "Fine" });
    const reviews = await listProductReviews(product.id, { limit: 10, offset: 0 });
    expect(reviews.map((r) => r.reviewerName)).toEqual(["Ngozi", "Chidi"]);
    expect(JSON.stringify(reviews)).not.toContain("Okafor");
  });

  it("refuses unknown products and over-long text", async () => {
    const { shop, product } = await setup();
    const user = await buyer("Ada Obi", shop.id, product.id);
    expect(
      await saveProductReview(user.id, "00000000-0000-4000-8000-000000000000", { rating: 5, review: null }),
    ).toEqual({ status: "not_found" });
    await expect(
      saveProductReview(user.id, product.id, { rating: 5, review: "x".repeat(2001) }),
    ).rejects.toThrow();
    expect(await productRow(product.id)).toEqual({ rating: 0, reviewCount: 0 });
  });
});

describe("shop reviews", () => {
  it("lets buyers who received an order review the shop and updates its rating", async () => {
    const { shop, product } = await setup();
    const waiting = await buyer("Ada Obi", shop.id, product.id, "processing");
    expect((await saveShopReview(waiting.id, shop.id, { rating: 5, review: null })).status).toBe(
      "not_eligible",
    );
    const received = await buyer("Bola Ade", shop.id, product.id);
    expect(await getShopReviewState(received.id, shop.id)).toEqual({ canReview: true, review: null });
    expect(await saveShopReview(received.id, shop.id, { rating: 3, review: "Quick delivery" })).toEqual({
      status: "saved",
      rating: 3,
      reviewCount: 1,
    });
  });

  it("shows the seller reviews of the shop and its products, but not other shops'", async () => {
    const mine = await setup();
    const theirs = await setup();
    const user = await buyer("Ada Obi", mine.shop.id, mine.product.id);
    const other = await buyer("Bola Ade", theirs.shop.id, theirs.product.id);
    await saveProductReview(user.id, mine.product.id, { rating: 5, review: "Product" });
    await saveShopReview(user.id, mine.shop.id, { rating: 4, review: "Shop" });
    await saveProductReview(other.id, theirs.product.id, { rating: 1, review: "Elsewhere" });

    const reviews = await listSellerReviews(mine.shop.id, { limit: 10, offset: 0 });
    expect(reviews.map((r) => r.review).sort()).toEqual(["Product", "Shop"]);
    expect(reviews.find((r) => r.review === "Product")?.product).toMatchObject({
      id: mine.product.id,
      title: "Item",
    });
    expect(reviews.find((r) => r.review === "Shop")?.product).toBeNull();
  });
});

describe("reviews and visibility", () => {
  it("stops reviews of a deleted product and hides it from the public list", async () => {
    const { shop, product } = await setup();
    const user = await buyer("Ada Obi", shop.id, product.id);
    await saveProductReview(user.id, product.id, { rating: 5, review: "Before" });
    expect(await isProductVisible(product.id)).toBe(true);

    await softDeleteShopProduct(product.id, shop.id, new Date(Date.now() + 86_400_000));
    expect(await isProductVisible(product.id)).toBe(false);
    expect((await getProductReviewState(user.id, product.id)).canReview).toBe(false);
    expect((await saveProductReview(user.id, product.id, { rating: 1, review: null })).status).toBe(
      "not_found",
    );
    const [seen] = await listSellerReviews(shop.id, { limit: 10, offset: 0 });
    expect(seen.product).toMatchObject({ id: product.id, live: false });
  });

  it("does not change the product's or shop's last-updated time", async () => {
    const { shop, product } = await setup();
    const user = await buyer("Ada Obi", shop.id, product.id);
    const before = await query<{ p: Date; s: Date }>(
      `SELECT (SELECT updated_at FROM products WHERE id = $1) AS p,
              (SELECT updated_at FROM shops WHERE id = $2) AS s`,
      [product.id, shop.id],
    );
    await saveProductReview(user.id, product.id, { rating: 4, review: null });
    await saveShopReview(user.id, shop.id, { rating: 4, review: null });
    const after = await query<{ p: Date; s: Date; rating: number }>(
      `SELECT (SELECT updated_at FROM products WHERE id = $1) AS p,
              (SELECT updated_at FROM shops WHERE id = $2) AS s,
              (SELECT rating::float8 FROM products WHERE id = $1) AS rating`,
      [product.id, shop.id],
    );
    expect(after[0].rating).toBe(4);
    expect(after[0].p).toEqual(before[0].p);
    expect(after[0].s).toEqual(before[0].s);
  });
});
