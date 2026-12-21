import { query, queryOne, Queryable, withTransaction } from "../index";
import { effectivePriceSql, liveProductSql } from "./visibility";

export const MAX_LINE_QUANTITY = 99;
export const MAX_CART_LINES = 50;

export interface CartLine {
  id: string;
  productId: string;
  quantity: number;
  selectedColor: string | null;
  selectedSize: string | null;
  title: string;
  slug: string;
  imageUrl: string | null;
  shopId: string;
  shopName: string;
  currency: string;
  /** Current sale price, in minor units, read from the product. */
  unitPriceMinor: number;
  stock: number;
  /** False when the product was deleted, unpublished or is out of stock. */
  available: boolean;
}

export interface CartLineOptions {
  selectedColor?: string | null;
  selectedSize?: string | null;
}

export class CartLimitError extends Error {
  constructor() {
    super(`A cart can hold at most ${MAX_CART_LINES} different items`);
  }
}

export class ProductUnavailableError extends Error {
  constructor() {
    super("This product is not available");
  }
}

/** Every line with live product data, in one query. */
export const getCart = (userId: string, db?: Queryable) =>
  query<CartLine>(
    `SELECT c.id, c.product_id AS "productId", c.quantity,
            c.selected_color AS "selectedColor", c.selected_size AS "selectedSize",
            p.title, p.slug,
            (SELECT i.url FROM product_images i WHERE i.product_id = p.id
             ORDER BY i.position LIMIT 1) AS "imageUrl",
            p.shop_id AS "shopId", s.name AS "shopName",
            p.currency, ${effectivePriceSql("p")} AS "unitPriceMinor", p.stock,
            (${liveProductSql("p")} AND p.stock > 0) AS available
     FROM cart_items c
     JOIN products p ON p.id = c.product_id
     JOIN shops s ON s.id = p.shop_id
     WHERE c.user_id = $1
     ORDER BY c.created_at, c.id`,
    [userId],
    db,
  );

const isLive = async (productId: string, db: Queryable) =>
  (await queryOne<{ id: string }>(
    `SELECT p.id FROM products p WHERE p.id = $1 AND ${liveProductSql("p")}`,
    [productId],
    db,
  )) !== null;

/**
 * Adds a product to the cart, or increases the quantity of the matching
 * line. Quantities are capped at MAX_LINE_QUANTITY; stock is re-checked at
 * checkout, where it is reserved.
 */
export const addToCart = (
  userId: string,
  productId: string,
  quantity: number,
  options: CartLineOptions = {},
) =>
  withTransaction((client) =>
    addToCartIn(client, userId, productId, quantity, options),
  );

/** Locks the buyer's cart for changes until the transaction ends. */
export const lockCart = async (client: Queryable, userId: string) => {
  await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
};

/** The quantity of one cart line (0 if there is none). */
export const cartLineQuantity = async (
  userId: string,
  productId: string,
  options: CartLineOptions = {},
  db?: Queryable,
) =>
  (
    await queryOne<{ quantity: number }>(
      `SELECT quantity FROM cart_items WHERE user_id = $1 AND product_id = $2
       AND selected_color IS NOT DISTINCT FROM $3 AND selected_size IS NOT DISTINCT FROM $4`,
      [
        userId,
        productId,
        options.selectedColor ?? null,
        options.selectedSize ?? null,
      ],
      db,
    )
  )?.quantity ?? 0;

/** addToCart inside the caller's transaction. */
export const addToCartIn = async (
  client: Queryable,
  userId: string,
  productId: string,
  quantity: number,
  options: CartLineOptions = {},
) => {
  // Serialise cart changes per buyer so the line limit holds.
  await lockCart(client, userId);
  if (!(await isLive(productId, client))) throw new ProductUnavailableError();

  const color = options.selectedColor ?? null;
  const size = options.selectedSize ?? null;

  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM cart_items WHERE user_id = $1 AND product_id = $2
       AND selected_color IS NOT DISTINCT FROM $3
       AND selected_size IS NOT DISTINCT FROM $4`,
    [userId, productId, color, size],
    client,
  );
  if (!existing) {
    const lines = await queryOne<{ count: number }>(
      "SELECT count(*)::int AS count FROM cart_items WHERE user_id = $1",
      [userId],
      client,
    );
    if ((lines?.count ?? 0) >= MAX_CART_LINES) throw new CartLimitError();
  }

  await client.query(
    `INSERT INTO cart_items (user_id, product_id, quantity, selected_color, selected_size)
       VALUES ($1, $2, LEAST($3::int, $6::int), $4, $5)
       ON CONFLICT ON CONSTRAINT cart_items_unique_line DO UPDATE
         SET quantity = LEAST(cart_items.quantity + EXCLUDED.quantity, $6::int)`,
    [userId, productId, quantity, color, size, MAX_LINE_QUANTITY],
  );
};

/** Sets a line's quantity. Returns false if the line is not in the buyer's cart. */
export const setCartLineQuantity = async (
  userId: string,
  lineId: string,
  quantity: number,
  db?: Queryable,
): Promise<boolean> => {
  const row = await queryOne<{ id: string }>(
    `UPDATE cart_items SET quantity = LEAST($3::int, $4::int)
     WHERE id = $1 AND user_id = $2 RETURNING id`,
    [lineId, userId, quantity, MAX_LINE_QUANTITY],
    db,
  );
  return row !== null;
};

/** Removes a line. Returns false if it is not in the buyer's cart. */
export const removeCartLine = async (
  userId: string,
  lineId: string,
  db?: Queryable,
): Promise<boolean> => {
  const row = await queryOne<{ id: string }>(
    "DELETE FROM cart_items WHERE id = $1 AND user_id = $2 RETURNING id",
    [lineId, userId],
    db,
  );
  return row !== null;
};

export const clearCart = async (userId: string, db?: Queryable) => {
  await query("DELETE FROM cart_items WHERE user_id = $1", [userId], db);
};

export interface GuestCartLine extends CartLineOptions {
  productId: string;
  quantity: number;
}

/**
 * Merges a cart kept in the browser before sign-in. Lines for products that
 * no longer exist or are unavailable are ignored; quantities are capped.
 */
export const mergeGuestCart = async (
  userId: string,
  lines: GuestCartLine[],
) => {
  for (const line of lines) {
    try {
      await addToCart(userId, line.productId, line.quantity, line);
    } catch (error) {
      if (error instanceof ProductUnavailableError) continue;
      if (error instanceof CartLimitError) break;
      throw error;
    }
  }
};
