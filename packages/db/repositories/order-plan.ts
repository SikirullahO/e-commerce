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

import { percentageOf } from "../../utils/money";
import type { DeliveryQuote, DeliveryZone } from "../../utils/shipping";

export type PaymentMethod = "online" | "cash_on_delivery";

/** A seller's discount code, resolved for checkout. */
export interface PlanCoupon {
  id: string;
  code: string;
  /** The shop of the seller who owns the code. */
  shopId: string;
  /** Products the seller attached the code to. */
  productIds: string[];
  discountType: "percentage" | "flat";
  percentOff: number | null;
  amountOffMinor: number | null;
  currency: string | null;
}

export interface PlanOptions {
  paymentMethod: PaymentMethod;
  /**
   * Delivery to the chosen address: each shop's own quote, or the flat fee
   * (minor units) for shops without prices of their own. Null before an
   * address is chosen: nothing is charged for delivery, and the plan says
   * so (deliveryKnown false).
   */
  delivery: { flatMinor: number; quotes: Map<string, DeliveryQuote> } | null;
  /** Platform commission in basis points (100 = 1%). */
  commissionBps: number;
  coupon?: PlanCoupon | null;
}

export interface ShopOrderPlan {
  shopId: string;
  lines: (PlanLine & { lineTotalMinor: number })[];
  subtotalMinor: number;
  shippingMinor: number;
  /** Which of the shop's prices applied; null for the flat fee. */
  deliveryZone: DeliveryZone | null;
  discountMinor: number;
  totalMinor: number;
  commissionMinor: number;
  sellerPayoutMinor: number;
  discountCodeId: string | null;
}

export interface OrderPlan {
  currency: string;
  shopOrders: ShopOrderPlan[];
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
  discountCodeId: string | null;
  discountCode: string | null;
  /** False when no address was given, so shipping (and the total) leave delivery out. */
  deliveryKnown: boolean;
}

export type CheckoutProblem =
  | { code: "empty_cart" }
  | { code: "unavailable"; productId: string; title: string }
  | { code: "insufficient_stock"; productId: string; title: string; available: number }
  | { code: "mixed_currency" }
  | { code: "cash_on_delivery_unavailable"; productId: string; title: string }
  | { code: "invalid_coupon" }
  | { code: "coupon_not_applicable" }
  | { code: "total_changed" }
  | {
      code: "not_delivered";
      productId: string;
      title: string;
      reason: "outside_nigeria" | "unknown_state" | "zone_not_served";
    };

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

/**
 * Discount on the coupon's eligible lines, in minor units: a percentage
 * rounded half up, or a flat amount capped at the eligible subtotal.
 */
export const couponDiscountFor = (
  coupon: PlanCoupon,
  eligibleSubtotalMinor: number,
  currency: string,
): number => {
  if (eligibleSubtotalMinor <= 0) return 0;
  if (coupon.discountType === "percentage") {
    return percentageOf(eligibleSubtotalMinor, coupon.percentOff ?? 0);
  }
  if (coupon.currency !== currency) return 0;
  return Math.min(coupon.amountOffMinor ?? 0, eligibleSubtotalMinor);
};

/** Builds the order, one shop order per seller. Throws CheckoutError. */
export const planOrder = (lines: PlanLine[], options: PlanOptions): OrderPlan => {
  const problems = findCheckoutProblems(lines, options.paymentMethod);
  if (problems.length > 0) throw new CheckoutError(problems);

  const byShop = new Map<string, PlanLine[]>();
  for (const line of lines) {
    byShop.set(line.shopId, [...(byShop.get(line.shopId) ?? []), line]);
  }

  // Every shop must deliver to the address; report each one that does not.
  const notDelivered: CheckoutProblem[] = [];
  for (const [shopId, shopLines] of byShop) {
    const quote = options.delivery?.quotes.get(shopId);
    if (quote && !quote.delivers) {
      notDelivered.push({ code: "not_delivered", productId: shopLines[0].productId, title: shopLines[0].title, reason: quote.reason });
    }
  }
  if (notDelivered.length > 0) throw new CheckoutError(notDelivered);

  const shopOrders = [...byShop.entries()].map(([shopId, shopLines]): ShopOrderPlan => {
    const planned = shopLines.map((line) => ({
      ...line,
      lineTotalMinor: line.unitPriceMinor * line.quantity,
    }));
    const subtotalMinor = planned.reduce((sum, line) => sum + line.lineTotalMinor, 0);
    const quote = options.delivery?.quotes.get(shopId);
    const shippingMinor = !options.delivery ? 0 : quote?.delivers ? quote.feeMinor : options.delivery.flatMinor;
    const deliveryZone = quote?.delivers ? quote.zone : null;

    const coupon = options.coupon?.shopId === shopId ? options.coupon : null;
    const eligibleSubtotalMinor = coupon
      ? planned
          .filter((line) => coupon.productIds.includes(line.productId))
          .reduce((sum, line) => sum + line.lineTotalMinor, 0)
      : 0;
    const discountMinor = coupon
      ? couponDiscountFor(coupon, eligibleSubtotalMinor, planned[0].currency)
      : 0;
    const totalMinor = subtotalMinor + shippingMinor - discountMinor;
    // Commission applies to the goods, not to shipping.
    const commissionMinor = commissionFor(subtotalMinor - discountMinor, options.commissionBps);
    return {
      shopId,
      lines: planned,
      subtotalMinor,
      shippingMinor,
      deliveryZone,
      discountMinor,
      totalMinor,
      commissionMinor,
      sellerPayoutMinor: totalMinor - commissionMinor,
      discountCodeId: discountMinor > 0 && coupon ? coupon.id : null,
    };
  });

  const couponUsed = shopOrders.some((shopOrder) => shopOrder.discountCodeId !== null);
  if (options.coupon && !couponUsed) {
    throw new CheckoutError([{ code: "coupon_not_applicable" }]);
  }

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
    discountCodeId: couponUsed ? options.coupon!.id : null,
    discountCode: couponUsed ? options.coupon!.code : null,
    deliveryKnown: options.delivery !== null,
  };
};
