import { getCart } from "@packages/db/repositories/cart";
import { listBuyerCases } from "@packages/db/repositories/cases";
import { findUserOrder, findUserOrderByNumber, listUserOrders, Order } from "@packages/db/repositories/orders";
import { findLiveProductsByIds } from "@packages/db/repositories/products";
import { recommendForUser } from "@packages/db/repositories/recommendations";
import { fromMinorUnits } from "@packages/utils/money";
import { Infer, s } from "../schema";
import type { AgentActor, ReadTool } from "../types";

/**
 * The customer's own orders, cart and suggestions. The customer always comes
 * from the session (never from the model), and every lookup is scoped to
 * them in SQL. Delivery addresses and phone numbers are never returned: the
 * agent does not need them to answer.
 */

const customerOf = (actor: AgentActor) => {
  if (actor.role !== "customer") throw new Error("customer tools need a customer");
  return actor.userId;
};

const money = (minor: number, currency: string) => fromMinorUnits(minor, currency);

/** Shop order statuses in plain words, in their usual order. */
const STATUS_TEXT: Record<string, string> = {
  awaiting_payment: "waiting for payment",
  processing: "being prepared by the shop",
  packed: "packed",
  shipped: "shipped",
  out_for_delivery: "out for delivery",
  delivered: "delivered",
  cancelled: "cancelled",
};

const ORDER_STATUS_TEXT: Record<string, string> = {
  pending_payment: "waiting for payment",
  confirmed: "confirmed (pay on delivery)",
  paid: "paid",
  cancelled: "cancelled",
  expired: "expired (not paid in time)",
};

const orderSummary = (order: Order) => ({
  orderId: order.id,
  orderNumber: order.orderNumber,
  placedAt: order.createdAt.toISOString(),
  status: ORDER_STATUS_TEXT[order.status] ?? order.status,
  paymentMethod: order.paymentMethod,
  currency: order.currency,
  total: money(order.totalMinor, order.currency),
  link: `/orders/${order.id}`,
  shops: order.shopOrders.map((shopOrder) => ({
    shop: shopOrder.shopName,
    status: STATUS_TEXT[shopOrder.status] ?? shopOrder.status,
    items: shopOrder.items.map((item) => `${item.quantity} × ${item.title}`),
  })),
});

const ordersInput = s.object({
  limit: s.optional(s.integer({ min: 1, max: 10, description: "How many recent orders (default 5)" })),
});

export const getMyOrdersTool: ReadTool<Infer<typeof ordersInput>> = {
  name: "get_my_orders",
  description: "List the customer's most recent orders with their status and items.",
  parameters: ordersInput,
  roles: ["customer"],
  risk: "read",
  sideEffects: "none",
  async run(input, { actor }) {
    const orders = await listUserOrders(customerOf(actor), { limit: input.limit ?? 5, offset: 0 });
    return { orders: orders.map(orderSummary) };
  },
};

const orderInput = s.object({
  order: s.string({
    min: 1,
    max: 40,
    pattern: /^(EB-\d{1,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    description: "The order number (e.g. EB-000123) or order id",
  }),
});

export const getOrderDetailsTool: ReadTool<Infer<typeof orderInput>> = {
  name: "get_order_details",
  description:
    "One of the customer's orders in detail: status of each shop's part, when each status was reached, delivery cost, and any cancellation or return request.",
  parameters: orderInput,
  roles: ["customer"],
  risk: "read",
  sideEffects: "none",
  async run(input, { actor }) {
    const userId = customerOf(actor);
    const order = /^EB-/i.test(input.order)
      ? await findUserOrderByNumber(input.order.toUpperCase(), userId)
      : await findUserOrder(input.order.toLowerCase(), userId);
    if (!order) return { found: false };
    const cases = await listBuyerCases(userId, { orderId: order.id, limit: 10, offset: 0 });
    return {
      found: true,
      order: {
        ...orderSummary(order),
        subtotal: money(order.subtotalMinor, order.currency),
        delivery: money(order.shippingMinor, order.currency),
        discount: money(order.discountMinor, order.currency),
        paidAt: order.paidAt?.toISOString() ?? null,
        payBefore: order.status === "pending_payment" ? (order.reservedUntil?.toISOString() ?? null) : null,
        shops: order.shopOrders.map((shopOrder) => ({
          shop: shopOrder.shopName,
          status: STATUS_TEXT[shopOrder.status] ?? shopOrder.status,
          delivery: money(shopOrder.shippingMinor, order.currency),
          total: money(shopOrder.totalMinor, order.currency),
          history: shopOrder.statusHistory.map((event) => ({
            status: STATUS_TEXT[event.status] ?? event.status,
            at: event.at.toISOString(),
          })),
          items: shopOrder.items.map((item) => ({
            title: item.title,
            quantity: item.quantity,
            price: money(item.unitPriceMinor, order.currency),
          })),
        })),
        requests: cases.map((c) => ({
          kind: c.kind,
          status: c.status,
          shop: c.shopName,
          reason: c.reason,
        })),
      },
    };
  },
};

export const getMyCartTool: ReadTool<Record<string, never>> = {
  name: "get_my_cart",
  description: "What is in the customer's cart now, with current prices and availability.",
  parameters: s.object({}),
  roles: ["customer"],
  risk: "read",
  sideEffects: "none",
  async run(_input, { actor }) {
    const lines = await getCart(customerOf(actor));
    const currency = lines[0]?.currency ?? "NGN";
    const subtotal = lines.filter((line) => line.available).reduce((sum, line) => sum + line.unitPriceMinor * line.quantity, 0);
    return {
      items: lines.map((line) => ({
        productId: line.productId,
        title: line.title,
        slug: line.slug,
        shop: line.shopName,
        quantity: line.quantity,
        color: line.selectedColor,
        size: line.selectedSize,
        price: money(line.unitPriceMinor, line.currency),
        available: line.available,
      })),
      currency,
      subtotalOfAvailableItems: money(subtotal, currency),
      checkoutLink: "/cart",
    };
  },
};

const recommendInput = s.object({
  limit: s.optional(s.integer({ min: 1, max: 8, description: "How many suggestions (default 5)" })),
});

const REASON_TEXT: Record<string, string> = {
  based_on_your_interest: "shoppers with similar interests liked it",
  popular_in_category: "popular in a category you look at",
  trending: "popular on Ebuy right now",
};

export const getRecommendationsTool: ReadTool<Infer<typeof recommendInput>> = {
  name: "get_recommendations",
  description:
    "Products suggested for this customer from their activity (if they allow personalisation), otherwise what is popular. These are guesses, not things the customer said.",
  parameters: recommendInput,
  roles: ["customer"],
  risk: "read",
  sideEffects: "none",
  async run(input, { actor }) {
    const picks = await recommendForUser(customerOf(actor), input.limit ?? 5);
    const products = new Map((await findLiveProductsByIds(picks.map((pick) => pick.productId))).map((p) => [p.id, p]));
    return {
      note: "Suggestions are guesses from activity and popularity.",
      products: picks.flatMap((pick) => {
        const product = products.get(pick.productId);
        if (!product) return [];
        return [
          {
            title: product.title,
            slug: product.slug,
            price: money(product.salePriceMinor, product.currency),
            currency: product.currency,
            shop: product.shop.name,
            why: REASON_TEXT[pick.reason] ?? "suggested for you",
          },
        ];
      }),
    };
  },
};
