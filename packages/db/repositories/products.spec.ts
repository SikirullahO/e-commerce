import { closePool, resetTables } from "../test/helpers";
import { query } from "../index";
import { createSeller } from "./accounts";
import { createShop } from "./shops";
import { createDiscountCode } from "./discount-codes";
import {
  countLiveProducts,
  createProduct,
  CreateProductInput,
  deleteShopProductImage,
  findImageAttachment,
  findLiveProductBySlug,
  ImageAlreadyUsedError,
  listLiveProducts,
  listShopProducts,
  purgeExpiredProducts,
  restoreShopProduct,
  searchLiveProducts,
  SlugTakenError,
  softDeleteShopProduct,
} from "./products";

beforeEach(resetTables);
afterAll(closePool);

let counter = 0;

const newShop = async () => {
  counter += 1;
  const seller = await createSeller({
    name: "Seller",
    email: `seller${counter}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  const shop = await createShop({
    sellerId: seller.id,
    name: `Shop ${counter}`,
    bio: "bio",
    category: "Fashion",
    address: "Lagos",
    openingHours: "9-5",
  });
  return { seller, shop };
};

const productInput = (
  shopId: string,
  overrides: Partial<CreateProductInput> = {},
): CreateProductInput => {
  counter += 1;
  return {
    shopId,
    title: "Blue Shirt",
    slug: `blue-shirt-${counter}`,
    category: "Fashion",
    subCategory: "Men",
    shortDescription: "A shirt",
    detailedDescription: "<p>Cotton</p>",
    tags: ["shirt", "cotton"],
    colors: ["#0000ff"],
    sizes: ["M"],
    customSpecifications: [{ name: "Material", value: "Cotton" }],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: 500000,
    salePriceMinor: 450000,
    stock: 3,
    cashOnDelivery: true,
    status: "Active",
    images: [
      { fileId: `file-${counter}-a`, url: "https://ik.imagekit.io/x/a.jpg" },
      { fileId: `file-${counter}-b`, url: "https://ik.imagekit.io/x/b.jpg" },
    ],
    discountCodeIds: [],
    ...overrides,
  };
};

describe("createProduct", () => {
  it("stores a limited-time offer window and rejects an incomplete one", async () => {
    const { shop } = await newShop();
    const startingDate = new Date("2026-12-01T00:00:00Z");
    const endingDate = new Date("2026-12-08T00:00:00Z");
    const product = await createProduct(productInput(shop.id, { startingDate, endingDate }));
    expect(product).toMatchObject({ startingDate, endingDate });

    await expect(
      createProduct(productInput(shop.id, { startingDate, endingDate: null })),
    ).rejects.toThrow(/products_offer_window_complete/);
    await expect(
      createProduct(productInput(shop.id, { startingDate: endingDate, endingDate: startingDate })),
    ).rejects.toThrow(/products_offer_window/);
  });

  it("stores the product with ordered images and discount codes", async () => {
    const { seller, shop } = await newShop();
    const code = await createDiscountCode({
      sellerId: seller.id,
      publicName: "X",
      code: "TEN",
      discountType: "percentage",
      percentOff: 10,
    });

    const product = await createProduct(productInput(shop.id, { discountCodeIds: [code.id] }));

    expect(product).toMatchObject({
      shopId: shop.id,
      salePriceMinor: 450000,
      regularPriceMinor: 500000,
      rating: 0,
      totalSales: 0,
      deletedAt: null,
      discountCodeIds: [code.id],
      customSpecifications: [{ name: "Material", value: "Cotton" }],
    });
    expect(product.images.map((i) => i.position)).toEqual([0, 1]);
    expect(product.createdAt).toBeInstanceOf(Date);
  });

  it("creates only one product when the same slug is submitted twice at once", async () => {
    const { shop } = await newShop();
    const first = productInput(shop.id, { slug: "same-slug" });
    const second = productInput(shop.id, { slug: "same-slug" });

    const results = await Promise.allSettled([createProduct(first), createProduct(second)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(SlugTakenError);
    expect(await listShopProducts(shop.id)).toHaveLength(1);
  });

  it("rolls back entirely when an image is already used", async () => {
    const { shop } = await newShop();
    await createProduct(productInput(shop.id, { images: [{ fileId: "dup", url: "u" }] }));

    await expect(
      createProduct(productInput(shop.id, { images: [{ fileId: "dup", url: "u" }] })),
    ).rejects.toBeInstanceOf(ImageAlreadyUsedError);
    expect(await listShopProducts(shop.id)).toHaveLength(1);
  });
});

describe("visibility to buyers", () => {
  it("lists only active, non-deleted products with images and shop", async () => {
    const { shop } = await newShop();
    const live = await createProduct(productInput(shop.id));
    await createProduct(productInput(shop.id, { status: "Draft" }));
    const deleted = await createProduct(productInput(shop.id));
    await softDeleteShopProduct(deleted.id, shop.id, new Date(Date.now() + 60_000));

    const listed = await listLiveProducts({ order: "latest", limit: 10, offset: 0 });
    expect(listed.map((p) => p.id)).toEqual([live.id]);
    expect(listed[0].shop).toMatchObject({ id: shop.id, name: shop.name });
    expect(listed[0].images).toHaveLength(2);
    expect(await countLiveProducts()).toBe(1);

    expect(await findLiveProductBySlug(live.slug)).not.toBeNull();
    expect(await findLiveProductBySlug(deleted.slug)).toBeNull();
    // The seller still sees every product.
    expect(await listShopProducts(shop.id)).toHaveLength(3);
  });

  it("paginates in a stable order", async () => {
    const { shop } = await newShop();
    for (let i = 0; i < 5; i++) await createProduct(productInput(shop.id));

    const page1 = await listLiveProducts({ order: "latest", limit: 2, offset: 0 });
    const page2 = await listLiveProducts({ order: "latest", limit: 2, offset: 2 });
    const page3 = await listLiveProducts({ order: "latest", limit: 2, offset: 4 });
    const ids = [...page1, ...page2, ...page3].map((p) => p.id);
    expect(new Set(ids).size).toBe(5);
  });
});

describe("soft delete and restore", () => {
  it("only affects the owning shop's products", async () => {
    const owner = await newShop();
    const other = await newShop();
    const product = await createProduct(productInput(owner.shop.id));
    const purgeAfter = new Date(Date.now() + 60_000);

    expect(await softDeleteShopProduct(product.id, other.shop.id, purgeAfter)).toEqual({
      status: "not_found",
    });
    expect((await softDeleteShopProduct(product.id, owner.shop.id, purgeAfter)).status).toBe(
      "deleted",
    );
    expect((await softDeleteShopProduct(product.id, owner.shop.id, purgeAfter)).status).toBe(
      "already_deleted",
    );

    expect(await restoreShopProduct(product.id, other.shop.id)).toBe("not_found");
    expect(await restoreShopProduct(product.id, owner.shop.id)).toBe("restored");
    expect(await restoreShopProduct(product.id, owner.shop.id)).toBe("not_deleted");
  });
});

describe("purgeExpiredProducts", () => {
  it("removes expired products and returns their image file ids", async () => {
    const { shop } = await newShop();
    const expired = await createProduct(productInput(shop.id));
    const pending = await createProduct(productInput(shop.id));
    await softDeleteShopProduct(expired.id, shop.id, new Date(Date.now() - 1000));
    await softDeleteShopProduct(pending.id, shop.id, new Date(Date.now() + 60_000));

    const purged = await purgeExpiredProducts(10);

    expect(purged).toEqual([
      { productId: expired.id, imageFileIds: expired.images.map((i) => i.fileId) },
    ]);
    expect((await listShopProducts(shop.id)).map((p) => p.id)).toEqual([pending.id]);
    const [{ count }] = await query<{ count: number }>(
      "SELECT count(*)::int AS count FROM product_images WHERE product_id = $1",
      [expired.id],
    );
    expect(count).toBe(0);
  });
});

describe("searchLiveProducts", () => {
  it("matches title fragments case-insensitively and tags exactly", async () => {
    const { shop } = await newShop();
    await createProduct(productInput(shop.id, { title: "Running Shoes", tags: ["sneakers"] }));
    await createProduct(productInput(shop.id, { title: "Leather Belt", tags: ["belt"] }));

    expect((await searchLiveProducts("shoe", 10)).map((p) => p.title)).toEqual(["Running Shoes"]);
    expect((await searchLiveProducts("SNEAKERS", 10)).map((p) => p.title)).toEqual([
      "Running Shoes",
    ]);
  });

  it("treats LIKE wildcards in the search term literally", async () => {
    const { shop } = await newShop();
    await createProduct(productInput(shop.id, { title: "Plain Mug" }));
    expect(await searchLiveProducts("%", 10)).toEqual([]);
    expect(await searchLiveProducts("_", 10)).toEqual([]);
  });
});

describe("product images", () => {
  it("only lets the owning shop delete an attached image", async () => {
    const owner = await newShop();
    const other = await newShop();
    const product = await createProduct(productInput(owner.shop.id));
    const fileId = product.images[0].fileId;

    expect(await findImageAttachment(fileId)).toMatchObject({ shopId: owner.shop.id });
    expect(await deleteShopProductImage(fileId, other.shop.id)).toBe(false);
    expect(await deleteShopProductImage(fileId, owner.shop.id)).toBe(true);
    expect(await findImageAttachment(fileId)).toBeNull();
  });
});
