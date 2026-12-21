import type { CartLine } from "@packages/db/repositories/cart";
import { summarizeCart, toApiCart } from "./cart-summary";

const line = (overrides: Partial<CartLine> = {}): CartLine => ({
  id: "l1",
  productId: "p1",
  quantity: 1,
  selectedColor: null,
  selectedSize: null,
  title: "Item",
  slug: "item",
  imageUrl: null,
  shopId: "s1",
  shopName: "Shop",
  currency: "NGN",
  unitPriceMinor: 1999,
  stock: 10,
  available: true,
  ...overrides,
});

describe("summarizeCart", () => {
  it("adds line totals in minor units without floating point error", () => {
    // 3 x 19.99 + 7 x 0.10 = 60.67 exactly.
    const summary = summarizeCart([
      line({ quantity: 3, unitPriceMinor: 1999 }),
      line({ id: "l2", quantity: 7, unitPriceMinor: 10 }),
    ]);
    expect(summary.subtotalsMinor).toEqual({ NGN: 6067 });
    expect(summary.itemCount).toBe(10);
    expect(summary.canCheckout).toBe(true);
    expect(toApiCart(summary).subtotals).toEqual([{ currency: "NGN", amount: 60.67 }]);
  });

  it("excludes and flags lines that cannot be bought", () => {
    const summary = summarizeCart([
      line({ id: "ok", quantity: 2 }),
      line({ id: "gone", available: false }),
      line({ id: "short", quantity: 5, stock: 3 }),
    ]);
    expect(summary.lines.map((l) => l.problem)).toEqual([
      null,
      "unavailable",
      "insufficient_stock",
    ]);
    expect(summary.subtotalsMinor).toEqual({ NGN: 3998 });
    expect(summary.canCheckout).toBe(false);
  });

  it("cannot check out an empty cart or mixed currencies", () => {
    expect(summarizeCart([]).canCheckout).toBe(false);
    expect(
      summarizeCart([line(), line({ id: "usd", currency: "USD" })]).canCheckout,
    ).toBe(false);
  });
});
