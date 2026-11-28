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
