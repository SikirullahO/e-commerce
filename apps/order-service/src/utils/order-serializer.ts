import type { Order, ShopOrder } from "@packages/db/repositories/orders";
import type { CheckoutProblem } from "@packages/db/repositories/order-plan";
import { fromMinorUnits } from "@packages/utils/money";

const money = (minor: number, currency: string) => fromMinorUnits(minor, currency);

const toApiShopOrder = (shopOrder: ShopOrder, currency: string) => ({
  id: shopOrder.id,
  shopId: shopOrder.shopId,
  shopName: shopOrder.shopName,
  status: shopOrder.status,
  subtotal: money(shopOrder.subtotalMinor, currency),
  shipping: money(shopOrder.shippingMinor, currency),
  discount: money(shopOrder.discountMinor, currency),
  total: money(shopOrder.totalMinor, currency),
  items: shopOrder.items.map((item) => ({
    id: item.id,
    productId: item.productId,
    title: item.title,
    slug: item.slug,
    image: item.imageUrl,
    selectedOptions: { color: item.selectedColor, size: item.selectedSize },
    quantity: item.quantity,
    unitPrice: money(item.unitPriceMinor, currency),
    lineTotal: money(item.lineTotalMinor, currency),
    productAvailable: item.productLive,
  })),
  statusHistory: shopOrder.statusHistory,
});

/** Buyer-facing order. Commission and payout figures are not exposed. */
export const toApiOrder = (order: Order) => ({
  id: order.id,
  orderNumber: order.orderNumber,
  status: order.status,
  paymentMethod: order.paymentMethod,
  currency: order.currency,
  subtotal: money(order.subtotalMinor, order.currency),
  shipping: money(order.shippingMinor, order.currency),
  discount: money(order.discountMinor, order.currency),
  total: money(order.totalMinor, order.currency),
  discountCode: order.discountCode,
  shippingAddress: order.shippingAddress,
  reservedUntil: order.reservedUntil,
  paidAt: order.paidAt,
  cancelledAt: order.cancelledAt,
  createdAt: order.createdAt,
  shopOrders: order.shopOrders.map((so) => toApiShopOrder(so, order.currency)),
});

const PROBLEM_MESSAGES: Record<CheckoutProblem["code"], string> = {
  empty_cart: "Your cart is empty.",
  unavailable: "is no longer available.",
  insufficient_stock: "does not have enough stock.",
  mixed_currency: "Items priced in different currencies must be ordered separately.",
  cash_on_delivery_unavailable: "cannot be paid for on delivery.",
  invalid_coupon: "This discount code is not valid or has expired.",
  coupon_not_applicable: "This discount code does not apply to any item in your cart.",
  not_delivered: "cannot be delivered to this address.",
  total_changed: "Prices or delivery fees changed since you opened checkout. Check the new total, then place your order again.",
};

const NOT_DELIVERED: Record<string, string> = {
  outside_nigeria: "Shops on Ebuy deliver within Nigeria only.",
  unknown_state:
    "The address's state is not one we recognise. Add a new address and choose its state from the list, or edit this one under Account > Shipping addresses.",
  zone_not_served: "Its shop does not deliver to this state.",
};

/** Human-readable explanations for checkout problems. */
export const describeCheckoutProblems = (problems: CheckoutProblem[]) =>
  problems.map((problem) => ({
    ...problem,
    message:
      problem.code === "not_delivered"
        ? `${problem.title} ${PROBLEM_MESSAGES.not_delivered} ${NOT_DELIVERED[problem.reason]}`
        : "title" in problem
          ? `${problem.title} ${PROBLEM_MESSAGES[problem.code]}`
          : PROBLEM_MESSAGES[problem.code],
  }));
