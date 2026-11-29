import { closePool, resetTables } from "../test/helpers";
import { query } from "../index";
import { createSeller } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import {
  CategoryNotListedError,
  createCategory,
  deleteCategory,
  getCategoryLists,
  listCategoriesForAdmin,
  listUnlistedCategoryPairs,
  moveCategoryProducts,
  renameCategory,
} from "./categories";

// Each test starts from the list the migration seeds (Electronics, Fashion,
// Home & Kitchen, Sports & Fitness and their subcategories).
beforeEach(resetTables);
afterAll(closePool);

let n = 0;
const actor = { id: "00000000-0000-4000-8000-0000000000aa", email: "cat-admin@example.com" };

const shop = async () => {
  n += 1;
  const seller = await createSeller({
    name: "S",
    email: `s${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  return createShop({ sellerId: seller.id, name: "Shop", bio: "b", category: "Fashion", address: "a", openingHours: "o" });
};

const product = (shopId: string, category: string, subCategory: string) => {
  n += 1;
  return createProduct({
    shopId,
    title: `Item ${n}`,
    slug: `item-${n}`,
    category,
    subCategory,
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
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
};

const productCategories = async () =>
  (await query<{ category: string; sub: string }>(
    "SELECT category, sub_category AS sub FROM products ORDER BY created_at, id",
  )).map((row) => `${row.category}/${row.sub}`);

const auditActions = async () =>
  (await query<{ action: string }>("SELECT action FROM admin_audit_events ORDER BY id")).map((r) => r.action);

describe("category lists", () => {
  it("lists categories and subcategories alphabetically, ignoring case", async () => {
    await createCategory(actor, { name: "appliances", parentId: null });
    const lists = await getCategoryLists();
    expect(lists.categories).toEqual(["appliances", "Electronics", "Fashion", "Home & Kitchen", "Sports & Fitness"]);
    expect(lists.subCategories.appliances).toEqual([]);
    expect(lists.subCategories.Fashion).toEqual(["Footwear", "Kids", "Men", "Women"]);
  });

  it("only lets products use a listed category and subcategory", async () => {
    const { id } = await shop();
    await expect(product(id, "Fashion", "Shirts")).rejects.toBeInstanceOf(CategoryNotListedError);
    await expect(product(id, "Gadgets", "Men")).rejects.toBeInstanceOf(CategoryNotListedError);
    await expect(product(id, "fashion", "men")).rejects.toBeInstanceOf(CategoryNotListedError);
    await product(id, "Fashion", "Men");
    expect(await productCategories()).toEqual(["Fashion/Men"]);
  });
});

describe("category changes", () => {
  it("adds categories and subcategories, refusing duplicates in any letter case", async () => {
    const top = await createCategory(actor, { name: "Beauty", parentId: null });
    await createCategory(actor, { name: "Skincare", parentId: top });
    await expect(createCategory(actor, { name: "beauty", parentId: null })).rejects.toMatchObject({ code: "duplicate_name" });
    await expect(createCategory(actor, { name: "SKINCARE", parentId: top })).rejects.toMatchObject({ code: "duplicate_name" });
    // The same name may appear under different parents.
    const [electronics] = await query<{ id: string }>("SELECT id FROM product_categories WHERE name = 'Electronics'");
    await createCategory(actor, { name: "Skincare", parentId: electronics.id });
    // Only two levels.
    const [sub] = await query<{ id: string }>("SELECT id FROM product_categories WHERE name = 'Men'");
    await expect(createCategory(actor, { name: "Shirts", parentId: sub.id })).rejects.toMatchObject({ code: "invalid_parent" });
    expect(await auditActions()).toEqual(["category.created", "category.created", "category.created"]);
  });

  it("renames a category and the products that use it, together", async () => {
    const { id } = await shop();
    await product(id, "Fashion", "Men");
    await product(id, "Fashion", "Women");
    const [fashion] = await query<{ id: string }>("SELECT id FROM product_categories WHERE name = 'Fashion'");
    const [men] = await query<{ id: string }>("SELECT id FROM product_categories WHERE name = 'Men'");

    expect(await renameCategory(actor, fashion.id, "Clothing")).toBe(2);
    expect(await renameCategory(actor, men.id, "Menswear")).toBe(1);
    expect(await productCategories()).toEqual(["Clothing/Menswear", "Clothing/Women"]);
    expect(await renameCategory(actor, men.id, "Menswear")).toBe(0); // unchanged: nothing recorded
    await expect(renameCategory(actor, fashion.id, "electronics")).rejects.toMatchObject({ code: "duplicate_name" });

    const audit = await query<{ action: string; details: Record<string, unknown> }>(
      "SELECT action, details FROM admin_audit_events ORDER BY id",
    );
    expect(audit).toEqual([
      { action: "category.renamed", details: { from: "Fashion", to: "Clothing", productsUpdated: 2 } },
      { action: "category.renamed", details: { from: "Men", to: "Menswear", parent: "Clothing", productsUpdated: 1 } },
    ]);
  });

  it("refuses to delete a category in use or with subcategories", async () => {
    const { id } = await shop();
    await product(id, "Fashion", "Men");
    const ids = Object.fromEntries(
      (await query<{ id: string; name: string }>("SELECT id, name FROM product_categories")).map((r) => [r.name, r.id]),
    );

    await expect(deleteCategory(actor, ids.Men)).rejects.toMatchObject({ code: "in_use", productCount: 1 });
    await expect(deleteCategory(actor, ids.Fashion)).rejects.toMatchObject({ code: "has_subcategories" });
    await deleteCategory(actor, ids.Women);
    const toys = await createCategory(actor, { name: "Toys", parentId: null });
    await deleteCategory(actor, toys);
    await expect(deleteCategory(actor, toys)).rejects.toMatchObject({ code: "not_found" });
    expect((await getCategoryLists()).subCategories.Fashion).toEqual(["Footwear", "Kids", "Men"]);
    expect(await auditActions()).toEqual(["category.deleted", "category.created", "category.deleted"]);
  });

  it("finds products in unlisted categories and moves them to a listed one", async () => {
    const { id } = await shop();
    await product(id, "Fashion", "Men");
    // Older data, from before categories were checked.
    await query("UPDATE products SET category = 'Home', sub_category = 'Decor'");
    await product(id, "Fashion", "Women");

    expect(await listUnlistedCategoryPairs()).toEqual([{ category: "Home", subCategory: "Decor", productCount: 1 }]);
    const tree = await listCategoriesForAdmin();
    expect(tree.find((c) => c.name === "Fashion")).toMatchObject({
      productCount: 1,
      subcategories: [
        { name: "Footwear", productCount: 0 },
        { name: "Kids", productCount: 0 },
        { name: "Men", productCount: 0 },
        { name: "Women", productCount: 1 },
      ],
    });

    const [women] = await query<{ id: string }>("SELECT id FROM product_categories WHERE name = 'Women'");
    expect(await moveCategoryProducts(actor, { category: "Home", subCategory: "Decor" }, women.id)).toBe(1);
    expect(await listUnlistedCategoryPairs()).toEqual([]);
    expect(await productCategories()).toEqual(["Fashion/Women", "Fashion/Women"]);
    expect(await auditActions()).toEqual(["category.products_moved"]);
  });
});
