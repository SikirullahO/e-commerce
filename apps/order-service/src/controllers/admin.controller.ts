import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  findAdminOrder,
  getPlatformStats,
  listAllOrders,
  listRefundQueue,
  markPaymentRefunded,
} from "@packages/db/repositories/admin-orders";
import type { OrderStatus } from "@packages/db/repositories/orders";
import { isUuid } from "@packages/utils/ids";
import { fromMinorUnits } from "@packages/utils/money";
import { toApiOrder } from "../utils/order-serializer";
import { orderNumberSearch } from "../utils/order-search";

const ORDER_STATUSES: OrderStatus[] = [
  "pending_payment",
  "confirmed",
  "paid",
  "cancelled",
  "expired",
];
const MAX_PAGE_SIZE = 100;
/** Far beyond any real history; keeps the database offset in range. */
const MAX_PAGE = 100_000;
// Order numbers look like EB-000123; a search may be any start of one.
const ORDER_NUMBER_SEARCH = /^[A-Za-z0-9-]{1,20}$/;
const MAX_NOTE_LENGTH = 500;

const requireAdminId = (req: Request): string => {
  if (!req.admin) throw new AuthError();
  return req.admin.id;
};

export const adminListOrders = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    requireAdminId(req);
    const status = req.query.status;
    if (
      status !== undefined &&
      !(ORDER_STATUSES as unknown[]).includes(status)
    ) {
      throw new ValidationError(
        `status must be one of: ${ORDER_STATUSES.join(", ")}`,
      );
    }
    const rawSearch = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (rawSearch && !ORDER_NUMBER_SEARCH.test(rawSearch)) {
      throw new ValidationError("Search by order number, for example EB-000123.");
    }
    const search = orderNumberSearch(rawSearch);
    const page = Math.min(Math.max(parseInt(String(req.query.page ?? ""), 10) || 1, 1), MAX_PAGE);
    const limit = Math.min(
      Math.max(parseInt(String(req.query.limit ?? ""), 10) || 25, 1),
      MAX_PAGE_SIZE,
    );

    // One extra row tells whether another page exists.
    const rows = await listAllOrders({
      status: status as OrderStatus | undefined,
      orderNumber: search || undefined,
      limit: limit + 1,
      offset: (page - 1) * limit,
    });
    const orders = rows.slice(0, limit);
    return res.status(200).json({
      success: true,
      page,
      hasMore: rows.length > limit,
      orders: orders.map((order) => ({
        ...order,
        total: fromMinorUnits(order.totalMinor, order.currency),
        discount: fromMinorUnits(order.discountMinor, order.currency),
      })),
    });
  } catch (error) {
    return next(error);
  }
};

/** One order in full, including each shop's commission and payout. */
export const adminGetOrder = async (req: Request, res: Response, next: NextFunction) => {
  try {
    requireAdminId(req);
    if (!isUuid(req.params.orderId)) throw new NotFoundError("Order not found.");
    const detail = await findAdminOrder(req.params.orderId);
    if (!detail) throw new NotFoundError("Order not found.");
    const { order, buyer, payments } = detail;
    const money = (minor: number) => fromMinorUnits(minor, order.currency);
    const apiOrder = toApiOrder(order);
    return res.status(200).json({
      success: true,
      order: {
        ...apiOrder,
        shopOrders: order.shopOrders.map((shopOrder, index) => ({
          ...apiOrder.shopOrders[index],
          commission: money(shopOrder.commissionMinor),
          commissionPercent: shopOrder.commissionBps / 100,
          sellerPayout: money(shopOrder.sellerPayoutMinor),
        })),
      },
      buyer,
      payments: payments.map(({ receivedAmountMinor, ...payment }) => ({
        ...payment,
        amount: fromMinorUnits(payment.amountMinor, payment.currency),
        received:
          receivedAmountMinor === null || payment.receivedCurrency === null
            ? null
            : fromMinorUnits(receivedAmountMinor, payment.receivedCurrency),
      })),
    });
  } catch (error) {
    return next(error);
  }
};

export const adminRefundQueue = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    requireAdminId(req);
    const queue = await listRefundQueue();
    return res.status(200).json({
      success: true,
      refunds: queue.map((item) => ({
        ...item,
        amount: fromMinorUnits(item.amountMinor, item.currency),
        chargedAmount: fromMinorUnits(item.chargedAmountMinor, item.chargedCurrency),
        // Split shares were paid out of the charged amount, in its currency.
        sellerSharesPaid: fromMinorUnits(item.sellerSharesPaidMinor, item.chargedCurrency),
      })),
    });
  } catch (error) {
    return next(error);
  }
};

/** Records that an owed refund was paid back, with its reference. */
export const adminMarkRefunded = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const adminId = requireAdminId(req);
    if (!isUuid(req.params.paymentId))
      throw new NotFoundError("Refund not found.");
    const note = typeof req.body.note === "string" ? req.body.note.trim() : "";
    if (!note || note.length > MAX_NOTE_LENGTH) {
      throw new ValidationError(
        "Add the refund reference (up to 500 characters).",
      );
    }

    const result = await markPaymentRefunded(
      req.params.paymentId,
      { id: adminId, email: req.admin!.email },
      note,
    );
    if (result === "not_found") throw new NotFoundError("Refund not found.");
    if (result === "already_refunded")
      throw new ConflictError("This refund was already recorded.");
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};

export const adminStats = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    requireAdminId(req);
    const stats = await getPlatformStats();
    return res.status(200).json({
      success: true,
      stats: {
        ...stats,
        salesLast30Days: stats.salesLast30Days.map((row) => ({
          ...row,
          total: fromMinorUnits(row.totalMinor, row.currency),
        })),
      },
    });
  } catch (error) {
    return next(error);
  }
};
