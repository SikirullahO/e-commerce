import { findSellerWithShopById, findUserById } from "@packages/db/repositories/accounts";
import { findActiveAdminById } from "@packages/db/repositories/admins";
import { isSessionActive } from "@packages/db/repositories/auth-sessions";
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
  /**
   * The session the token was issued for; ended sessions are refused at
   * once. Tokens from before sessions existed have none: they are refused,
   * and the browser's automatic refresh exchanges its old cookie for a
   * session (see the auth service), so nobody is signed out by the change.
   */
  sid: string;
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
      isUuid(decoded.sid) &&
      (decoded.role === "user" || decoded.role === "seller" || decoded.role === "admin")
    ) {
      return { id: decoded.id, role: decoded.role, sid: decoded.sid };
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

      // The session (signed out here or elsewhere, or the password changed)
      // and the account are checked together.
      const loadAccount = async () => {
        if (role === "user") return Boolean((req.user = (await findUserById(payload.id)) ?? undefined));
        if (role === "seller") return Boolean((req.seller = (await findSellerWithShopById(payload.id)) ?? undefined));
        // Deactivated admins lose access immediately.
        return Boolean((req.admin = (await findActiveAdminById(payload.id)) ?? undefined));
      };
      const [sessionActive, accountFound] = await Promise.all([isSessionActive(payload.sid, role, payload.id), loadAccount()]);
      if (!sessionActive || !accountFound) {
        req.user = req.seller = req.admin = undefined;
        return next(
          new AuthError(sessionActive ? "Account not found." : "Unauthorized! Your session has ended. Please sign in again."),
        );
      }

      req.role = role;
      req.sessionId = payload.sid;
      return next();
    } catch (error) {
      return next(error);
    }
  };

export const isUserAuthenticated = authenticate("user");
export const isSellerAuthenticated = authenticate("seller");
export const isAdminAuthenticated = authenticate("admin");
