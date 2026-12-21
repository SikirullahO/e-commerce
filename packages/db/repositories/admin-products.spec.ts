import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import {
  countLiveProducts,
  createProduct,
  findLiveProductBySlug,
  listShopProducts,
  restoreShopProduct,
  softDeleteShopProduct,
} from "./products";
import { addToCart, getCart } from "./cart";
import { listProductsForAdmin, setProductTakedown } from "./admin-products";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const shopWithProduct = async (title = "Ankara shirt", verified = true) => {
  n += 1;
  const seller = await createSeller({
    name: `Seller ${n}`,
    email: `seller${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "08012345678",
    country: "NG",
  });
  if (verified) await verifySeller(seller.id);
  const shop = await createShop({
    sellerId: seller.id,
    name: `Shop ${n}`,
    bio: "b",
    category: "Fashion",
    address: "1 Road, Lagos",
    openingHours: "9-5",
  });
  const product = await createProduct({
    shopId: shop.id,
    title,
    slug: `product-${n}`,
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
    regularPriceMinor: 500000,
    salePriceMinor: 500000,
    stock: 5,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  return { seller, shop, product };
};

const admin = async () => {
  const [row] = await query<{ id: string }>(
    `INSERT INTO admins (name, email, password_hash, role_id)
     VALUES ('A', 'moderator@example.com', 'h', (SELECT id FROM admin_roles WHERE name = 'Super admin'))
     RETURNING id`,
  );
  return { id: row.id, email: "moderator@example.com" };
};

describe("product moderation", () => {
  it("hides a taken-down product from buyers and tells the seller why", async () => {
    const actor = await admin();
    const { seller, product } = await shopWithProduct();
    const buyer = await createUser({ name: "B", email: "b@example.com", passwordHash: null });
    await addToCart(buyer.id, product.id, 1);

    expect(await setProductTakedown(product.id, actor, { takeDown: "Listing uses another brand's photos." })).toBe("done");
    expect(await countLiveProducts()).toBe(0);
    expect(await findLiveProductBySlug(product.slug)).toBeNull();
    // Already in a cart: shown as unavailable, so it cannot be checked out.
    expect((await getCart(buyer.id))[0]).toMatchObject({ productId: product.id, available: false });

    const [note] = await query<{ kind: string; title: string; body: string; link: string }>(
      "SELECT kind, title, body, link FROM notifications WHERE seller_id = $1",
      [seller.id],
    );
    expect(note).toMatchObject({
      kind: "product_taken_down",
      title: "Product taken down: Ankara shirt",
      link: "/dashboard/all-products",
    });
    expect(note.body).toContain("Listing uses another brand's photos.");

    // The seller sees the reason on their own product list.
    expect((await listShopProducts(product.shopId))[0]).toMatchObject({
      removalReason: "Listing uses another brand's photos.",
    });
    expect(await setProductTakedown(product.id, actor, { takeDown: "again" })).toBe("unchanged");
  });

  it("keeps it hidden when the seller deletes and restores it, until an admin restores it", async () => {
    const actor = await admin();
    const { product } = await shopWithProduct();
    await setProductTakedown(product.id, actor, { takeDown: "Prohibited item." });

    await softDeleteShopProduct(product.id, product.shopId, new Date(Date.now() + 86_400_000));
    // A product the seller deleted is not moderated.
    expect(await setProductTakedown(product.id, actor, { restore: true })).toBe("not_found");
    await restoreShopProduct(product.id, product.shopId);
    expect(await countLiveProducts()).toBe(0);

    expect(await setProductTakedown(product.id, actor, { restore: true })).toBe("done");
    expect(await countLiveProducts()).toBe(1);
    expect(await setProductTakedown(product.id, actor, { restore: true })).toBe("unchanged");

    const audit = await query<{ action: string; details: { title: string; reason?: string } }>(
      "SELECT action, details FROM admin_audit_events ORDER BY id",
    );
    expect(audit).toEqual([
      { action: "product.taken_down", details: expect.objectContaining({ title: "Ankara shirt", reason: "Prohibited item." }) },
      { action: "product.restored", details: expect.objectContaining({ title: "Ankara shirt" }) },
    ]);
    expect(
      await setProductTakedown("00000000-0000-4000-8000-000000000000", actor, { takeDown: "Prohibited item." }),
    ).toBe("not_found");
  });

  it("lists products by visibility and searches titles and shop names", async () => {
    const actor = await admin();
    const live = await shopWithProduct("Leather sandals");
    const unverified = await shopWithProduct("Beaded necklace", false);
    const takenDown = await shopWithProduct("Fake watch");
    await setProductTakedown(takenDown.product.id, actor, { takeDown: "Counterfeit." });

    const page = { limit: 10, offset: 0 };
    const titles = async (options: Parameters<typeof listProductsForAdmin>[0]) =>
      (await listProductsForAdmin(options)).map((p) => p.title).sort();

    expect(await titles(page)).toEqual(["Beaded necklace", "Fake watch", "Leather sandals"]);
    expect(await titles({ filter: "live", ...page })).toEqual(["Leather sandals"]);
    expect(await titles({ filter: "hidden", ...page })).toEqual(["Beaded necklace"]);
    expect(await titles({ filter: "taken_down", ...page })).toEqual(["Fake watch"]);
    expect(await titles({ search: "SANDAL", ...page })).toEqual(["Leather sandals"]);
    expect(await titles({ search: unverified.shop.name, ...page })).toEqual(["Beaded necklace"]);
    expect(await titles({ search: "_", ...page })).toEqual([]);
    await query("UPDATE products SET title = '50% off sandals' WHERE id = $1", [live.product.id]);
    expect(await titles({ search: "50%", ...page })).toEqual(["50% off sandals"]);

    const [row] = await listProductsForAdmin({ filter: "live", ...page });
    expect(row).toMatchObject({ live: true, shopName: live.shop.name, salePriceMinor: 500000, removedAt: null });

    await softDeleteShopProduct(live.product.id, live.shop.id, new Date(Date.now() + 86_400_000));
    expect(await titles({ filter: "live", ...page })).toEqual([]);
  });
});
