import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  advanceShopOrder,
  findShopOrder,
  listShopOrders,
  NEXT_STATUS,
  SellerShopOrder,
  ShopOrderStatus,
} from "@packages/db/repositories/orders";
import { isUuid } from "@packages/utils/ids";
import { DEFAULT_CURRENCY, fromMinorUnits } from "@packages/utils/money";
import { getSellerStats } from "@packages/db/repositories/seller-stats";

const STATUSES: ShopOrderStatus[] = [
  "processing",
  "packed",
  "shipped",
  "out_for_delivery",
  "delivered",
  "cancelled",
];
/** Statuses a seller can move an order to: every fulfilment step after processing. */
const FULFILMENT_STEPS = Object.values(NEXT_STATUS) as ShopOrderStatus[];
const MAX_PAGE_SIZE = 50;

const requireShopId = (req: Request): string => {
  if (!req.seller) throw new AuthError();
  if (!req.seller.shop) throw new ForbiddenError("Please create your shop first.");
  return req.seller.shop.id;
};

const parseStatus = (value: unknown): ShopOrderStatus | undefined => {
  if (value === undefined || value === "") return undefined;
  if (typeof value === "string" && (STATUSES as string[]).includes(value)) {
    return value as ShopOrderStatus;
  }
  throw new ValidationError(`status must be one of: ${STATUSES.join(", ")}`);
};

/** Seller view of a shop order, including commission and payout. */
const toApiSellerOrder = (order: SellerShopOrder) => {
  const money = (minor: number) => fromMinorUnits(minor, order.currency);
  return {
    id: order.id,
    // The whole order (across shops), for messaging its buyer.
    orderId: order.orderId,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    currency: order.currency,
    subtotal: money(order.subtotalMinor),
    shipping: money(order.shippingMinor),
    discount: money(order.discountMinor),
    total: money(order.totalMinor),
    commissionPercent: order.commissionBps / 100,
    commission: money(order.commissionMinor),
    payout: money(order.sellerPayoutMinor),
    shippingAddress: order.shippingAddress,
    createdAt: order.createdAt,
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      title: item.title,
      image: item.imageUrl,
      selectedOptions: { color: item.selectedColor, size: item.selectedSize },
      quantity: item.quantity,
      unitPrice: money(item.unitPriceMinor),
      lineTotal: money(item.lineTotalMinor),
    })),
  };
};

export const listSellerOrders = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireShopId(req);
    const status = parseStatus(req.query.status);
    const page = Math.max(parseInt(String(req.query.page ?? ""), 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? ""), 10) || 20, 1), MAX_PAGE_SIZE);

    const orders = await listShopOrders(shopId, { status, limit, offset: (page - 1) * limit });
    return res.status(200).json({ success: true, page, orders: orders.map(toApiSellerOrder) });
  } catch (error) {
    return next(error);
  }
};

export const getSellerOrder = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireShopId(req);
    if (!isUuid(req.params.shopOrderId)) throw new NotFoundError("Order not found.");
    const order = await findShopOrder(req.params.shopOrderId, shopId);
    if (!order || order.status === "awaiting_payment") throw new NotFoundError("Order not found.");
    return res.status(200).json({ success: true, order: toApiSellerOrder(order) });
  } catch (error) {
    return next(error);
  }
};

/** Advances fulfilment one step: processing -> packed -> shipped -> out_for_delivery -> delivered. */
export const updateSellerOrderStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const shopId = requireShopId(req);
    if (!isUuid(req.params.shopOrderId)) throw new NotFoundError("Order not found.");
    const status = req.body.status;
    if (!FULFILMENT_STEPS.includes(status)) {
      throw new ValidationError(`status must be one of: ${FULFILMENT_STEPS.join(", ")}`);
    }

    const result = await advanceShopOrder(req.params.shopOrderId, shopId, status);
    if (result === "not_found") throw new NotFoundError("Order not found.");
    if (result === "cancellation_pending") {
      throw new ConflictError("The buyer asked to cancel this order. Answer the request in Requests first.");
    }
    if (result === "invalid_transition") {
      throw new ConflictError(`This order cannot be marked as ${status.replace(/_/g, " ")} now.`);
    }

    const order = await findShopOrder(req.params.shopOrderId, shopId);
    return res.status(200).json({ success: true, order: order && toApiSellerOrder(order) });
  } catch (error) {
    return next(error);
  }
};

const STATS_MONTHS = 6;

/** Dashboard figures for the signed-in seller's shop, amounts in major units. */
export const getSellerDashboardStats = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const shopId = requireShopId(req);
    const stats = await getSellerStats(shopId, {
      currency: DEFAULT_CURRENCY,
      months: STATS_MONTHS,
    });
    const money = (minor: number) => fromMinorUnits(minor, stats.currency);
    return res.status(200).json({
      success: true,
      stats: {
        currency: stats.currency,
        months: stats.months.map((month) => ({
          month: month.month,
          sales: money(month.salesMinor),
          earnings: money(month.earningsMinor),
          orders: month.orders,
        })),
        totals: {
          sales: money(stats.totals.salesMinor),
          earnings: money(stats.totals.earningsMinor),
          orders: stats.totals.orders,
        },
        pipeline: stats.pipeline,
      },
    });
  } catch (error) {
    return next(error);
  }
};
