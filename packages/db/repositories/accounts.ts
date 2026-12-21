import { isPgError, PG_ERROR, queryOne, Queryable } from "../index";

/**
 * Buyer and seller account queries. Public shapes never include the password
 * hash; functions that need it say so in their name.
 */

export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserCredentials {
  id: string;
  name: string;
  email: string;
  passwordHash: string | null;
}

export interface Shop {
  id: string;
  sellerId: string;
  name: string;
  bio: string | null;
  category: string;
  address: string;
  openingHours: string | null;
  website: string | null;
  avatarUrl: string | null;
  coverBannerUrl: string | null;
  socialLinks: unknown[];
  rating: number;
  lowStockThreshold: number;
  /** Set while the shop is closed (deleted); restorable until restoreUntil. */
  closedAt: Date | null;
  restoreUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Seller {
  id: string;
  name: string;
  email: string;
  phoneNumber: string;
  country: string;
  stripeAccountId: string | null;
  /** Buyers only see a verified, unsuspended seller's shop. */
  verificationStatus: SellerVerificationStatus;
  /** Why the seller was last rejected. */
  verificationNote: string | null;
  suspendedAt: Date | null;
  suspensionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type SellerVerificationStatus = "pending" | "verified" | "rejected";

export interface SellerWithShop extends Seller {
  shop: Shop | null;
}

export interface SellerCredentials {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
}

/** Raised when an email is already registered. */
export class EmailTakenError extends Error {
  constructor() {
    super("An account already exists with this email");
  }
}

const USER_COLUMNS = `
  id, name, email, avatar_url AS "avatarUrl",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const SELLER_COLUMNS = `
  s.id, s.name, s.email, s.phone_number AS "phoneNumber", s.country,
  s.stripe_account_id AS "stripeAccountId",
  s.verification_status AS "verificationStatus", s.verification_note AS "verificationNote",
  s.suspended_at AS "suspendedAt", s.suspension_reason AS "suspensionReason",
  s.created_at AS "createdAt", s.updated_at AS "updatedAt"`;

export const SHOP_COLUMNS = `
  id, seller_id AS "sellerId", name, bio, category, address,
  opening_hours AS "openingHours", website, avatar_url AS "avatarUrl",
  cover_banner_url AS "coverBannerUrl", social_links AS "socialLinks",
  rating::float8 AS rating, low_stock_threshold AS "lowStockThreshold",
  closed_at AS "closedAt", restore_until AS "restoreUntil",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const rethrowEmailTaken = (error: unknown): never => {
  if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION)) throw new EmailTakenError();
  throw error;
};

// ---------------------------------------------------------------- buyers

export const findUserById = (id: string, db?: Queryable) =>
  queryOne<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id], db);

export const findUserByEmail = (email: string, db?: Queryable) =>
  queryOne<User>(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [email], db);

export const findUserCredentialsByEmail = (email: string, db?: Queryable) =>
  queryOne<UserCredentials>(
    `SELECT id, name, email, password_hash AS "passwordHash" FROM users WHERE email = $1`,
    [email],
    db,
  );

export const createUser = async (
  input: { name: string; email: string; passwordHash: string | null },
  db?: Queryable,
): Promise<User> => {
  try {
    const user = await queryOne<User>(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING ${USER_COLUMNS}`,
      [input.name, input.email, input.passwordHash],
      db,
    );
    return user!;
  } catch (error) {
    return rethrowEmailTaken(error);
  }
};

/** Returns false when no user has that email. */
export const updateUserPassword = async (
  email: string,
  passwordHash: string,
  db?: Queryable,
): Promise<boolean> => {
  const row = await queryOne<{ id: string }>(
    "UPDATE users SET password_hash = $2 WHERE email = $1 RETURNING id",
    [email, passwordHash],
    db,
  );
  return row !== null;
};

// --------------------------------------------------------------- sellers

const SELLER_WITH_SHOP_QUERY = `
  SELECT ${SELLER_COLUMNS},
         (SELECT to_jsonb(shop) FROM (
            SELECT ${SHOP_COLUMNS} FROM shops WHERE seller_id = s.id
          ) shop) AS shop
  FROM sellers s`;

interface SellerWithShopRow extends Seller {
  shop: (Omit<Shop, "createdAt" | "updatedAt" | "closedAt" | "restoreUntil"> & {
    createdAt: string;
    updatedAt: string;
    closedAt: string | null;
    restoreUntil: string | null;
  }) | null;
}

const toSellerWithShop = (row: SellerWithShopRow): SellerWithShop => ({
  ...row,
  shop: row.shop
    ? {
        ...row.shop,
        createdAt: new Date(row.shop.createdAt),
        updatedAt: new Date(row.shop.updatedAt),
        closedAt: row.shop.closedAt ? new Date(row.shop.closedAt) : null,
        restoreUntil: row.shop.restoreUntil ? new Date(row.shop.restoreUntil) : null,
      }
    : null,
});

export const findSellerWithShopById = async (
  id: string,
  db?: Queryable,
): Promise<SellerWithShop | null> => {
  const row = await queryOne<SellerWithShopRow>(
    `${SELLER_WITH_SHOP_QUERY} WHERE s.id = $1`,
    [id],
    db,
  );
  return row ? toSellerWithShop(row) : null;
};

export const findSellerByEmail = (email: string, db?: Queryable) =>
  queryOne<Seller>(`SELECT ${SELLER_COLUMNS} FROM sellers s WHERE s.email = $1`, [email], db);

export const findSellerCredentialsByEmail = (email: string, db?: Queryable) =>
  queryOne<SellerCredentials>(
    `SELECT id, name, email, password_hash AS "passwordHash" FROM sellers WHERE email = $1`,
    [email],
    db,
  );

export const createSeller = async (
  input: {
    name: string;
    email: string;
    passwordHash: string;
    phoneNumber: string;
    country: string;
  },
  db?: Queryable,
): Promise<Seller> => {
  try {
    const seller = await queryOne<Seller>(
      `INSERT INTO sellers AS s (name, email, password_hash, phone_number, country)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${SELLER_COLUMNS}`,
      [input.name, input.email, input.passwordHash, input.phoneNumber, input.country],
      db,
    );
    return seller!;
  } catch (error) {
    return rethrowEmailTaken(error);
  }
};

export const updateSellerPassword = async (
  email: string,
  passwordHash: string,
  db?: Queryable,
): Promise<boolean> => {
  const row = await queryOne<{ id: string }>(
    "UPDATE sellers SET password_hash = $2 WHERE email = $1 RETURNING id",
    [email, passwordHash],
    db,
  );
  return row !== null;
};
