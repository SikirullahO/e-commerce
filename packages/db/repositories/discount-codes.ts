import { isPgError, PG_ERROR, query, queryOne, Queryable, withTransaction } from "../index";

export type DiscountType = "percentage" | "flat";

export interface DiscountCode {
  id: string;
  sellerId: string;
  publicName: string;
  code: string;
  discountType: DiscountType;
  /** Set for percentage codes, e.g. 12.5 for 12.5%. */
  percentOff: number | null;
  /** Set for flat codes, in minor units of `currency`. */
  amountOffMinor: number | null;
  currency: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  createdAt: Date;
}

export type CreateDiscountCodeInput =
  | {
      sellerId: string;
      publicName: string;
      code: string;
      discountType: "percentage";
      percentOff: number;
    }
  | {
      sellerId: string;
      publicName: string;
      code: string;
      discountType: "flat";
      amountOffMinor: number;
      currency: string;
    };

/** A seller may keep this many discount codes at once. */
export const MAX_DISCOUNT_CODES_PER_SELLER = 8;

export class DiscountCodeLimitError extends Error {
  constructor() {
    super(`A seller can have at most ${MAX_DISCOUNT_CODES_PER_SELLER} discount codes`);
  }
}

export class DiscountCodeTakenError extends Error {
  constructor() {
    super("This discount code is already in use");
  }
}

const COLUMNS = `
  id, seller_id AS "sellerId", public_name AS "publicName", code,
  discount_type AS "discountType", percent_off::float8 AS "percentOff",
  amount_off_minor AS "amountOffMinor", currency,
  starts_at AS "startsAt", ends_at AS "endsAt", created_at AS "createdAt"`;

/**
 * Stores a seller's new code, up to MAX_DISCOUNT_CODES_PER_SELLER. The
 * seller's codes are counted under a lock, so two requests at once cannot
 * both take the last place.
 */
export const createDiscountCode = (input: CreateDiscountCodeInput): Promise<DiscountCode> =>
  withTransaction(async (client) => {
    await query("SELECT pg_advisory_xact_lock(hashtext('discount_codes:' || $1))", [input.sellerId], client);
    const counted = await queryOne<{ count: number }>(
      "SELECT count(*)::int AS count FROM discount_codes WHERE seller_id = $1",
      [input.sellerId],
      client,
    );
    if ((counted?.count ?? 0) >= MAX_DISCOUNT_CODES_PER_SELLER) throw new DiscountCodeLimitError();
    return insertDiscountCode(input, client);
  });

const insertDiscountCode = async (input: CreateDiscountCodeInput, db: Queryable): Promise<DiscountCode> => {
  const isPercentage = input.discountType === "percentage";
  try {
    const row = await queryOne<DiscountCode>(
      `INSERT INTO discount_codes
         (seller_id, public_name, code, discount_type, percent_off, amount_off_minor, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [
        input.sellerId,
        input.publicName,
        input.code,
        input.discountType,
        isPercentage ? input.percentOff : null,
        isPercentage ? null : input.amountOffMinor,
        isPercentage ? null : input.currency,
      ],
      db,
    );
    return row!;
  } catch (error) {
    if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION, "discount_codes_code_key")) {
      throw new DiscountCodeTakenError();
    }
    throw error;
  }
};

export const listDiscountCodesForSeller = (sellerId: string, db?: Queryable) =>
  query<DiscountCode>(
    `SELECT ${COLUMNS} FROM discount_codes WHERE seller_id = $1 ORDER BY created_at DESC`,
    [sellerId],
    db,
  );

/**
 * Deletes a code only if it belongs to the seller. Returns false when it does
 * not exist or belongs to someone else, so callers cannot tell the two apart.
 */
export const deleteSellerDiscountCode = async (
  id: string,
  sellerId: string,
  db?: Queryable,
): Promise<boolean> => {
  const row = await queryOne<{ id: string }>(
    "DELETE FROM discount_codes WHERE id = $1 AND seller_id = $2 RETURNING id",
    [id, sellerId],
    db,
  );
  return row !== null;
};

/** Returns the subset of `ids` that belong to the seller. */
export const filterSellerDiscountCodeIds = async (
  sellerId: string,
  ids: readonly string[],
  db?: Queryable,
): Promise<string[]> => {
  if (ids.length === 0) return [];
  const rows = await query<{ id: string }>(
    "SELECT id FROM discount_codes WHERE seller_id = $1 AND id = ANY($2::uuid[])",
    [sellerId, ids],
    db,
  );
  return rows.map((row) => row.id);
};

/**
 * Looks up a code for checkout: it must exist and be within its validity
 * window. Returns the owning seller's shop and the products it applies to.
 */
export const findCheckoutCoupon = (code: string, db?: Queryable) =>
  queryOne<{
    id: string;
    code: string;
    shopId: string;
    productIds: string[];
    discountType: DiscountType;
    percentOff: number | null;
    amountOffMinor: number | null;
    currency: string | null;
  }>(
    `SELECT d.id, d.code, sh.id AS "shopId",
            ARRAY(SELECT pdc.product_id FROM product_discount_codes pdc
                  WHERE pdc.discount_code_id = d.id) AS "productIds",
            d.discount_type AS "discountType", d.percent_off::float8 AS "percentOff",
            d.amount_off_minor AS "amountOffMinor", d.currency
     FROM discount_codes d JOIN shops sh ON sh.seller_id = d.seller_id
     WHERE d.code = upper($1)
       AND (d.starts_at IS NULL OR d.starts_at <= now())
       AND (d.ends_at IS NULL OR d.ends_at > now())`,
    [code.trim()],
    db,
  );
