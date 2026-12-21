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
  countUserOrders,
  findUserOrder,
  listUserOrders,
  placeOrder,
  previewOrder,
} from "@packages/db/repositories/orders";
import { fromMinorUnits } from "@packages/utils/money";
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

const MAX_COUPON_LENGTH = 50;

const parseCouponCode = (value: unknown): string | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.trim().length > MAX_COUPON_LENGTH) {
    throw new ValidationError("Invalid discount code.");
  }
  return value.trim();
};

const checkoutConflict = (error: CheckoutError) =>
  new ConflictError("Some items in your cart cannot be ordered.", {
    problems: describeCheckoutProblems(error.problems),
  });

/**
 * What the buyer would pay now, including any discount. Delivery depends on
 * the address: with an addressId the shipping and total are exact; without
 * one they are null ("choose an address").
 */
export const previewCheckout = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    let destination = null;
    if (req.body.addressId !== undefined && req.body.addressId !== null) {
      if (!isUuid(req.body.addressId)) throw new ValidationError("Choose a shipping address.");
      destination = await findUserAddress(req.body.addressId, userId);
      if (!destination) throw new ValidationError("Choose a shipping address.");
    }
    const plan = await previewOrder(userId, {
      destination,
      paymentMethod: parsePaymentMethod(req.body.paymentMethod ?? "online"),
      couponCode: parseCouponCode(req.body.couponCode),
      shippingPerShopMinor: orderConfig.shippingPerShopMinor,
      commissionBps: orderConfig.commissionBps,
    });
    const money = (minor: number) => fromMinorUnits(minor, plan.currency);
    return res.status(200).json({
      success: true,
      preview: {
        currency: plan.currency,
        subtotal: money(plan.subtotalMinor),
        shipping: plan.deliveryKnown ? money(plan.shippingMinor) : null,
        discount: money(plan.discountMinor),
        total: plan.deliveryKnown ? money(plan.totalMinor) : null,
        discountCode: plan.discountCode,
      },
    });
  } catch (error) {
    if (error instanceof CheckoutError) return next(checkoutConflict(error));
    return next(error);
  }
};

/** The total the buyer was shown (optional): a non-negative amount with at most two decimals. */
const parseExpectedTotal = (value: unknown): number | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || Math.round(value * 100) / 100 !== value) {
    throw new ValidationError("expectedTotal must be the amount shown at checkout.");
  }
  return value;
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
      couponCode: parseCouponCode(req.body.couponCode),
      expectedTotal: parseExpectedTotal(req.body.expectedTotal),
    });

    return res
      .status(replayed ? 200 : 201)
      .json({ success: true, replayed, order: toApiOrder(order) });
  } catch (error) {
    if (error instanceof CheckoutError) return next(checkoutConflict(error));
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

/** Counts for the buyer's profile: all, in progress and completed orders. */
export const getOrderCounts = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const counts = await countUserOrders(requireUserId(req));
    return res.status(200).json({ success: true, counts });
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
