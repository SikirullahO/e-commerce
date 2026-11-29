import { closePool, resetTables, verifySeller } from "../test/helpers";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct, softDeleteShopProduct } from "./products";
import {
  addToCart,
  CartLimitError,
  clearCart,
  getCart,
  MAX_CART_LINES,
  MAX_LINE_QUANTITY,
  mergeGuestCart,
  ProductUnavailableError,
  removeCartLine,
  setCartLineQuantity,
} from "./cart";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;
const setup = async () => {
  const buyer = await createUser({ name: "B", email: "b@example.com", passwordHash: null });
  const seller = await createSeller({
    name: "S",
    email: "s@example.com",
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  const shop = await createShop({
    sellerId: seller.id,
    name: "Shop",
    bio: "b",
    category: "c",
    address: "a",
    openingHours: "o",
  });
  const product = (overrides: { stock?: number; status?: "Active" | "Draft" } = {}) => {
    n += 1;
    return createProduct({
      shopId: shop.id,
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
      regularPriceMinor: 250000,
      salePriceMinor: 199999,
      stock: overrides.stock ?? 5,
      cashOnDelivery: true,
      status: overrides.status ?? "Active",
      images: [{ fileId: `f-${n}`, url: `https://x/${n}.jpg` }],
      discountCodeIds: [],
    });
  };
  return { buyer, shop, product };
};

describe("cart", () => {
  it("returns lines with live price, image and shop", async () => {
    const { buyer, shop, product } = await setup();
    const item = await product();
    await addToCart(buyer.id, item.id, 2, { selectedSize: "M" });

    const [line] = await getCart(buyer.id);
    expect(line).toMatchObject({
      productId: item.id,
      quantity: 2,
      selectedSize: "M",
      selectedColor: null,
      unitPriceMinor: 199999,
      currency: "NGN",
      shopId: shop.id,
      imageUrl: item.images[0].url,
      available: true,
    });
  });

  it("merges repeated adds of the same option and caps the quantity", async () => {
    const { buyer, product } = await setup();
    const item = await product();
    await addToCart(buyer.id, item.id, 60);
    await addToCart(buyer.id, item.id, 60);
    await addToCart(buyer.id, item.id, 1, { selectedSize: "L" });

    const lines = await getCart(buyer.id);
    expect(lines.map((l) => l.quantity)).toEqual([MAX_LINE_QUANTITY, 1]);
  });

  it("merges concurrent adds of the same line", async () => {
    const { buyer, product } = await setup();
    const item = await product();
    await Promise.all([1, 2, 3].map(() => addToCart(buyer.id, item.id, 1)));
    const lines = await getCart(buyer.id);
    expect(lines).toHaveLength(1);
    expect(lines[0].quantity).toBe(3);
  });

  it("refuses unavailable products and flags lines that became unavailable", async () => {
    const { buyer, shop, product } = await setup();
    const draft = await product({ status: "Draft" });
    await expect(addToCart(buyer.id, draft.id, 1)).rejects.toBeInstanceOf(
      ProductUnavailableError,
    );

    const item = await product();
    await addToCart(buyer.id, item.id, 1);
    await softDeleteShopProduct(item.id, shop.id, new Date(Date.now() + 60_000));
    expect((await getCart(buyer.id))[0].available).toBe(false);
  });

  it("only changes lines in the buyer's own cart", async () => {
    const { buyer, product } = await setup();
    const other = await createUser({ name: "O", email: "o@example.com", passwordHash: null });
    const item = await product();
    await addToCart(buyer.id, item.id, 1);
    const [line] = await getCart(buyer.id);

    expect(await setCartLineQuantity(other.id, line.id, 5)).toBe(false);
    expect(await removeCartLine(other.id, line.id)).toBe(false);
    expect(await setCartLineQuantity(buyer.id, line.id, 4)).toBe(true);
    expect((await getCart(buyer.id))[0].quantity).toBe(4);
    expect(await removeCartLine(buyer.id, line.id)).toBe(true);
    expect(await getCart(buyer.id)).toEqual([]);
  });

  it("merges a guest cart, skipping unavailable products", async () => {
    const { buyer, product } = await setup();
    const item = await product();
    const draft = await product({ status: "Draft" });
    await addToCart(buyer.id, item.id, 1);

    await mergeGuestCart(buyer.id, [
      { productId: item.id, quantity: 2 },
      { productId: draft.id, quantity: 1 },
    ]);

    const lines = await getCart(buyer.id);
    expect(lines).toHaveLength(1);
    expect(lines[0].quantity).toBe(3);
  });

  it(`limits a cart to ${MAX_CART_LINES} different items`, async () => {
    const { buyer, product } = await setup();
    const item = await product();
    for (let i = 0; i < MAX_CART_LINES; i++) {
      await addToCart(buyer.id, item.id, 1, { selectedSize: `S${i}` });
    }
    await expect(addToCart(buyer.id, item.id, 1, { selectedSize: "extra" })).rejects.toBeInstanceOf(
      CartLimitError,
    );
    // Adding to an existing line is still allowed.
    await addToCart(buyer.id, item.id, 1, { selectedSize: "S0" });

    await clearCart(buyer.id);
    expect(await getCart(buyer.id)).toEqual([]);
  }, 60_000);
});
