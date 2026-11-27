import type { SellerWithShop, User } from "../db/repositories/accounts";

export type Role = "user" | "seller";

export type AuthenticatedUser = User;
export type AuthenticatedSeller = SellerWithShop;

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      seller?: AuthenticatedSeller;
      role?: Role;
    }
  }
}
