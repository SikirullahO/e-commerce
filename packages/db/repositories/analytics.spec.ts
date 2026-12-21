import { randomUUID } from "node:crypto";
import { closePool, resetTables } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import {
  AnalyticsAction,
  applyAnalyticsEvent,
  findProductAnalytics,
  listRecentUserActions,
  MAX_ACTIONS_PER_USER,
} from "./analytics";

beforeEach(resetTables);
afterAll(closePool);

const setup = async () => {
  const user = await createUser({ name: "Buyer", email: "buyer@example.com", passwordHash: null });
  const seller = await createSeller({
    name: "S",
    email: "s@example.com",
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  const shop = await createShop({
    sellerId: seller.id,
    name: "Shop",
    bio: "b",
    category: "Fashion",
    address: "Lagos",
    openingHours: "9-5",
  });
  const product = await createProduct({
    shopId: shop.id,
    title: "Mug",
    slug: "mug",
    category: "Home & Kitchen",
    subCategory: "Decor",
    shortDescription: "A mug",
    detailedDescription: "",
    tags: ["mug"],
    colors: [],
    sizes: [],
    customSpecifications: [],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: 100000,
    salePriceMinor: 100000,
    stock: 1,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  return { user, shop, product };
};

const eventFor = (
  ctx: Awaited<ReturnType<typeof setup>>,
  action: AnalyticsAction,
  eventId: string = randomUUID(),
) => ({
  eventId,
  userId: ctx.user.id,
  action,
  productId: ctx.product.id,
  shopId: ctx.shop.id,
  country: "Nigeria",
  city: "Lagos",
  device: "Desktop",
  occurredAt: new Date(),
});

describe("applyAnalyticsEvent", () => {
  it("applies an event once even when it is delivered twice", async () => {
    const ctx = await setup();
    const event = eventFor(ctx, "product_view");

    expect(await applyAnalyticsEvent(event)).toBe(true);
    expect(await applyAnalyticsEvent(event)).toBe(false);

    expect((await findProductAnalytics(ctx.product.id))?.views).toBe(1);
  });

  it("applies an event once when duplicates arrive concurrently", async () => {
    const ctx = await setup();
    const event = eventFor(ctx, "add_to_cart");

    const results = await Promise.all([
      applyAnalyticsEvent(event),
      applyAnalyticsEvent(event),
      applyAnalyticsEvent(event),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await findProductAnalytics(ctx.product.id))?.cartAdds).toBe(1);
  });

  it("never lets a counter go below zero", async () => {
    const ctx = await setup();
    await applyAnalyticsEvent(eventFor(ctx, "remove_from_wishlist"));
    await applyAnalyticsEvent(eventFor(ctx, "add_to_wishlist"));
    await applyAnalyticsEvent(eventFor(ctx, "remove_from_wishlist"));
    await applyAnalyticsEvent(eventFor(ctx, "remove_from_wishlist"));

    expect((await findProductAnalytics(ctx.product.id))?.wishlistAdds).toBe(0);
  });

  it("keeps one add per product and removes it on removal", async () => {
    const ctx = await setup();
    await applyAnalyticsEvent(eventFor(ctx, "add_to_cart"));
    await applyAnalyticsEvent(eventFor(ctx, "add_to_cart"));
    expect((await listRecentUserActions(ctx.user.id, 10)).map((a) => a.action)).toEqual([
      "add_to_cart",
    ]);

    await applyAnalyticsEvent(eventFor(ctx, "remove_from_cart"));
    expect(await listRecentUserActions(ctx.user.id, 10)).toEqual([]);
  });

  it(`caps each buyer's history at ${MAX_ACTIONS_PER_USER} actions`, async () => {
    const ctx = await setup();
    for (let i = 0; i < MAX_ACTIONS_PER_USER + 5; i++) {
      await applyAnalyticsEvent(eventFor(ctx, "product_view"));
    }
    const [{ count }] = await query<{ count: number }>(
      "SELECT count(*)::int AS count FROM user_actions WHERE user_id = $1",
      [ctx.user.id],
    );
    expect(count).toBe(MAX_ACTIONS_PER_USER);
  }, 60_000);

  it("rolls back completely on failure so the event can be retried", async () => {
    const ctx = await setup();
    const event = { ...eventFor(ctx, "product_view"), productId: randomUUID() };

    await expect(applyAnalyticsEvent(event)).rejects.toThrow();

    const [{ count }] = await query<{ count: number }>(
      "SELECT count(*)::int AS count FROM processed_events WHERE event_id = $1",
      [event.eventId],
    );
    expect(count).toBe(0);
    expect(await listRecentUserActions(ctx.user.id, 10)).toEqual([]);
  });
});
