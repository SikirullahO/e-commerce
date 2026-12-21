import { NextFunction, Request, Response } from "express";
import { AuthError, NotFoundError, ValidationError } from "@packages/error-handler";
import {
  addToCart,
  CartLimitError,
  getCart,
  mergeGuestCart,
  ProductUnavailableError,
  removeCartLine,
  setCartLineQuantity,
} from "@packages/db/repositories/cart";
import { isUuid } from "@packages/utils/ids";
import { summarizeCart, toApiCart } from "../utils/cart-summary";
import { parseCartLine, parseGuestCart, parseQuantity } from "../utils/cart.validation";

const requireUserId = (req: Request): string => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

const requireLineId = (value: unknown): string => {
  if (!isUuid(value)) throw new NotFoundError("Cart item not found.");
  return value;
};

const respondWithCart = async (res: Response, userId: string, status = 200) =>
  res.status(status).json({ success: true, cart: toApiCart(summarizeCart(await getCart(userId))) });

const mapCartError = (error: unknown) => {
  if (error instanceof ProductUnavailableError) return new ValidationError(error.message);
  if (error instanceof CartLimitError) return new ValidationError(error.message);
  return error;
};

export const viewCart = async (req: Request, res: Response, next: NextFunction) => {
  try {
    return await respondWithCart(res, requireUserId(req));
  } catch (error) {
    return next(error);
  }
};

export const addCartItem = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const line = parseCartLine(req.body);
    await addToCart(userId, line.productId, line.quantity, line);
    return await respondWithCart(res, userId, 201);
  } catch (error) {
    return next(mapCartError(error));
  }
};

export const updateCartItem = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const lineId = requireLineId(req.params.itemId);
    if (!(await setCartLineQuantity(userId, lineId, parseQuantity(req.body.quantity)))) {
      throw new NotFoundError("Cart item not found.");
    }
    return await respondWithCart(res, userId);
  } catch (error) {
    return next(error);
  }
};

export const removeCartItem = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    if (!(await removeCartLine(userId, requireLineId(req.params.itemId)))) {
      throw new NotFoundError("Cart item not found.");
    }
    return await respondWithCart(res, userId);
  } catch (error) {
    return next(error);
  }
};

/** Merges the cart a shopper built before signing in. */
export const mergeCart = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    await mergeGuestCart(userId, parseGuestCart(req.body));
    return await respondWithCart(res, userId);
  } catch (error) {
    return next(mapCartError(error));
  }
};
