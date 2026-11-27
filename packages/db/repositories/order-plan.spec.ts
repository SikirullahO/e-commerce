import {
  CheckoutError,
  commissionFor,
  couponDiscountFor,
  PlanCoupon,
  findCheckoutProblems,
  PlanLine,
  planOrder,
} from "./order-plan";

const line = (overrides: Partial<PlanLine> = {}): PlanLine => ({
  productId: "p1",
  shopId: "s1",
  title: "Item",
  slug: "item",
  imageUrl: null,
  selectedColor: null,
  selectedSize: null,
  quantity: 1,
  unitPriceMinor: 1000,
  currency: "NGN",
  stock: 10,
  available: true,
  cashOnDelivery: true,
  ...overrides,
});

const options = { paymentMethod: "online" as const, shippingPerShopMinor: 150000, commissionBps: 1000 };

describe("commissionFor", () => {
  it("rounds half up to the nearest minor unit", () => {
    expect(commissionFor(10000, 1000)).toBe(1000);
    expect(commissionFor(1005, 1000)).toBe(101); // 100.5 -> 101
    expect(commissionFor(1004, 1000)).toBe(100); // 100.4 -> 100
    expect(commissionFor(1999, 0)).toBe(0);
  });
});

describe("planOrder", () => {
  it("creates one shop order per seller with consistent totals", () => {
    const plan = planOrder(
      [
        line({ productId: "a", shopId: "s1", quantity: 3, unitPriceMinor: 1999 }),
        line({ productId: "b", shopId: "s2", quantity: 1, unitPriceMinor: 500000 }),
        line({ productId: "c", shopId: "s1", quantity: 2, unitPriceMinor: 10 }),
      ],
      options,
    );

    expect(plan.shopOrders.map((s) => s.shopId)).toEqual(["s1", "s2"]);
    const [s1, s2] = plan.shopOrders;
    expect(s1.subtotalMinor).toBe(3 * 1999 + 2 * 10);
    expect(s1.totalMinor).toBe(s1.subtotalMinor + 150000);
    expect(s1.commissionMinor).toBe(commissionFor(s1.subtotalMinor, 1000));
    expect(s1.sellerPayoutMinor).toBe(s1.totalMinor - s1.commissionMinor);
    expect(s2.totalMinor).toBe(650000);

    expect(plan.subtotalMinor).toBe(s1.subtotalMinor + s2.subtotalMinor);
    expect(plan.shippingMinor).toBe(300000);
    expect(plan.totalMinor).toBe(s1.totalMinor + s2.totalMinor);
    expect(plan.currency).toBe("NGN");
  });
});

describe("findCheckoutProblems", () => {
  it("reports an empty cart", () => {
    expect(findCheckoutProblems([], "online")).toEqual([{ code: "empty_cart" }]);
    expect(() => planOrder([], options)).toThrow(CheckoutError);
  });

  it("checks stock against the combined quantity of all options", () => {
    const problems = findCheckoutProblems(
      [
        line({ quantity: 2, selectedSize: "M", stock: 3 }),
        line({ quantity: 2, selectedSize: "L", stock: 3 }),
      ],
      "online",
    );
    expect(problems).toEqual([
      { code: "insufficient_stock", productId: "p1", title: "Item", available: 3 },
    ]);
  });

  it("reports unavailable products, mixed currencies and cash on delivery", () => {
    expect(findCheckoutProblems([line({ available: false })], "online")).toEqual([
      { code: "unavailable", productId: "p1", title: "Item" },
    ]);
    expect(
      findCheckoutProblems([line(), line({ productId: "p2", currency: "USD" })], "online"),
    ).toEqual([{ code: "mixed_currency" }]);
    expect(
      findCheckoutProblems([line({ cashOnDelivery: false })], "cash_on_delivery"),
    ).toEqual([{ code: "cash_on_delivery_unavailable", productId: "p1", title: "Item" }]);
    expect(findCheckoutProblems([line({ cashOnDelivery: false })], "online")).toEqual([]);
  });
});

describe("coupons", () => {
  const coupon = (overrides: Partial<PlanCoupon> = {}): PlanCoupon => ({
    id: "c1",
    code: "SAVE",
    shopId: "s1",
    productIds: ["a"],
    discountType: "percentage",
    percentOff: 12.5,
    amountOffMinor: null,
    currency: null,
    ...overrides,
  });

  it("rounds percentage discounts half up and caps flat ones", () => {
    expect(couponDiscountFor(coupon(), 1999, "NGN")).toBe(250); // 249.875
    const flat = coupon({ discountType: "flat", percentOff: null, amountOffMinor: 50000, currency: "NGN" });
    expect(couponDiscountFor(flat, 30000, "NGN")).toBe(30000);
    expect(couponDiscountFor(flat, 80000, "NGN")).toBe(50000);
    expect(couponDiscountFor(flat, 80000, "USD")).toBe(0);
  });

  it("discounts only the seller's eligible items and charges commission after discount", () => {
    const plan = planOrder(
      [
        line({ productId: "a", shopId: "s1", quantity: 2, unitPriceMinor: 10000 }),
        line({ productId: "b", shopId: "s1", quantity: 1, unitPriceMinor: 5000 }),
        line({ productId: "a2", shopId: "s2", quantity: 1, unitPriceMinor: 10000 }),
      ],
      { ...options, coupon: coupon({ percentOff: 10 }) },
    );
    const [s1, s2] = plan.shopOrders;
    expect(s1.discountMinor).toBe(2000); // 10% of the two "a" items only
    expect(s1.totalMinor).toBe(25000 + 150000 - 2000);
    expect(s1.commissionMinor).toBe(commissionFor(25000 - 2000, 1000));
    expect(s1.discountCodeId).toBe("c1");
    expect(s2.discountMinor).toBe(0);
    expect(plan.discountMinor).toBe(2000);
    expect(plan.discountCode).toBe("SAVE");
  });

  it("rejects a coupon that matches nothing in the cart", () => {
    expect(() =>
      planOrder([line({ productId: "b" })], { ...options, coupon: coupon() }),
    ).toThrow(CheckoutError);
  });
});
