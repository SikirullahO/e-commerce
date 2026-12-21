import type { ShopOrder } from "apps/user-ui/src/api/commerce";
import { buildTracking } from "./tracking";

const shopOrder = (
  status: ShopOrder["status"],
  history: [ShopOrder["status"], string][],
): ShopOrder => ({
  id: "so-1",
  shopId: "shop-1",
  shopName: "Shop",
  status,
  subtotal: 0,
  shipping: 0,
  discount: 0,
  total: 0,
  items: [],
  statusHistory: history.map(([s, at]) => ({ status: s, at })),
});

const ORDERED = "2026-11-01T09:00:00.000Z";

describe("buildTracking", () => {
  it("marks only Ordered for a new order", () => {
    const tracking = buildTracking(shopOrder("processing", [["processing", ORDERED]]), ORDERED);
    expect(tracking.cancelled).toBe(false);
    expect(tracking.steps.map((s) => [s.key, s.done, s.current])).toEqual([
      ["ordered", true, true],
      ["packed", false, false],
      ["shipped", false, false],
      ["out_for_delivery", false, false],
      ["delivered", false, false],
    ]);
    expect(tracking.steps[0].at).toBe(ORDERED);
  });

  it("dates each step reached from the status history", () => {
    const tracking = buildTracking(
      shopOrder("shipped", [
        ["processing", ORDERED],
        ["packed", "2026-11-01T12:00:00.000Z"],
        ["shipped", "2026-11-02T08:00:00.000Z"],
      ]),
      ORDERED,
    );
    expect(tracking.steps.filter((s) => s.done).map((s) => s.key)).toEqual([
      "ordered",
      "packed",
      "shipped",
    ]);
    expect(tracking.steps.find((s) => s.current)?.key).toBe("shipped");
    expect(tracking.steps[1].at).toBe("2026-11-01T12:00:00.000Z");
    expect(tracking.steps[3].at).toBeNull();
  });

  it("leaves a step undated when its time was not recorded", () => {
    // Orders placed before tracking existed only know their current status.
    const tracking = buildTracking(
      shopOrder("shipped", [["shipped", "2026-11-02T08:00:00.000Z"]]),
      ORDERED,
    );
    expect(tracking.steps[1]).toMatchObject({ key: "packed", done: true, at: null });
    expect(tracking.steps[2].at).toBe("2026-11-02T08:00:00.000Z");
  });

  it("keeps the steps reached before a cancellation", () => {
    const tracking = buildTracking(
      shopOrder("cancelled", [
        ["processing", ORDERED],
        ["packed", "2026-11-01T12:00:00.000Z"],
        ["cancelled", "2026-11-01T13:00:00.000Z"],
      ]),
      ORDERED,
    );
    expect(tracking).toMatchObject({ cancelled: true, cancelledAt: "2026-11-01T13:00:00.000Z" });
    expect(tracking.steps.filter((s) => s.done).map((s) => s.key)).toEqual(["ordered", "packed"]);
    expect(tracking.steps.some((s) => s.current)).toBe(false);
  });

  it("treats an order awaiting payment as just ordered", () => {
    const tracking = buildTracking(
      shopOrder("awaiting_payment", [["awaiting_payment", ORDERED]]),
      ORDERED,
    );
    expect(tracking.steps.filter((s) => s.done)).toHaveLength(1);
  });
});
