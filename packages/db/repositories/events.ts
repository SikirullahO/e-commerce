import { query, queryOne, Queryable } from "../index";

/**
 * Events are limited-time offers on a seller's own product: an offer price
 * that applies between a start and an end time (see effectivePriceSql).
 */

export interface ShopEvent {
  productId: string;
  title: string;
  slug: string;
  imageUrl: string | null;
  currency: string;
  /** The normal selling price, outside the event. */
  salePriceMinor: number;
  regularPriceMinor: number;
  /** Null for older offers created without a separate price. */
  offerPriceMinor: number | null;
  startsAt: Date;
  endsAt: Date;
  stock: number;
}

export interface EventInput {
  offerPriceMinor: number;
  startsAt: Date;
  endsAt: Date;
}

export type SetEventResult = "saved" | "not_found" | "price_not_lower";

/**
 * Puts an event on one of the shop's products, replacing any earlier one.
 * The offer price must be below the product's normal selling price.
 */
export const setProductEvent = async (
  shopId: string,
  productId: string,
  input: EventInput,
  db?: Queryable,
): Promise<SetEventResult> => {
  const updated = await queryOne<{ id: string }>(
    `UPDATE products
     SET offer_price_minor = $3, starting_date = $4, ending_date = $5
     WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL AND $3 < sale_price_minor
     RETURNING id`,
    [productId, shopId, input.offerPriceMinor, input.startsAt, input.endsAt],
    db,
  );
  if (updated) return "saved";
  const exists = await queryOne<{ id: string }>(
    "SELECT id FROM products WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL",
    [productId, shopId],
    db,
  );
  return exists ? "price_not_lower" : "not_found";
};

/**
 * Ends an event now: a running one stops, an upcoming one never starts. It
 * stays in the list as ended. False when the product has no event.
 */
export const endProductEvent = async (shopId: string, productId: string, db?: Queryable) =>
  (await queryOne<{ id: string }>(
    `UPDATE products
     SET starting_date = LEAST(starting_date, now()), ending_date = LEAST(ending_date, now())
     WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL AND starting_date IS NOT NULL
     RETURNING id`,
    [productId, shopId],
    db,
  )) !== null;

/** The shop's events, latest ending first. */
export const listShopEvents = (shopId: string, db?: Queryable) =>
  query<ShopEvent>(
    `SELECT p.id AS "productId", p.title, p.slug,
            (SELECT i.url FROM product_images i WHERE i.product_id = p.id
             ORDER BY i.position LIMIT 1) AS "imageUrl",
            p.currency, p.sale_price_minor AS "salePriceMinor",
            p.regular_price_minor AS "regularPriceMinor",
            p.offer_price_minor AS "offerPriceMinor",
            p.starting_date AS "startsAt", p.ending_date AS "endsAt", p.stock
     FROM products p
     WHERE p.shop_id = $1 AND p.deleted_at IS NULL AND p.starting_date IS NOT NULL
     ORDER BY p.ending_date DESC, p.id`,
    [shopId],
    db,
  );
