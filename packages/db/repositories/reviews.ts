import { PoolClient } from "pg";
import { query, queryOne, Queryable, withTransaction } from "../index";
import { liveProductSql, openShopSql } from "./visibility";

/**
 * Product and shop reviews. Only buyers who received an order containing the
 * product (or from the shop) may review it; each buyer has one review per
 * product or shop, which they can edit. The average rating and count stored
 * on the product or shop are recomputed in the same transaction, under a row
 * lock, so concurrent reviews never leave them out of date.
 */

export interface ReviewInput {
  rating: number;
  review: string | null;
}

export interface PublicReview {
  id: string;
  rating: number;
  review: string | null;
  /** First name only, to avoid publishing buyers' full names. */
  reviewerName: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OwnReview {
  rating: number;
  review: string | null;
  updatedAt: Date;
}

export type SaveReviewResult =
  | { status: "saved"; rating: number; reviewCount: number }
  | { status: "not_found" | "not_eligible" };

const PUBLIC_REVIEW_COLUMNS = `
  r.id, r.rating, r.review, split_part(trim(u.name), ' ', 1) AS "reviewerName",
  r.created_at AS "createdAt", r.updated_at AS "updatedAt"`;

/** Delivered shop orders of this buyer that contain the product. */
const BOUGHT_PRODUCT = `
  SELECT 1 FROM order_items oi
  JOIN shop_orders so ON so.id = oi.shop_order_id
  JOIN orders o ON o.id = so.order_id
  WHERE o.user_id = $1 AND oi.product_id = $2 AND so.status = 'delivered'`;

/** Delivered shop orders of this buyer from the shop. */
const BOUGHT_FROM_SHOP = `
  SELECT 1 FROM shop_orders so
  JOIN orders o ON o.id = so.order_id
  WHERE o.user_id = $1 AND so.shop_id = $2 AND so.status = 'delivered'`;

const recomputeProductRating = (client: PoolClient, productId: string) =>
  queryOne<{ rating: number; reviewCount: number }>(
    `UPDATE products p SET
       rating = COALESCE((SELECT round(avg(rating), 2) FROM product_reviews WHERE product_id = p.id), 0),
       review_count = (SELECT count(*) FROM product_reviews WHERE product_id = p.id)
     WHERE p.id = $1
     RETURNING rating::float8 AS rating, review_count AS "reviewCount"`,
    [productId],
    client,
  );

const recomputeShopRating = (client: PoolClient, shopId: string) =>
  queryOne<{ rating: number; reviewCount: number }>(
    `UPDATE shops s SET
       rating = COALESCE((SELECT round(avg(rating), 2) FROM shop_reviews WHERE shop_id = s.id), 0)
     WHERE s.id = $1
     RETURNING rating::float8 AS rating,
               (SELECT count(*)::int FROM shop_reviews WHERE shop_id = s.id) AS "reviewCount"`,
    [shopId],
    client,
  );

/** Products that buyers can see: only these can be reviewed or have public reviews. */
const LIVE_PRODUCT_BY_ID = `SELECT p.id FROM products p WHERE p.id = $1 AND ${liveProductSql("p")}`;
const OPEN_SHOP_BY_ID = `SELECT s.id FROM shops s WHERE s.id = $1 AND ${openShopSql("s")}`;

/** Whether buyers can see the product (for its public review list). */
export const isProductVisible = async (productId: string, db?: Queryable) =>
  (await queryOne(LIVE_PRODUCT_BY_ID, [productId], db)) !== null;

// ------------------------------------------------------------- products

/** Creates or updates the buyer's review of a product they received. */
export const saveProductReview = (userId: string, productId: string, input: ReviewInput) =>
  withTransaction(async (client): Promise<SaveReviewResult> => {
    // Locking the product serialises reviews of it, so the average stays exact.
    const product = await queryOne<{ id: string }>(
      `${LIVE_PRODUCT_BY_ID} FOR UPDATE OF p`,
      [productId],
      client,
    );
    if (!product) return { status: "not_found" };
    if (!(await queryOne(`${BOUGHT_PRODUCT} LIMIT 1`, [userId, productId], client))) {
      return { status: "not_eligible" };
    }
    await client.query(
      `INSERT INTO product_reviews (product_id, user_id, rating, review)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (product_id, user_id) DO UPDATE
         SET rating = EXCLUDED.rating, review = EXCLUDED.review`,
      [productId, userId, input.rating, input.review],
    );
    const totals = await recomputeProductRating(client, productId);
    return { status: "saved", ...totals! };
  });

export const listProductReviews = (
  productId: string,
  options: { limit: number; offset: number },
  db?: Queryable,
) =>
  query<PublicReview>(
    `SELECT ${PUBLIC_REVIEW_COLUMNS}
     FROM product_reviews r JOIN users u ON u.id = r.user_id
     WHERE r.product_id = $1
     ORDER BY r.created_at DESC, r.id
     LIMIT $2 OFFSET $3`,
    [productId, options.limit, options.offset],
    db,
  );

/**
 * Whether the buyer may review the product (the same rules as saving: a
 * delivered order, and the product still visible), and their review if any.
 */
export const getProductReviewState = async (userId: string, productId: string, db?: Queryable) => {
  const [eligible, live, own] = await Promise.all([
    queryOne(`${BOUGHT_PRODUCT} LIMIT 1`, [userId, productId], db),
    queryOne(LIVE_PRODUCT_BY_ID, [productId], db),
    queryOne<OwnReview>(
      `SELECT rating, review, updated_at AS "updatedAt"
       FROM product_reviews WHERE user_id = $1 AND product_id = $2`,
      [userId, productId],
      db,
    ),
  ]);
  return { canReview: eligible !== null && live !== null, review: own };
};

// ---------------------------------------------------------------- shops

/** Creates or updates the buyer's review of a shop they received an order from. */
export const saveShopReview = (userId: string, shopId: string, input: ReviewInput) =>
  withTransaction(async (client): Promise<SaveReviewResult> => {
    const shop = await queryOne<{ id: string }>(`${OPEN_SHOP_BY_ID} FOR UPDATE`, [shopId], client);
    if (!shop) return { status: "not_found" };
    if (!(await queryOne(`${BOUGHT_FROM_SHOP} LIMIT 1`, [userId, shopId], client))) {
      return { status: "not_eligible" };
    }
    await client.query(
      `INSERT INTO shop_reviews (shop_id, user_id, rating, review)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (shop_id, user_id) DO UPDATE
         SET rating = EXCLUDED.rating, review = EXCLUDED.review`,
      [shopId, userId, input.rating, input.review],
    );
    const totals = await recomputeShopRating(client, shopId);
    return { status: "saved", ...totals! };
  });

/** Whether the buyer may review the shop (delivered order, shop open), and their review if any. */
export const getShopReviewState = async (userId: string, shopId: string, db?: Queryable) => {
  const [eligible, open, own] = await Promise.all([
    queryOne(`${BOUGHT_FROM_SHOP} LIMIT 1`, [userId, shopId], db),
    queryOne(OPEN_SHOP_BY_ID, [shopId], db),
    queryOne<OwnReview>(
      `SELECT rating, review, updated_at AS "updatedAt"
       FROM shop_reviews WHERE user_id = $1 AND shop_id = $2`,
      [userId, shopId],
      db,
    ),
  ]);
  return { canReview: eligible !== null && open !== null, review: own };
};

// --------------------------------------------------------------- seller

export interface SellerReview extends PublicReview {
  /** Null for a review of the shop itself. `live` is false once buyers cannot see it. */
  product: { id: string; title: string; slug: string; live: boolean } | null;
}

/** Reviews of the seller's shop and of its products, newest first. */
export const listSellerReviews = (
  shopId: string,
  options: { limit: number; offset: number },
  db?: Queryable,
) =>
  query<SellerReview>(
    `SELECT * FROM (
       SELECT ${PUBLIC_REVIEW_COLUMNS},
              json_build_object('id', p.id, 'title', p.title, 'slug', p.slug,
                                'live', ${liveProductSql("p")}) AS product
       FROM product_reviews r
       JOIN products p ON p.id = r.product_id
       JOIN users u ON u.id = r.user_id
       WHERE p.shop_id = $1
       UNION ALL
       SELECT ${PUBLIC_REVIEW_COLUMNS}, NULL::json AS product
       FROM shop_reviews r JOIN users u ON u.id = r.user_id
       WHERE r.shop_id = $1
     ) reviews
     ORDER BY "createdAt" DESC, id
     LIMIT $2 OFFSET $3`,
    [shopId, options.limit, options.offset],
    db,
  );
