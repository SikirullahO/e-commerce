import type { sellers, shops, users } from "../../generated/prisma/client";

export type Role = "user" | "seller";

export type AuthenticatedUser = Omit<users, "password">;
export type AuthenticatedSeller = Omit<sellers, "password"> & {
  shop: shops | null;
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      seller?: AuthenticatedSeller;
      role?: Role;
    }
  }
}
