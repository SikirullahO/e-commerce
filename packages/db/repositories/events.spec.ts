import { closePool, resetTables, verifySeller } from "../test/helpers";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { browseLiveProducts, createProduct } from "./products";
import { addToCart, getCart } from "./cart";
import { createUserAddress } from "./addresses";
import { placeOrder } from "./orders";
import { endProductEvent, listShopEvents, setProductEvent } from "./events";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;
const HOUR = 60 * 60 * 1000;

const setup = async () => {
  n += 1;
  const seller = await createSeller({
    name: "S",
    email: `event-seller${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  await verifySeller(seller.id);
  const shop = await createShop({
    sellerId: seller.id,
    name: `Event Shop ${n}`,
    bio: "b",
    category: "c",
    address: "a",
    openingHours: "o",
  });
  const product = await createProduct({
    shopId: shop.id,
    title: "Item",
    slug: `event-item-${n}`,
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
    regularPriceMinor: 1_200_000,
    salePriceMinor: 1_000_000,
    stock: 5,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  return { shop, product };
};

const browse = async (offersOnly: boolean) =>
  (
    await browseLiveProducts({ currency: "NGN", sort: "latest", limit: 50, offset: 0, offersOnly })
  ).items;

describe("events", () => {
  it("charges the event price only while the event runs", async () => {
    const { shop, product } = await setup();
    const now = Date.now();
    expect(
      await setProductEvent(shop.id, product.id, {
        offerPriceMinor: 800_000,
        currency: "NGN",
        startsAt: new Date(now - HOUR),
        endsAt: new Date(now + HOUR),
      }),
    ).toBe("saved");

    const [listed] = await browse(true);
    expect(listed).toMatchObject({ id: product.id, salePriceMinor: 800_000 });

    // Cart and checkout use the same price.
    const buyer = await createUser({ name: "B", email: `event-buyer${n}@example.com`, passwordHash: null });
    await addToCart(buyer.id, product.id, 1);
    expect((await getCart(buyer.id))[0].unitPriceMinor).toBe(800_000);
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
    const { order } = await placeOrder({
      userId: buyer.id,
      idempotencyKey: `event-key-${n}`,
      paymentMethod: "cash_on_delivery",
      address: address!,
      shippingPerShopMinor: 0,
      commissionBps: 0,
      reservationMinutes: 30,
    });
    expect(order.subtotalMinor).toBe(800_000);

    // Ending it restores the normal price and removes it from offers.
    expect(await endProductEvent(shop.id, product.id)).toBe(true);
    expect(await browse(true)).toHaveLength(0);
    expect((await browse(false))[0].salePriceMinor).toBe(1_000_000);
    const [ended] = await listShopEvents(shop.id);
    expect(ended.endsAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("keeps the normal price before an event starts, and ending it early removes it", async () => {
    const { shop, product } = await setup();
    const now = Date.now();
    await setProductEvent(shop.id, product.id, {
      offerPriceMinor: 800_000,
      currency: "NGN",
      startsAt: new Date(now + HOUR),
      endsAt: new Date(now + 2 * HOUR),
    });
    expect((await browse(false))[0].salePriceMinor).toBe(1_000_000);
    expect(await browse(true)).toHaveLength(0);
    expect(await listShopEvents(shop.id)).toHaveLength(1);

    expect(await endProductEvent(shop.id, product.id)).toBe(true);
    expect(await listShopEvents(shop.id)).toHaveLength(0);
    expect(await endProductEvent(shop.id, product.id)).toBe(false);
  });

  it("refuses an offer price in a different currency from the product", async () => {
    const { shop, product } = await setup();
    const window = { startsAt: new Date(), endsAt: new Date(Date.now() + HOUR) };
    expect(
      await setProductEvent(shop.id, product.id, { ...window, offerPriceMinor: 500, currency: "USD" }),
    ).toBe("wrong_currency");
  });

  it("only lowers prices and only on the shop's own products", async () => {
    const { shop, product } = await setup();
    const other = await setup();
    const window = { startsAt: new Date(), endsAt: new Date(Date.now() + HOUR), currency: "NGN" };
    expect(
      await setProductEvent(shop.id, product.id, { ...window, offerPriceMinor: 1_000_000 }),
    ).toBe("price_not_lower");
    expect(
      await setProductEvent(other.shop.id, product.id, { ...window, offerPriceMinor: 500_000 }),
    ).toBe("not_found");
    expect(await endProductEvent(other.shop.id, product.id)).toBe(false);
  });
});
