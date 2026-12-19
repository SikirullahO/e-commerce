import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createDiscountCode } from "./discount-codes";
import {
  browseLiveProducts,
  BrowseFilters,
  countLiveProducts,
  createProduct,
  CreateProductInput,
  deleteShopProductImage,
  findImageAttachment,
  findLiveProductBySlug,
  getBrowseFacets,
  ImageAlreadyUsedError,
  listLiveProducts,
  listShopProducts,
  purgeExpiredProducts,
  restoreShopProduct,
  searchLiveProductIds,
  searchLiveProducts,
  searchWords,
  SlugTakenError,
  softDeleteShopProduct,
  Product,
  ProductChangedError,
  updateShopProduct,
  UpdateProductInput,
} from "./products";
import { createUserAddress } from "./addresses";
import { addToCart } from "./cart";
import { placeOrder } from "./orders";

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
  await verifySeller(seller.id);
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

describe("updateShopProduct", () => {
  /** An edit of `product` that changes nothing unless overridden. */
  const edit = (product: Product, overrides: Partial<UpdateProductInput> = {}): UpdateProductInput => {
    const { currency: _c, startingDate: _s, endingDate: _e, slug: _slug, ...fields } = productInput(product.shopId);
    const images = overrides.images ?? product.images.map(({ fileId, url }) => ({ fileId, url }));
    const attached = new Set(product.images.map((i) => i.fileId));
    return {
      ...fields,
      title: product.title,
      stock: product.stock,
      regularPriceMinor: product.regularPriceMinor,
      salePriceMinor: product.normalPriceMinor,
      productId: product.id,
      expectedStock: product.stock,
      ...overrides,
      images,
      keptFileIds: overrides.keptFileIds ?? images.map((i) => i.fileId).filter((id) => attached.has(id)),
    };
  };

  it("saves the details, keeps, reorders, adds and drops images, and replaces discount codes", async () => {
    const { seller, shop } = await newShop();
    const product = await createProduct(productInput(shop.id));
    const [a, b] = product.images;
    const code = await createDiscountCode({ sellerId: seller.id, publicName: "X", code: "EDIT10", discountType: "percentage", percentOff: 10 });

    const result = await updateShopProduct(
      edit(product, {
        title: "Navy Shirt",
        regularPriceMinor: 600000,
        salePriceMinor: 600000,
        stock: 9,
        status: "Draft",
        images: [
          { fileId: b.fileId, url: `${b.url}?tr=e-removedotbg` },
          { fileId: "file-new", url: "https://ik.imagekit.io/x/new.jpg" },
        ],
        discountCodeIds: [code.id],
      }),
    );

    expect(result).toMatchObject({ status: "updated", removedFileIds: [a.fileId] });
    if (result.status !== "updated") return;
    expect(result.product).toMatchObject({
      title: "Navy Shirt",
      slug: product.slug,
      regularPriceMinor: 600000,
      salePriceMinor: 600000,
      stock: 9,
      status: "Draft",
      discountCodeIds: [code.id],
    });
    expect(result.product.images.map((i) => [i.fileId, i.url, i.position])).toEqual([
      [b.fileId, `${b.url}?tr=e-removedotbg`, 0],
      ["file-new", "https://ik.imagekit.io/x/new.jpg", 1],
    ]);
  });

  it("is only for the owning shop's products that are not deleted", async () => {
    const { shop } = await newShop();
    const { shop: other } = await newShop();
    const product = await createProduct(productInput(shop.id));
    expect(await updateShopProduct(edit(product, { shopId: other.id }))).toEqual({ status: "not_found" });
    await softDeleteShopProduct(product.id, shop.id, new Date(Date.now() + 60_000));
    expect(await updateShopProduct(edit(product))).toEqual({ status: "not_found" });
  });

  it("never overwrites a sale made while the seller was editing", async () => {
    const { shop } = await newShop();
    const product = await createProduct(productInput(shop.id, { stock: 3 }));
    await query("UPDATE products SET stock = 2 WHERE id = $1", [product.id]);

    // The seller left the stock as they saw it (3): their other changes save, and the sale stands.
    expect(await updateShopProduct(edit(product, { title: "Renamed" }))).toMatchObject({
      status: "updated",
      product: { stock: 2, title: "Renamed" },
    });
    // The seller changed it from the 3 they saw: refused, with the real stock.
    expect(await updateShopProduct(edit(product, { stock: 10 }))).toEqual({ status: "stock_changed", stock: 2 });
    // Once they have seen the real stock, their number is saved.
    expect(await updateShopProduct(edit(product, { stock: 10, expectedStock: 2 }))).toMatchObject({
      status: "updated",
      product: { stock: 10 },
    });
  });

  it("keeps a running offer below the selling price", async () => {
    const { shop } = await newShop();
    const product = await createProduct(
      productInput(shop.id, { startingDate: new Date(Date.now() - 60_000), endingDate: new Date(Date.now() + 86_400_000) }),
    );
    await query("UPDATE products SET offer_price_minor = 400000 WHERE id = $1", [product.id]);
    expect(await updateShopProduct(edit(product, { salePriceMinor: 400000 }))).toEqual({ status: "below_offer", offerPriceMinor: 400000 });
    expect(await updateShopProduct(edit(product, { salePriceMinor: 410000 }))).toMatchObject({ status: "updated" });
  });

  it("refuses another product's image, changing nothing", async () => {
    const { shop } = await newShop();
    const product = await createProduct(productInput(shop.id));
    const other = await createProduct(productInput(shop.id));

    await expect(updateShopProduct(edit(product, { title: "X", images: [other.images[0]], keptFileIds: [] }))).rejects.toBeInstanceOf(
      ImageAlreadyUsedError,
    );
    const stored = (await listShopProducts(shop.id)).find((p) => p.id === product.id)!;
    expect(stored.title).toBe("Blue Shirt");
    expect(stored.images.map((i) => i.fileId)).toEqual(product.images.map((i) => i.fileId));
    expect((await listShopProducts(shop.id)).find((p) => p.id === other.id)!.images).toHaveLength(2);
  });

  it("refuses to bring back an image another save removed meanwhile", async () => {
    const { shop } = await newShop();
    const product = await createProduct(productInput(shop.id));
    const [a, b] = product.images;
    // Another window saved without image a.
    await updateShopProduct(edit(product, { images: [b] }));
    // This window still had a on the product.
    await expect(updateShopProduct(edit(product, { images: [a, b], keptFileIds: [a.fileId, b.fileId] }))).rejects.toBeInstanceOf(
      ProductChangedError,
    );
  });

  it("keeps the files of images that past orders show", async () => {
    const { shop } = await newShop();
    const product = await createProduct(productInput(shop.id));
    const [a, b] = product.images;
    const buyer = await createUser({ name: "B", email: `buyer${counter}@example.com`, passwordHash: null });
    const address = await createUserAddress(buyer.id, {
      label: "Home",
      fullName: "Bola",
      phoneNumber: "08012345678",
      line1: "12 Allen Ave",
      city: "Ikeja",
      state: "Lagos",
      country: "NG",
      isDefault: true,
    });
    await addToCart(buyer.id, product.id, 1);
    await placeOrder({
      userId: buyer.id,
      idempotencyKey: `key-${counter}`,
      paymentMethod: "cash_on_delivery",
      address: address!,
      shippingPerShopMinor: 150000,
      commissionBps: 500,
      reservationMinutes: 30,
    });

    // The order shows image a (the first): taking both off the product only frees b's file.
    const result = await updateShopProduct(edit(product, { stock: 2, expectedStock: 2, images: [{ fileId: "file-c", url: "https://ik.imagekit.io/x/c.jpg" }] }));
    expect(result).toMatchObject({ status: "updated", removedFileIds: [b.fileId] });
    expect(a.fileId).not.toBe(b.fileId);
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

describe("searchLiveProductIds (the assistant's product search)", () => {
  it("keeps the words that matter, in singular", () => {
    expect(searchWords("Any hats?")).toEqual(["hat"]);
    expect(searchWords("cheap red dresses for women, size M")).toEqual(["red", "dress", "women", "size"]);
    expect(searchWords("watches and boxes")).toEqual(["watch", "box"]);
    expect(searchWords("glass")).toEqual(["glass"]);
  });

  it("finds products from plurals and loose wording, best matches first", async () => {
    const { shop } = await newShop();
    const hat = await createProduct(productInput(shop.id, { title: "Red Hat", tags: ["fashion"] }));
    const cap = await createProduct(productInput(shop.id, { title: "Blue Cap", tags: ["hat", "cap"] }));
    await createProduct(productInput(shop.id, { title: "Leather Belt", tags: ["belt"] }));
    const ids = async (term: string, extra: { maxPriceMinor?: number } = {}) =>
      (await searchLiveProductIds({ term, currency: "NGN", limit: 10, ...extra })).map((row) => row.id);

    expect((await ids("Any hats?")).sort()).toEqual([hat.id, cap.id].sort());
    // "red" and "hat" both match the Red Hat, so it comes first.
    expect((await ids("cheap red hats for men"))[0]).toBe(hat.id);
    expect(await ids("hats", { maxPriceMinor: 100 })).toEqual([]);
    expect(await ids("%")).toEqual([]);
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

describe("browseLiveProducts", () => {
  const browse = (filters: Partial<BrowseFilters> = {}) =>
    browseLiveProducts({ currency: "NGN", sort: "latest", limit: 20, offset: 0, ...filters });
  const titles = (result: Awaited<ReturnType<typeof browse>>) =>
    result.items.map((product) => product.title);
  const day = 24 * 60 * 60 * 1000;

  /** Every product sets the fields the filters look at, so expectations are explicit. */
  const item = (shopId: string, title: string, fields: Partial<CreateProductInput>) =>
    createProduct(
      productInput(shopId, {
        title,
        category: "Fashion",
        colors: ["black"],
        sizes: ["XL"],
        currency: "NGN",
        salePriceMinor: 500000,
        regularPriceMinor: 500000,
        ...fields,
      }),
    );

  const catalogue = async () => {
    const { shop } = await newShop();
    const { shop: other } = await newShop();
    await item(shop.id, "Cheap Red", { colors: ["red"], sizes: ["S"], salePriceMinor: 100000, regularPriceMinor: 100000 });
    await item(shop.id, "Mid Blue", { colors: ["blue"], sizes: ["M", "L"], salePriceMinor: 300000, regularPriceMinor: 300000, category: "Electronics", subCategory: "Mobiles" });
    await item(other.id, "Dear Red", { colors: ["red", "blue"], sizes: ["L"], salePriceMinor: 900000, regularPriceMinor: 900000 });
    await item(shop.id, "Dollar Item", { currency: "USD", salePriceMinor: 2000, regularPriceMinor: 2000 });
    await item(shop.id, "On Offer", { startingDate: new Date(Date.now() - day), endingDate: new Date(Date.now() + day) });
    await item(shop.id, "Offer Ended", { startingDate: new Date(Date.now() - 3 * day), endingDate: new Date(Date.now() - day) });
    await item(shop.id, "Not Yet", { startingDate: new Date(Date.now() + day), endingDate: new Date(Date.now() + 2 * day) });
    await item(shop.id, "Draft", { status: "Draft" });
    return { shop, other };
  };

  it("filters by category, colour and size, matching any selected value", async () => {
    await catalogue();
    expect(titles(await browse({ categories: ["Electronics"] }))).toEqual(["Mid Blue"]);
    expect(titles(await browse({ colors: ["red"], sort: "price_asc" }))).toEqual(["Cheap Red", "Dear Red"]);
    expect(titles(await browse({ sizes: ["S", "M"], sort: "price_asc" }))).toEqual(["Cheap Red", "Mid Blue"]);
  });

  it("filters by price within the currency and sorts by price", async () => {
    await catalogue();
    const result = await browse({ minPriceMinor: 300000, maxPriceMinor: 900000, sort: "price_desc" });
    expect(result.items.map((p) => p.salePriceMinor)).toEqual([900000, 500000, 500000, 500000, 300000]);
    expect(titles(result)).not.toContain("Dollar Item");
    expect(result.total).toBe(5);
  });

  it("limits to one shop, to open offers, and never shows drafts", async () => {
    const { other } = await catalogue();
    expect(titles(await browse({ shopId: other.id }))).toEqual(["Dear Red"]);
    expect(titles(await browse({ offersOnly: true }))).toEqual(["On Offer"]);
    expect(titles(await browse())).not.toContain("Draft");
  });

  it("pages results and reports the total number of matches", async () => {
    await catalogue();
    const first = await browse({ sort: "price_asc", limit: 4, offset: 0 });
    const second = await browse({ sort: "price_asc", limit: 4, offset: 4 });
    expect([first.total, second.total]).toEqual([7, 7]);
    expect([first.items.length, second.items.length]).toEqual([4, 3]);
    const ids = [...first.items, ...second.items].map((product) => product.id);
    expect(new Set(ids).size).toBe(7);
  });

  it("offers the colours, sizes and highest price of live products", async () => {
    await catalogue();
    expect(await getBrowseFacets("NGN")).toEqual({
      colors: ["black", "blue", "red"],
      sizes: ["L", "M", "S", "XL"],
      maxPriceMinor: 900000,
    });
  });
});
