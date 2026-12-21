import { isPgError, PG_ERROR, queryOne, Queryable, withTransaction } from "../index";
import { Shop, SHOP_COLUMNS } from "./accounts";

export class ShopAlreadyExistsError extends Error {
  constructor() {
    super("This seller already has a shop");
  }
}

export interface CreateShopInput {
  sellerId: string;
  name: string;
  bio: string;
  category: string;
  address: string;
  openingHours: string;
  website?: string;
}

/**
 * Creates the seller's shop. The unique seller_id constraint makes this safe
 * against concurrent or repeated submissions: only one shop is created.
 */
export const createShop = async (
  input: CreateShopInput,
  db?: Queryable,
): Promise<Shop> => {
  try {
    const shop = await queryOne<Shop>(
      `INSERT INTO shops (seller_id, name, bio, category, address, opening_hours, website)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${SHOP_COLUMNS}`,
      [
        input.sellerId,
        input.name,
        input.bio,
        input.category,
        input.address,
        input.openingHours,
        input.website ?? null,
      ],
      db,
    );
    return shop!;
  } catch (error) {
    if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION, "shops_seller_id_key")) {
      throw new ShopAlreadyExistsError();
    }
    throw error;
  }
};

export interface SocialLink {
  type: string;
  url: string;
}

export interface UpdateShopProfileInput {
  name: string;
  bio: string;
  address: string;
  openingHours: string;
  website: string | null;
  socialLinks: SocialLink[];
}

/** Replaces the editable profile fields of a shop. Null if there is no such shop. */
export const updateShopProfile = (shopId: string, input: UpdateShopProfileInput, db?: Queryable) =>
  queryOne<Shop>(
    `UPDATE shops SET name = $2, bio = $3, address = $4, opening_hours = $5,
            website = $6, social_links = $7::jsonb
     WHERE id = $1
     RETURNING ${SHOP_COLUMNS}`,
    [
      shopId,
      input.name,
      input.bio,
      input.address,
      input.openingHours,
      input.website,
      JSON.stringify(input.socialLinks),
    ],
    db,
  );

export type ShopImageKind = "avatar" | "cover";

// Fixed statements per image kind; column names never come from input. The
// locked sub-select reads the old file id before the row is changed.
const SET_IMAGE_SQL: Record<ShopImageKind, string> = {
  avatar: `UPDATE shops s SET avatar_url = $2, avatar_file_id = $3
           FROM (SELECT id, avatar_file_id FROM shops WHERE id = $1 FOR UPDATE) old
           WHERE s.id = old.id
           RETURNING old.avatar_file_id AS "previousFileId"`,
  cover: `UPDATE shops s SET cover_banner_url = $2, cover_banner_file_id = $3
          FROM (SELECT id, cover_banner_file_id FROM shops WHERE id = $1 FOR UPDATE) old
          WHERE s.id = old.id
          RETURNING old.cover_banner_file_id AS "previousFileId"`,
};

/**
 * Sets the shop's avatar or cover image and returns the file id of the image
 * it replaced (to delete from storage), or null if there was none. Returns
 * null when the shop does not exist.
 */
export const setShopImage = (
  shopId: string,
  kind: ShopImageKind,
  image: { url: string; fileId: string },
) =>
  withTransaction(async (client) => {
    const row = await queryOne<{ previousFileId: string | null }>(
      SET_IMAGE_SQL[kind],
      [shopId, image.url, image.fileId],
      client,
    );
    if (!row) return null;
    const shop = await queryOne<Shop>(
      `SELECT ${SHOP_COLUMNS} FROM shops WHERE id = $1`,
      [shopId],
      client,
    );
    return { shop: shop!, previousFileId: row.previousFileId };
  });

/** Sets the stock level at or below which the seller's products count as low. */
export const setLowStockThreshold = (shopId: string, threshold: number, db?: Queryable) =>
  queryOne<Shop>(
    `UPDATE shops SET low_stock_threshold = $2 WHERE id = $1 RETURNING ${SHOP_COLUMNS}`,
    [shopId, threshold],
    db,
  );

/** Shop order statuses that still need the seller (or a payment) to finish. */
const OPEN_SHOP_ORDER_STATUSES = [
  "awaiting_payment",
  "processing",
  "packed",
  "shipped",
  "out_for_delivery",
];

export type CloseShopResult =
  | { status: "closed"; shop: Shop }
  | { status: "already_closed" | "has_open_orders" | "not_found" };

/**
 * Closes (deletes) a shop: buyers stop seeing it and its products at once,
 * and the seller can restore it until `restoreDays` from now. Refused while
 * any order still has to be paid for or delivered.
 */
export const closeShop = (shopId: string, restoreDays: number) =>
  withTransaction(async (client): Promise<CloseShopResult> => {
    const current = await queryOne<{ closedAt: Date | null }>(
      `SELECT closed_at AS "closedAt" FROM shops WHERE id = $1 FOR UPDATE`,
      [shopId],
      client,
    );
    if (!current) return { status: "not_found" };
    if (current.closedAt) return { status: "already_closed" };

    const open = await queryOne<{ id: string }>(
      "SELECT id FROM shop_orders WHERE shop_id = $1 AND status = ANY ($2) LIMIT 1",
      [shopId, OPEN_SHOP_ORDER_STATUSES],
      client,
    );
    if (open) return { status: "has_open_orders" };

    const shop = await queryOne<Shop>(
      `UPDATE shops SET closed_at = now(), restore_until = now() + make_interval(days => $2)
       WHERE id = $1 RETURNING ${SHOP_COLUMNS}`,
      [shopId, restoreDays],
      client,
    );
    return { status: "closed", shop: shop! };
  });

export type RestoreShopResult =
  | { status: "restored"; shop: Shop }
  | { status: "not_closed" | "window_passed" | "not_found" };

/** Reopens a closed shop if its restore window has not passed. */
export const restoreShop = (shopId: string) =>
  withTransaction(async (client): Promise<RestoreShopResult> => {
    const current = await queryOne<{ closedAt: Date | null; canRestore: boolean }>(
      `SELECT closed_at AS "closedAt", restore_until > now() AS "canRestore"
       FROM shops WHERE id = $1 FOR UPDATE`,
      [shopId],
      client,
    );
    if (!current) return { status: "not_found" };
    if (!current.closedAt) return { status: "not_closed" };
    if (!current.canRestore) return { status: "window_passed" };
    const shop = await queryOne<Shop>(
      `UPDATE shops SET closed_at = NULL, restore_until = NULL
       WHERE id = $1 RETURNING ${SHOP_COLUMNS}`,
      [shopId],
      client,
    );
    return { status: "restored", shop: shop! };
  });

/**
 * Makes closures final once the restore window has passed: the shops'
 * remaining products are marked deleted with an immediate purge time, so the
 * product purge job removes them and their images. Returns how many products
 * were marked.
 */
export const finalizeClosedShops = async (db?: Queryable) => {
  const rows = await queryOne<{ count: number }>(
    `WITH marked AS (
       UPDATE products p SET deleted_at = now(), purge_after = now()
       FROM shops s
       WHERE s.id = p.shop_id AND s.closed_at IS NOT NULL AND s.restore_until <= now()
         AND p.deleted_at IS NULL
       RETURNING p.id
     )
     SELECT count(*)::int AS count FROM marked`,
    [],
    db,
  );
  return rows?.count ?? 0;
};

export interface ShopSettings {
  lowStockThreshold: number;
  closedAt: Date | null;
  restoreUntil: Date | null;
}

/** Owner-only settings and closing state of a shop. */
export const findShopSettings = (shopId: string, db?: Queryable) =>
  queryOne<ShopSettings>(
    `SELECT low_stock_threshold AS "lowStockThreshold", closed_at AS "closedAt",
            restore_until AS "restoreUntil"
     FROM shops WHERE id = $1`,
    [shopId],
    db,
  );
