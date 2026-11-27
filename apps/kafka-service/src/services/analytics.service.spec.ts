import { parseUserEvent, UserEvent } from "@packages/utils/kafka/events";
import { applyEventToActions, MAX_TRACKED_ACTIONS } from "./analytics.service";

jest.mock("@packages/libs/prisma", () => ({ prisma: {} }));

const USER_ID = "64b7f0c2a1b2c3d4e5f60718";
const PRODUCT_ID = "64b7f0c2a1b2c3d4e5f60719";
const SHOP_ID = "64b7f0c2a1b2c3d4e5f6071a";

const event = (overrides: Partial<UserEvent> = {}): UserEvent => ({
  eventId: "evt-1",
  userId: USER_ID,
  action: "add_to_cart",
  productId: PRODUCT_ID,
  shopId: SHOP_ID,
  occurredAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

describe("applyEventToActions", () => {
  it("records cart and wishlist adds once per product", () => {
    const once = applyEventToActions([], event());
    const twice = applyEventToActions(once, event({ eventId: "evt-2" }));

    expect(once).toHaveLength(1);
    expect(once[0]).toMatchObject({ action: "add_to_cart", productId: PRODUCT_ID });
    expect(twice).toHaveLength(1);
  });

  it("removes the matching add when an item is removed", () => {
    const added = applyEventToActions(
      applyEventToActions([], event()),
      event({ action: "add_to_wishlist" }),
    );
    const removed = applyEventToActions(added, event({ action: "remove_from_cart" }));

    expect(removed.map((item) => item.action)).toEqual(["add_to_wishlist"]);
  });

  it("always appends product views", () => {
    const views = applyEventToActions(
      applyEventToActions([], event({ action: "product_view" })),
      event({ action: "product_view" }),
    );
    expect(views).toHaveLength(2);
  });

  it("keeps only the most recent actions", () => {
    let actions = applyEventToActions([], event({ action: "product_view" }));
    for (let i = 0; i < MAX_TRACKED_ACTIONS + 10; i++) {
      actions = applyEventToActions(actions, event({ action: "product_view" }));
    }
    expect(actions).toHaveLength(MAX_TRACKED_ACTIONS);
  });
});

describe("parseUserEvent", () => {
  it("accepts a well-formed event", () => {
    expect(parseUserEvent(event())).toMatchObject({
      eventId: "evt-1",
      userId: USER_ID,
      action: "add_to_cart",
    });
  });

  it.each([
    ["non-object", "nope"],
    ["missing eventId", { ...event(), eventId: "" }],
    ["invalid userId", { ...event(), userId: "not-an-id" }],
    ["unknown action", { ...event(), action: "delete_everything" }],
  ])("rejects %s", (_label, payload) => {
    expect(parseUserEvent(payload)).toBeNull();
  });

  it("drops malformed optional ids and truncates long text", () => {
    const parsed = parseUserEvent({
      ...event(),
      productId: "bad",
      city: "x".repeat(500),
    });
    expect(parsed?.productId).toBeUndefined();
    expect(parsed?.city).toHaveLength(120);
  });
});
