import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { closeShop, createShop, finalizeClosedShops, restoreShop, setLowStockThreshold } from "./shops";
import { browseLiveProducts, createProduct } from "./products";
import { addToCart, getCart, ProductUnavailableError } from "./cart";
import { createUserAddress } from "./addresses";
import { advanceShopOrder, placeOrder } from "./orders";
import { findPublicShop, findShopForOwner, listPublicShops } from "./shop-directory";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const setup = async () => {
  n += 1;
  const seller = await createSeller({
    name: "S",
    email: `close-seller${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  const shop = await createShop({
    sellerId: seller.id,
    name: `Closing Shop ${n}`,
    bio: "b",
    category: "c",
    address: "a",
    openingHours: "o",
  });
  const product = await createProduct({
    shopId: shop.id,
    title: "Item",
    slug: `close-item-${n}`,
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
    stock: 5,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  const buyer = await createUser({ name: "B", email: `close-buyer${n}@example.com`, passwordHash: null });
  return { shop, product, buyer };
};

const browseIds = async () =>
  (await browseLiveProducts({ currency: "NGN", sort: "latest", limit: 50, offset: 0 })).items.map(
    (p) => p.id,
  );

describe("closing a shop", () => {
  it("hides the shop and its products from buyers, and restores them", async () => {
    const { shop, product, buyer } = await setup();
    await addToCart(buyer.id, product.id, 1);

    const closed = await closeShop(shop.id, 30);
    expect(closed.status).toBe("closed");
    expect(await findPublicShop(shop.id)).toBeNull();
    expect((await listPublicShops({ sort: "newest", limit: 10, offset: 0 })).total).toBe(0);
    expect(await browseIds()).not.toContain(product.id);
    expect((await getCart(buyer.id))[0].available).toBe(false);
    await expect(addToCart(buyer.id, product.id, 1)).rejects.toBeInstanceOf(ProductUnavailableError);
    // The seller still sees their own shop.
    expect(await findShopForOwner(shop.id)).not.toBeNull();

    expect((await closeShop(shop.id, 30)).status).toBe("already_closed");
    expect((await restoreShop(shop.id)).status).toBe("restored");
    expect(await findPublicShop(shop.id)).not.toBeNull();
    expect(await browseIds()).toContain(product.id);
    expect((await restoreShop(shop.id)).status).toBe("not_closed");
  });

  it("is refused while an order still has to be delivered", async () => {
    const { shop, product, buyer } = await setup();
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
    await addToCart(buyer.id, product.id, 1);
    const { order } = await placeOrder({
      userId: buyer.id,
      idempotencyKey: `close-key-${n}`,
      paymentMethod: "cash_on_delivery",
      address: address!,
      shippingPerShopMinor: 0,
      commissionBps: 500,
      reservationMinutes: 30,
    });

    expect((await closeShop(shop.id, 30)).status).toBe("has_open_orders");
    const part = order.shopOrders[0];
    for (const step of ["packed", "shipped", "out_for_delivery", "delivered"] as const) {
      await advanceShopOrder(part.id, shop.id, step);
    }
    expect((await closeShop(shop.id, 30)).status).toBe("closed");
  });

  it("cannot be undone after the restore window, when its products are removed", async () => {
    const { shop, product } = await setup();
    await closeShop(shop.id, 30);
    expect(await finalizeClosedShops()).toBe(0);

    await query("UPDATE shops SET restore_until = now() - interval '1 minute' WHERE id = $1", [shop.id]);
    expect((await restoreShop(shop.id)).status).toBe("window_passed");
    expect(await finalizeClosedShops()).toBe(1);
    const [row] = await query<{ deleted: boolean; due: boolean }>(
      "SELECT deleted_at IS NOT NULL AS deleted, purge_after <= now() AS due FROM products WHERE id = $1",
      [product.id],
    );
    expect(row).toEqual({ deleted: true, due: true });
    // Running again changes nothing.
    expect(await finalizeClosedShops()).toBe(0);
  });
});

describe("setLowStockThreshold", () => {
  it("stores the threshold and rejects negative values", async () => {
    const { shop } = await setup();
    expect(shop.lowStockThreshold).toBe(10);
    expect((await setLowStockThreshold(shop.id, 3))?.lowStockThreshold).toBe(3);
    await expect(setLowStockThreshold(shop.id, -1)).rejects.toThrow();
  });
});
