import { AuthError, ForbiddenError } from "@packages/error-handler";
import type { AdminPermission } from "@packages/db/repositories/admins";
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

/**
 * Requires the signed-in admin's role to include every listed permission.
 * Use after isAdminAuthenticated, which loads the admin with their current
 * permissions from the database on each request.
 */
export const requirePermission =
  (...permissions: AdminPermission[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (req.role !== "admin" || !req.admin) {
      return next(new AuthError());
    }
    const granted = new Set(req.admin.permissions);
    if (!permissions.every((permission) => granted.has(permission))) {
      return next(new ForbiddenError("Your admin role does not allow this."));
    }
    next();
  };
