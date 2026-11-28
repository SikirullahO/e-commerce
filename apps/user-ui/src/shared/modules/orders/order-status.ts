import type { Order, ShopOrder, ShopOrderStatus } from "apps/user-ui/src/api/commerce";

export const ORDER_STATUS_TEXT: Record<Order["status"], string> = {
  pending_payment: "Awaiting payment",
  confirmed: "Confirmed (pay on delivery)",
  paid: "Paid",
  cancelled: "Cancelled",
  expired: "Expired (not paid in time)",
};

export const SHOP_ORDER_STATUS_TEXT: Record<ShopOrder["status"], string> = {
  awaiting_payment: "Awaiting payment",
  processing: "Being prepared",
  packed: "Packed",
  shipped: "Shipped",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

/** Dates come from the API in UTC; shown in Lagos time so server and browser agree. */
export const formatOrderDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  }).format(new Date(iso));

export const canPay = (order: Order, now = Date.now()) =>
  order.status === "pending_payment" &&
  order.reservedUntil !== null &&
  new Date(order.reservedUntil).getTime() > now;

/** Statuses after which a buyer can no longer cancel. */
const LEFT_THE_SHOP = new Set<ShopOrderStatus>(["shipped", "out_for_delivery", "delivered"]);

export const canCancel = (order: Order) =>
  (order.status === "pending_payment" || order.status === "confirmed") &&
  !order.shopOrders.some((s) => LEFT_THE_SHOP.has(s.status));
