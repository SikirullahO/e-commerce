import { ForbiddenError } from "@packages/error-handler";
import { NextFunction, Request, Response } from "express";

export const isSeller = (req: Request, _res: Response, next: NextFunction) => {
  if (req.role !== "seller" || !req.seller) {
    return next(new ForbiddenError("Access denied. Seller required."));
  }
  next();
};

export const isUser = (req: Request, _res: Response, next: NextFunction) => {
  if (req.role !== "user" || !req.user) {
    return next(new ForbiddenError("Access denied. User required."));
  }
  next();
};

/** Requires the authenticated seller to have completed shop setup. */
export const hasShop = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.seller?.shop) {
    return next(new ForbiddenError("Please create your shop first."));
  }
  next();
};
