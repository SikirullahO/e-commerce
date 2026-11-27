import { parseUserEvent, UserEvent } from "@packages/utils/kafka/events";

const USER_ID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
const PRODUCT_ID = "4a3c9d2f-0b5e-4f70-9c8b-2d3e4f5a6b7c";
const SHOP_ID = "5b4dae30-1c6f-4081-ad9c-3e4f5a6b7c8d";

const event = (overrides: Partial<UserEvent> = {}): UserEvent => ({
  eventId: "evt-1",
  userId: USER_ID,
  action: "add_to_cart",
  productId: PRODUCT_ID,
  shopId: SHOP_ID,
  occurredAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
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
