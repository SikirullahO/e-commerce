import { isPgError, PG_ERROR, queryOne, Queryable } from "../index";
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
