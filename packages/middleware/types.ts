import type { SellerWithShop, User } from "../db/repositories/accounts";
import type { Admin } from "../db/repositories/admins";

export type Role = "user" | "seller" | "admin";

/** Roles with self-service registration and password reset (not admins). */
export type AccountRole = Exclude<Role, "admin">;

export type AuthenticatedUser = User;
export type AuthenticatedSeller = SellerWithShop;
export type AuthenticatedAdmin = Admin;

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      seller?: AuthenticatedSeller;
      admin?: AuthenticatedAdmin;
      role?: Role;
      /** The signed-in session (device) this request belongs to. */
      sessionId?: string;
    }
  }
}
