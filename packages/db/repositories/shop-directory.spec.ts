import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import {
  findPublicShop,
  followShop,
  getFollowState,
  listPublicShops,
  listShopCategories,
  listShopReviews,
  unfollowShop,
} from "./shop-directory";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;
const shop = async (name: string, category: string) => {
  n += 1;
  const seller = await createSeller({
    name: "Seller",
    email: `seller${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "08000000000",
    country: "NG",
  });
  await verifySeller(seller.id);
  return createShop({
    sellerId: seller.id,
    name,
    bio: "bio",
    category,
    address: "Lagos",
    openingHours: "9-5",
  });
};
const buyer = async (name = "Ada Obi") => {
  n += 1;
  return createUser({ name, email: `buyer${n}@example.com`, passwordHash: null });
};
const product = (shopId: string, status: "Active" | "Draft" = "Active") => {
  n += 1;
  return createProduct({
    shopId,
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
    regularPriceMinor: 1000,
    salePriceMinor: 1000,
    stock: 1,
    cashOnDelivery: true,
    status,
    images: [],
    discountCodeIds: [],
  });
};
const review = (shopId: string, userId: string, rating: number, text: string) =>
  query("INSERT INTO shop_reviews (shop_id, user_id, rating, review) VALUES ($1, $2, $3, $4)", [
    shopId,
    userId,
    rating,
    text,
  ]);

describe("public shop directory", () => {
  it("counts live products, reviews and followers, and hides seller contact details", async () => {
    const tech = await shop("Tech Hub", "Electronics");
    await product(tech.id);
    await product(tech.id, "Draft");
    await review(tech.id, (await buyer()).id, 5, "Great");
    await followShop(tech.id, (await buyer()).id);

    const found = await findPublicShop(tech.id);
    expect(found).toMatchObject({ name: "Tech Hub", productCount: 1, reviewCount: 1, followerCount: 1 });
    expect(found).not.toHaveProperty("email");
    expect(JSON.stringify(found)).not.toContain("08000000000");
  });

  it("filters by category, sorts and pages with a total", async () => {
    await shop("A", "Fashion");
    const b = await shop("B", "Fashion");
    await shop("C", "Electronics");
    await followShop(b.id, (await buyer()).id);

    const fashion = await listPublicShops({ categories: ["Fashion"], sort: "popular", limit: 10, offset: 0 });
    expect(fashion.items.map((s) => s.name)).toEqual(["B", "A"]);
    expect(fashion.total).toBe(2);

    const page = await listPublicShops({ sort: "newest", limit: 2, offset: 2 });
    expect(page).toMatchObject({ total: 3 });
    expect(page.items).toHaveLength(1);
    expect(await listShopCategories()).toEqual(["Electronics", "Fashion"]);
  });

  it("lists reviews newest first with only the reviewer's first name", async () => {
    const s = await shop("S", "Fashion");
    await review(s.id, (await buyer("Bola Ade")).id, 4, "Good");
    const [only] = await listShopReviews(s.id, { limit: 10, offset: 0 });
    expect(only).toMatchObject({ rating: 4, review: "Good", reviewerName: "Bola" });
  });

  it("follows and unfollows idempotently", async () => {
    const s = await shop("S", "Fashion");
    const user = await buyer();

    expect(await followShop(s.id, user.id)).toEqual({ following: true, followerCount: 1 });
    expect(await followShop(s.id, user.id)).toEqual({ following: true, followerCount: 1 });
    expect(await unfollowShop(s.id, user.id)).toEqual({ following: false, followerCount: 0 });
    expect(await unfollowShop(s.id, user.id)).toEqual({ following: false, followerCount: 0 });
    expect(await getFollowState(s.id, user.id)).toEqual({ following: false, followerCount: 0 });
  });

  it("returns null for a shop that does not exist", async () => {
    const user = await buyer();
    const missing = "00000000-0000-4000-8000-000000000000";
    expect(await followShop(missing, user.id)).toBeNull();
    expect(await findPublicShop(missing)).toBeNull();
  });
});
