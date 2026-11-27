import { findSellerWithShopById, findUserById } from "@packages/db/repositories/accounts";
import { findActiveAdminById } from "@packages/db/repositories/admins";
import { isUuid } from "@packages/utils/ids";
import { AuthError, ForbiddenError } from "@packages/error-handler";
import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import type { Role } from "./types";

export const ACCESS_TOKEN_COOKIE: Record<Role, string> = {
  user: "access_token",
  seller: "seller_access_token",
  admin: "admin_access_token",
};

interface AccessTokenPayload {
  id: string;
  role: Role;
}

const getBearerToken = (req: Request): string | undefined => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return undefined;
  return header.slice("Bearer ".length).trim() || undefined;
};

const verifyAccessToken = (token: string): AccessTokenPayload | null => {
  try {
    const decoded = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET as string);
    if (
      typeof decoded === "object" &&
      isUuid(decoded.id) &&
      (decoded.role === "user" || decoded.role === "seller" || decoded.role === "admin")
    ) {
      return { id: decoded.id, role: decoded.role };
    }
    return null;
  } catch {
    return null;
  }
};

/**
 * Authenticates a request for a specific role. Each role reads only its own
 * cookie, so a browser holding both a buyer and a seller session is resolved
 * to the account the route expects.
 */
export const authenticate =
  (role: Role) => async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = req.cookies?.[ACCESS_TOKEN_COOKIE[role]] ?? getBearerToken(req);
      if (!token) {
        return next(new AuthError("Unauthorized! Token missing."));
      }

      const payload = verifyAccessToken(token);
      if (!payload) {
        return next(new AuthError("Unauthorized! Token expired or invalid."));
      }

      if (payload.role !== role) {
        return next(new ForbiddenError(`Access denied. ${role} account required.`));
      }

      if (role === "user") {
        const user = await findUserById(payload.id);
        if (!user) return next(new AuthError("Account not found."));
        req.user = user;
      } else if (role === "seller") {
        const seller = await findSellerWithShopById(payload.id);
        if (!seller) return next(new AuthError("Account not found."));
        req.seller = seller;
      } else {
        // Deactivated admins lose access immediately.
        const admin = await findActiveAdminById(payload.id);
        if (!admin) return next(new AuthError("Account not found."));
        req.admin = admin;
      }

      req.role = role;
      return next();
    } catch (error) {
      return next(error);
    }
  };

export const isUserAuthenticated = authenticate("user");
export const isSellerAuthenticated = authenticate("seller");
export const isAdminAuthenticated = authenticate("admin");
