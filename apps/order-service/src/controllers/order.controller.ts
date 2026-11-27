import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import { findUserAddress } from "@packages/db/repositories/addresses";
import { CheckoutError, PaymentMethod } from "@packages/db/repositories/order-plan";
import {
  cancelUserOrder,
  findUserOrder,
  listUserOrders,
  placeOrder,
} from "@packages/db/repositories/orders";
import { isUuid } from "@packages/utils/ids";
import { orderConfig } from "../config";
import { describeCheckoutProblems, toApiOrder } from "../utils/order-serializer";

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,100}$/;
const MAX_PAGE_SIZE = 50;

const requireUserId = (req: Request): string => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

const requireOrderId = (value: unknown): string => {
  if (!isUuid(value)) throw new NotFoundError("Order not found.");
  return value;
};

const parsePaymentMethod = (value: unknown): PaymentMethod => {
  if (value === "online" || value === "cash_on_delivery") return value;
  throw new ValidationError("paymentMethod must be online or cash_on_delivery.");
};

/**
 * Places an order from the buyer's cart. Clients send an Idempotency-Key
 * header (a random value per checkout attempt); retrying with the same key
 * returns the original order instead of creating a duplicate.
 */
export const checkout = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);

    const idempotencyKey = req.get("Idempotency-Key");
    if (!idempotencyKey || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      throw new ValidationError(
        "An Idempotency-Key header of 16-100 letters, digits, - or _ is required.",
      );
    }

    const paymentMethod = parsePaymentMethod(req.body.paymentMethod);
    if (!isUuid(req.body.addressId)) {
      throw new ValidationError("Choose a shipping address.");
    }
    const address = await findUserAddress(req.body.addressId, userId);
    if (!address) throw new ValidationError("Choose a shipping address.");

    const { order, replayed } = await placeOrder({
      userId,
      idempotencyKey,
      paymentMethod,
      address,
      shippingPerShopMinor: orderConfig.shippingPerShopMinor,
      commissionBps: orderConfig.commissionBps,
      reservationMinutes: orderConfig.reservationMinutes,
    });

    return res
      .status(replayed ? 200 : 201)
      .json({ success: true, replayed, order: toApiOrder(order) });
  } catch (error) {
    if (error instanceof CheckoutError) {
      return next(
        new ConflictError("Some items in your cart cannot be ordered.", {
          problems: describeCheckoutProblems(error.problems),
        }),
      );
    }
    return next(error);
  }
};

export const listOrders = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const page = Math.max(parseInt(String(req.query.page ?? ""), 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? ""), 10) || 10, 1), MAX_PAGE_SIZE);

    const orders = await listUserOrders(userId, { limit, offset: (page - 1) * limit });
    return res.status(200).json({ success: true, page, orders: orders.map(toApiOrder) });
  } catch (error) {
    return next(error);
  }
};

export const getOrder = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const order = await findUserOrder(requireOrderId(req.params.orderId), requireUserId(req));
    if (!order) throw new NotFoundError("Order not found.");
    return res.status(200).json({ success: true, order: toApiOrder(order) });
  } catch (error) {
    return next(error);
  }
};

export const cancelOrder = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const orderId = requireOrderId(req.params.orderId);

    const result = await cancelUserOrder(orderId, userId);
    if (result === "not_found") throw new NotFoundError("Order not found.");
    if (result === "not_cancellable") {
      throw new ConflictError("This order can no longer be cancelled.");
    }

    const order = await findUserOrder(orderId, userId);
    return res.status(200).json({ success: true, order: order && toApiOrder(order) });
  } catch (error) {
    return next(error);
  }
};
