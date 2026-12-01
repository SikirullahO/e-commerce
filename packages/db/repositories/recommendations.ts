import { query, queryOne, Queryable, withTransaction } from "../index";
import { liveProductSql, effectivePriceSql } from "./visibility";

/**
 * Recommendations from real browsing and purchase data, in plain SQL with
 * readable weights (no opaque model). Every recommendation:
 * - is a product buyers can see and buy now, in stock;
 * - comes with a reason the shopper can read;
 * - uses a buyer's own history only if they have personalisation on, and
 *   other buyers' activity only in aggregate and only from buyers who have it on.
 */

/** How much each kind of interaction says about interest. */
export const SIGNAL_WEIGHTS = { product_view: 1, add_to_wishlist: 3, add_to_cart: 4, purchase: 6 } as const;
/** At most this many recommendations from one shop in a list, for variety. */
export const PER_SHOP_LIMIT = 2;

export type ReasonKind =
  | "because_you_viewed"
  | "goes_with_cart"
  | "popular_in_category"
  | "bought_together"
  | "viewed_together"
  | "similar_item"
  | "trending";

export interface Recommendation {
  productId: string;
  reason: ReasonKind;
  /** The product or category the reason refers to, if any. */
  basedOn: string | null;
  score: number;
}

const LIVE = liveProductSql("p");

/** Orders that count as purchases: paid online, or confirmed to pay on delivery, not cancelled. */
const PURCHASES = `
  SELECT o.user_id, oi.product_id, o.created_at AS at
  FROM order_items oi
  JOIN shop_orders so ON so.id = oi.shop_order_id AND so.status <> 'cancelled'
  JOIN orders o ON o.id = so.order_id AND o.status IN ('paid', 'confirmed')
  WHERE oi.product_id IS NOT NULL`;

/** Who interacted with what, from buyers who allow personalisation (any time). */
const INTERACTIONS = `
  SELECT DISTINCT ua.user_id, ua.product_id FROM user_actions ua
  JOIN users u ON u.id = ua.user_id AND u.personalization_enabled
  WHERE ua.product_id IS NOT NULL
  UNION
  SELECT b.user_id, b.product_id FROM (${PURCHASES}) b
  JOIN users u ON u.id = b.user_id AND u.personalization_enabled`;

/** One buyer's weighted interest per product, newer activity counting more. $1 = user id. */
const MY_SIGNALS = `
  SELECT product_id, sum(weight * exp(-extract(epoch FROM now() - at) / (30 * 86400)))::float8 AS weight
  FROM (
    SELECT ua.product_id, ua.occurred_at AS at,
           CASE ua.action WHEN 'product_view' THEN ${SIGNAL_WEIGHTS.product_view}
                          WHEN 'add_to_wishlist' THEN ${SIGNAL_WEIGHTS.add_to_wishlist}
                          WHEN 'add_to_cart' THEN ${SIGNAL_WEIGHTS.add_to_cart}
                          WHEN 'purchase' THEN ${SIGNAL_WEIGHTS.purchase} END AS weight
    FROM user_actions ua WHERE ua.user_id = $1 AND ua.product_id IS NOT NULL
    UNION ALL
    SELECT product_id, at, ${SIGNAL_WEIGHTS.purchase} FROM (${PURCHASES}) mine WHERE mine.user_id = $1
  ) s
  WHERE weight IS NOT NULL
  GROUP BY product_id`;

/** Activity over the last two weeks, per product. */
const TRENDING_SCORES = `
  SELECT p.id AS product_id,
         (COALESCE(recent.views, 0) + 3 * COALESCE(recent.carts, 0) + 6 * COALESCE(sold.units, 0)
          + 0.1 * p.total_sales)::float8 AS score
  FROM products p
  LEFT JOIN (
    SELECT product_id,
           count(*) FILTER (WHERE action = 'product_view') AS views,
           count(*) FILTER (WHERE action = 'add_to_cart') AS carts
    FROM user_actions WHERE occurred_at > now() - interval '14 days' GROUP BY product_id
  ) recent ON recent.product_id = p.id
  LEFT JOIN (
    SELECT product_id, count(*) AS units FROM (${PURCHASES}) b WHERE b.at > now() - interval '14 days' GROUP BY product_id
  ) sold ON sold.product_id = p.id
  WHERE ${LIVE} AND p.stock > 0`;

/**
 * Keeps the best `limit` candidates with at most PER_SHOP_LIMIT per shop.
 * `ranked` must have product_id, reason, based_on, score.
 */
const diversify = (ranked: string, limit: string) => `
  SELECT product_id AS "productId", reason, based_on AS "basedOn", score FROM (
    SELECT r.*, row_number() OVER (PARTITION BY p.shop_id ORDER BY r.score DESC, r.product_id) AS in_shop
    FROM (${ranked}) r JOIN products p ON p.id = r.product_id
    WHERE ${LIVE} AND p.stock > 0
  ) x
  WHERE in_shop <= ${PER_SHOP_LIMIT}
  ORDER BY score DESC, product_id
  LIMIT ${limit}`;

/** What is popular right now, for everyone (also the fallback for new buyers). */
export const trendingProducts = (limit: number, exclude: string[] = [], db?: Queryable) =>
  query<Recommendation>(
    diversify(
      `SELECT t.product_id, 'trending' AS reason, NULL::text AS based_on, t.score
       FROM (${TRENDING_SCORES}) t WHERE NOT (t.product_id = ANY ($2::uuid[]))`,
      "$1",
    ),
    [limit, exclude],
    db,
  );

/** Whether the buyer allows their activity to be used. */
const allowsPersonalization = async (userId: string, db?: Queryable) =>
  (await queryOne<{ enabled: boolean }>("SELECT personalization_enabled AS enabled FROM users WHERE id = $1", [userId], db))
    ?.enabled ?? false;

/**
 * Recommendations for one buyer: products that buyers with similar activity
 * engaged with, and popular products in the categories they look at most.
 * Products they bought, have in their cart or have already looked at are
 * left out (they are not new to them). Topped up with trending products;
 * only trending if personalisation is off.
 */
export const recommendForUser = async (userId: string, limit: number, db?: Queryable): Promise<Recommendation[]> => {
  const owned = (
    await query<{ productId: string }>(
      `SELECT product_id AS "productId" FROM cart_items WHERE user_id = $1
       UNION SELECT product_id FROM (${PURCHASES}) b WHERE b.user_id = $1
       UNION SELECT product_id FROM user_actions WHERE user_id = $1 AND product_id IS NOT NULL`,
      [userId],
      db,
    )
  ).map((row) => row.productId);

  let personal: Recommendation[] = [];
  if (await allowsPersonalization(userId, db)) {
    personal = await query<Recommendation>(
      `WITH my AS (${MY_SIGNALS}),
       inter AS (${INTERACTIONS}),
       -- Products other buyers engaged with alongside the ones this buyer did.
       co AS (
         SELECT b.product_id, sum(my.weight)::float8 AS score,
                (array_agg(a.product_id ORDER BY my.weight DESC))[1] AS via
         FROM my
         JOIN inter a ON a.product_id = my.product_id AND a.user_id <> $1
         JOIN inter b ON b.user_id = a.user_id AND b.product_id <> a.product_id
         GROUP BY b.product_id
       ),
       -- The buyer's three strongest categories.
       cats AS (
         SELECT p.category, sum(my.weight)::float8 AS weight
         FROM my JOIN products p ON p.id = my.product_id
         GROUP BY p.category ORDER BY weight DESC LIMIT 3
       ),
       in_cats AS (
         SELECT p.id AS product_id, (cats.weight * 0.2 * (1 + ln(1 + p.total_sales)))::float8 AS score, cats.category
         FROM products p JOIN cats ON cats.category = p.category
       ),
       candidates AS (
         SELECT co.product_id, 'because_you_viewed' AS reason, vp.title AS based_on, co.score * 2 AS score
         FROM co JOIN products vp ON vp.id = co.via
         UNION ALL
         SELECT product_id, 'popular_in_category', category, score FROM in_cats
       ),
       best AS (
         -- One row per product: its scores added up, explained by its strongest reason.
         SELECT DISTINCT ON (c.product_id) c.product_id, c.reason, c.based_on,
                sum(c.score) OVER (PARTITION BY c.product_id) AS score
         FROM candidates c
         WHERE NOT (c.product_id = ANY ($3::uuid[]))
           AND c.product_id NOT IN (SELECT product_id FROM my)
         ORDER BY c.product_id, c.score DESC
       )
       ${diversify("SELECT * FROM best", "$2")}`,
      [userId, limit, owned],
      db,
    );
  }
  if (personal.length >= limit) return personal;
  const fill = await trendingProducts(limit - personal.length, [...owned, ...personal.map((r) => r.productId)], db);
  return [...personal, ...fill];
};

/**
 * Products like this one: same category (same subcategory first), close in
 * price, and ones shoppers looked at together with it.
 */
export const similarProducts = (productId: string, limit: number, db?: Queryable) =>
  query<Recommendation>(
    `WITH target AS (
       SELECT id, category, sub_category, ${effectivePriceSql("t")} AS price
       FROM products t WHERE t.id = $1
     ),
     inter AS (${INTERACTIONS}),
     together AS (
       SELECT b.product_id, count(DISTINCT a.user_id) AS shoppers
       FROM inter a JOIN inter b ON b.user_id = a.user_id AND b.product_id <> a.product_id
       WHERE a.product_id = $1
       GROUP BY b.product_id
     ),
     ranked AS (
       SELECT p.id AS product_id,
              CASE WHEN COALESCE(tg.shoppers, 0) > 0 THEN 'viewed_together' ELSE 'similar_item' END AS reason,
              CASE WHEN COALESCE(tg.shoppers, 0) > 0 THEN NULL ELSE p.sub_category END AS based_on,
              (3 * COALESCE(tg.shoppers, 0)
               + CASE WHEN p.sub_category = target.sub_category THEN 2 ELSE 0 END
               + GREATEST(0, 1 - abs(ln(${effectivePriceSql("p")}::float8 / GREATEST(target.price, 1)::float8)))
               + 0.05 * ln(1 + p.total_sales) + 0.1 * p.rating)::float8 AS score
       FROM products p
       JOIN target ON p.category = target.category AND p.id <> target.id
       LEFT JOIN together tg ON tg.product_id = p.id
     )
     ${diversify("SELECT * FROM ranked", "$2")}`,
    [productId, limit],
    db,
  );

/** Products bought by the same shoppers as this one (complementary items). */
export const boughtTogether = (productId: string, limit: number, db?: Queryable) =>
  query<Recommendation>(
    `WITH buys AS (
       SELECT DISTINCT b.user_id, b.product_id FROM (${PURCHASES}) b
       JOIN users u ON u.id = b.user_id AND u.personalization_enabled
     ),
     ranked AS (
       SELECT other.product_id, 'bought_together' AS reason, count(DISTINCT other.user_id)::text AS based_on,
              count(DISTINCT other.user_id)::float8 AS score
       FROM buys mine JOIN buys other ON other.user_id = mine.user_id AND other.product_id <> mine.product_id
       WHERE mine.product_id = $1
       GROUP BY other.product_id
     )
     ${diversify("SELECT * FROM ranked", "$2")}`,
    [productId, limit],
    db,
  );

/**
 * For what is in the buyer's cart now (their current intent): items bought
 * or viewed with those products, else popular items in the same categories.
 */
export const recommendForCart = async (userId: string, limit: number, db?: Queryable) =>
  query<Recommendation>(
    `WITH cart AS (
       SELECT c.product_id, p.title, p.category FROM cart_items c JOIN products p ON p.id = c.product_id WHERE c.user_id = $1
     ),
     inter AS (${INTERACTIONS}),
     together AS (
       SELECT b.product_id, count(DISTINCT a.user_id)::float8 * 2 AS score,
              (array_agg(cart.title ORDER BY cart.title))[1] AS based_on
       FROM cart
       JOIN inter a ON a.product_id = cart.product_id AND a.user_id <> $1
       JOIN inter b ON b.user_id = a.user_id AND b.product_id <> a.product_id
       GROUP BY b.product_id
     ),
     in_cats AS (
       SELECT p.id AS product_id, (0.2 * (1 + ln(1 + p.total_sales)))::float8 AS score, p.category AS based_on
       FROM products p WHERE p.category IN (SELECT category FROM cart)
     ),
     candidates AS (
       SELECT product_id, 'goes_with_cart' AS reason, based_on, score FROM together
       UNION ALL
       SELECT product_id, 'popular_in_category', based_on, score FROM in_cats
     ),
     best AS (
       SELECT DISTINCT ON (c.product_id) c.product_id, c.reason, c.based_on,
              sum(c.score) OVER (PARTITION BY c.product_id) AS score
       FROM candidates c WHERE c.product_id NOT IN (SELECT product_id FROM cart)
       ORDER BY c.product_id, c.score DESC
     )
     ${diversify("SELECT * FROM best", "$2")}`,
    [userId, limit],
    db,
  );

// --------------------------------------------------------- personalisation

export interface PersonalizationSummary {
  enabled: boolean;
  /** Categories inferred from activity (guesses, not stated preferences). */
  inferredInterests: { category: string; strength: number }[];
  recentlyViewed: { productId: string; title: string; slug: string; viewedAt: Date }[];
  activityCount: number;
}

/** What Ebuy uses to personalise for this buyer, so they can see and manage it. */
export const getPersonalization = async (userId: string, db?: Queryable): Promise<PersonalizationSummary> => {
  const enabled = await allowsPersonalization(userId, db);
  const [interests, recent, count] = await Promise.all([
    query<{ category: string; strength: number }>(
      `WITH my AS (${MY_SIGNALS})
       SELECT p.category, round(sum(my.weight)::numeric, 1)::float8 AS strength
       FROM my JOIN products p ON p.id = my.product_id
       GROUP BY p.category ORDER BY strength DESC LIMIT 5`,
      [userId],
      db,
    ),
    query<{ productId: string; title: string; slug: string; viewedAt: Date }>(
      `SELECT DISTINCT ON (ua.product_id) ua.product_id AS "productId", p.title, p.slug, ua.occurred_at AS "viewedAt"
       FROM user_actions ua JOIN products p ON p.id = ua.product_id
       WHERE ua.user_id = $1 AND ua.action = 'product_view' AND p.deleted_at IS NULL
       ORDER BY ua.product_id, ua.occurred_at DESC`,
      [userId],
      db,
    ),
    queryOne<{ n: number }>("SELECT count(*)::int AS n FROM user_actions WHERE user_id = $1", [userId], db),
  ]);
  return {
    enabled,
    inferredInterests: interests,
    recentlyViewed: recent.sort((a, b) => b.viewedAt.getTime() - a.viewedAt.getTime()).slice(0, 12),
    activityCount: count?.n ?? 0,
  };
};

/** Deletes the buyer's browsing history and visit profile (purchases stay: they are orders). */
export const clearActivity = (userId: string) =>
  withTransaction(async (client) => {
    await client.query("DELETE FROM user_actions WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM user_analytics WHERE user_id = $1", [userId]);
  });

/** Turns personalisation on or off. Turning it off also deletes the activity kept so far. */
export const setPersonalization = (userId: string, enabled: boolean) =>
  withTransaction(async (client) => {
    await client.query("UPDATE users SET personalization_enabled = $2 WHERE id = $1", [userId, enabled]);
    if (!enabled) {
      await client.query("DELETE FROM user_actions WHERE user_id = $1", [userId]);
      await client.query("DELETE FROM user_analytics WHERE user_id = $1", [userId]);
    }
  });

// ------------------------------------------------------------------ seller

export type InsightKind = "low_conversion" | "abandoned_in_cart" | "restock_soon" | "out_of_stock_demand" | "no_views";

export interface ProductInsight {
  productId: string;
  title: string;
  kind: InsightKind;
  views: number;
  cartAdds: number;
  purchases: number;
  unitsSold30d: number;
  stock: number;
}

/**
 * Suggestions for a seller's live products from their real numbers. Each
 * product gets at most one suggestion: the most pressing.
 */
export const productInsights = (shopId: string, db?: Queryable) =>
  query<ProductInsight>(
    `WITH stats AS (
       SELECT p.id, p.title, p.stock, p.created_at, s.low_stock_threshold,
              COALESCE(pa.views, 0)::int AS views, COALESCE(pa.cart_adds, 0)::int AS cart_adds,
              COALESCE(pa.purchases, 0)::int AS purchases, pa.last_viewed_at,
              COALESCE((SELECT sum(oi.quantity) FROM order_items oi
                        JOIN shop_orders so ON so.id = oi.shop_order_id AND so.status <> 'cancelled'
                        JOIN orders o ON o.id = so.order_id AND o.status IN ('paid', 'confirmed')
                        WHERE oi.product_id = p.id AND o.created_at > now() - interval '30 days'), 0)::int AS sold30
       FROM products p
       JOIN shops s ON s.id = p.shop_id
       LEFT JOIN product_analytics pa ON pa.product_id = p.id
       WHERE p.shop_id = $1 AND ${LIVE}
     )
     SELECT id AS "productId", title, kind, views, cart_adds AS "cartAdds", purchases,
            sold30 AS "unitsSold30d", stock
     FROM (
       SELECT stats.*,
              CASE
                WHEN stock = 0 AND sold30 > 0 THEN 'out_of_stock_demand'
                WHEN sold30 >= 3 AND stock <= GREATEST(low_stock_threshold, sold30 / 2) THEN 'restock_soon'
                WHEN cart_adds >= 5 AND purchases * 5 < cart_adds THEN 'abandoned_in_cart'
                WHEN views >= 20 AND purchases * 50 < views THEN 'low_conversion'
                WHEN created_at < now() - interval '14 days'
                     AND (last_viewed_at IS NULL OR last_viewed_at < now() - interval '30 days') THEN 'no_views'
              END AS kind,
              CASE
                WHEN stock = 0 AND sold30 > 0 THEN 1
                WHEN sold30 >= 3 AND stock <= GREATEST(low_stock_threshold, sold30 / 2) THEN 2
                WHEN cart_adds >= 5 AND purchases * 5 < cart_adds THEN 3
                WHEN views >= 20 AND purchases * 50 < views THEN 4
                ELSE 5
              END AS priority
       FROM stats
     ) x
     WHERE kind IS NOT NULL
     ORDER BY priority, sold30 DESC, views DESC
     LIMIT 20`,
    [shopId],
    db,
  );
