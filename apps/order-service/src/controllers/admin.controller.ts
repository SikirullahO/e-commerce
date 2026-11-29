import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  getPlatformStats,
  listAllOrders,
  listRefundQueue,
  markPaymentRefunded,
} from "@packages/db/repositories/admin-orders";
import type { OrderStatus } from "@packages/db/repositories/orders";
import { isUuid } from "@packages/utils/ids";
import { fromMinorUnits } from "@packages/utils/money";

const ORDER_STATUSES: OrderStatus[] = [
  "pending_payment",
  "confirmed",
  "paid",
  "cancelled",
  "expired",
];
const MAX_PAGE_SIZE = 100;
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
    const page = Math.max(parseInt(String(req.query.page ?? ""), 10) || 1, 1);
    const limit = Math.min(
      Math.max(parseInt(String(req.query.limit ?? ""), 10) || 25, 1),
      MAX_PAGE_SIZE,
    );

    const orders = await listAllOrders({
      status: status as OrderStatus | undefined,
      limit,
      offset: (page - 1) * limit,
    });
    return res.status(200).json({
      success: true,
      page,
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
        sellerSharesPaid: fromMinorUnits(item.sellerSharesPaidMinor, item.currency),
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
