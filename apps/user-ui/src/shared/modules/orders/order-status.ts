import type { Order, ShopOrder } from "apps/user-ui/src/api/commerce";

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
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

/** Dates come from the API in UTC; show them in the shopper's time zone. */
export const formatOrderDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));

export const canPay = (order: Order, now = Date.now()) =>
  order.status === "pending_payment" &&
  order.reservedUntil !== null &&
  new Date(order.reservedUntil).getTime() > now;

export const canCancel = (order: Order) =>
  (order.status === "pending_payment" || order.status === "confirmed") &&
  !order.shopOrders.some(
    (s) => s.status === "shipped" || s.status === "delivered",
  );
