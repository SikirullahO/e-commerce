/**
 * Pure checkout calculations: grouping cart lines by shop and computing every
 * amount in integer minor units. Kept free of database access so the money
 * logic can be tested directly.
 */

export interface PlanLine {
  productId: string;
  shopId: string;
  title: string;
  slug: string;
  imageUrl: string | null;
  selectedColor: string | null;
  selectedSize: string | null;
  quantity: number;
  unitPriceMinor: number;
  currency: string;
  stock: number;
  available: boolean;
  cashOnDelivery: boolean;
}

export type PaymentMethod = "online" | "cash_on_delivery";

export interface PlanOptions {
  paymentMethod: PaymentMethod;
  /** Shipping fee per shop order, in minor units. */
  shippingPerShopMinor: number;
  /** Platform commission in basis points (100 = 1%). */
  commissionBps: number;
}

export interface ShopOrderPlan {
  shopId: string;
  lines: (PlanLine & { lineTotalMinor: number })[];
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
  commissionMinor: number;
  sellerPayoutMinor: number;
}

export interface OrderPlan {
  currency: string;
  shopOrders: ShopOrderPlan[];
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
}

export type CheckoutProblem =
  | { code: "empty_cart" }
  | { code: "unavailable"; productId: string; title: string }
  | { code: "insufficient_stock"; productId: string; title: string; available: number }
  | { code: "mixed_currency" }
  | { code: "cash_on_delivery_unavailable"; productId: string; title: string };

export class CheckoutError extends Error {
  constructor(public readonly problems: CheckoutProblem[]) {
    super("The cart cannot be checked out");
  }
}

/** Commission rounded half up to the nearest minor unit. */
export const commissionFor = (amountMinor: number, commissionBps: number): number =>
  Number((BigInt(amountMinor) * BigInt(commissionBps) + 5000n) / 10000n);

export const findCheckoutProblems = (
  lines: PlanLine[],
  paymentMethod: PaymentMethod,
): CheckoutProblem[] => {
  if (lines.length === 0) return [{ code: "empty_cart" }];

  const problems: CheckoutProblem[] = [];
  // Several lines can be the same product in different options.
  const requested = new Map<string, number>();
  for (const line of lines) {
    requested.set(line.productId, (requested.get(line.productId) ?? 0) + line.quantity);
  }

  const reported = new Set<string>();
  for (const line of lines) {
    if (reported.has(line.productId)) continue;
    if (!line.available) {
      problems.push({ code: "unavailable", productId: line.productId, title: line.title });
      reported.add(line.productId);
    } else if ((requested.get(line.productId) ?? 0) > line.stock) {
      problems.push({
        code: "insufficient_stock",
        productId: line.productId,
        title: line.title,
        available: line.stock,
      });
      reported.add(line.productId);
    } else if (paymentMethod === "cash_on_delivery" && !line.cashOnDelivery) {
      problems.push({
        code: "cash_on_delivery_unavailable",
        productId: line.productId,
        title: line.title,
      });
      reported.add(line.productId);
    }
  }

  if (new Set(lines.map((line) => line.currency)).size > 1) {
    problems.push({ code: "mixed_currency" });
  }
  return problems;
};

/** Builds the order, one shop order per seller. Throws CheckoutError. */
export const planOrder = (lines: PlanLine[], options: PlanOptions): OrderPlan => {
  const problems = findCheckoutProblems(lines, options.paymentMethod);
  if (problems.length > 0) throw new CheckoutError(problems);

  const byShop = new Map<string, PlanLine[]>();
  for (const line of lines) {
    byShop.set(line.shopId, [...(byShop.get(line.shopId) ?? []), line]);
  }

  const shopOrders = [...byShop.entries()].map(([shopId, shopLines]): ShopOrderPlan => {
    const planned = shopLines.map((line) => ({
      ...line,
      lineTotalMinor: line.unitPriceMinor * line.quantity,
    }));
    const subtotalMinor = planned.reduce((sum, line) => sum + line.lineTotalMinor, 0);
    const shippingMinor = options.shippingPerShopMinor;
    const discountMinor = 0;
    const totalMinor = subtotalMinor + shippingMinor - discountMinor;
    // Commission applies to the goods, not to shipping.
    const commissionMinor = commissionFor(subtotalMinor - discountMinor, options.commissionBps);
    return {
      shopId,
      lines: planned,
      subtotalMinor,
      shippingMinor,
      discountMinor,
      totalMinor,
      commissionMinor,
      sellerPayoutMinor: totalMinor - commissionMinor,
    };
  });

  const sum = (pick: (s: ShopOrderPlan) => number) =>
    shopOrders.reduce((total, shopOrder) => total + pick(shopOrder), 0);

  const totalMinor = sum((s) => s.totalMinor);
  if (!Number.isSafeInteger(totalMinor)) {
    throw new RangeError("Order total is too large");
  }

  return {
    currency: lines[0].currency,
    shopOrders,
    subtotalMinor: sum((s) => s.subtotalMinor),
    shippingMinor: sum((s) => s.shippingMinor),
    discountMinor: sum((s) => s.discountMinor),
    totalMinor,
  };
};
