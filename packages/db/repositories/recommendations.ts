import { query, queryOne, Queryable, withTransaction } from "../index";
import { liveProductSql, effectivePriceSql } from "./visibility";

/**
 * Recommendations from real browsing and purchase data, in plain SQL with
 * readable weights (no opaque model). Every recommendation:
 * - is a product buyers can see and buy now, in stock;
 * - comes with a reason the shopper can read;
 * - uses a buyer's own history only if they have personalisation on;
 * - uses other buyers' activity only in aggregate (at least MIN_SHOPPERS
 *   different shoppers behind any "shoppers also…" link) and only from
 *   buyers who have personalisation on.
 */

/** How much each kind of interaction says about interest. */
export const SIGNAL_WEIGHTS = { product_view: 1, add_to_wishlist: 3, add_to_cart: 4, purchase: 6 } as const;
/** At most this many recommendations from one shop in a list, for variety. */
export const PER_SHOP_LIMIT = 2;
/** A "shoppers also…" link needs this many different shoppers, so no one person's activity shows. */
export const MIN_SHOPPERS = 3;

export type ReasonKind =
  | "based_on_your_interest"
  | "goes_with_cart"
  | "popular_in_category"
  | "bought_together"
  | "liked_together"
  | "similar_item"
  | "trending";

export interface Recommendation {
  productId: string;
  shopId: string;
  reason: ReasonKind;
  /** The product or category the reason refers to, if any. */
  basedOn: string | null;
  score: number;
}

const LIVE = liveProductSql("p");

/** Order lines that count as purchases: paid online or confirmed pay-on-delivery, not cancelled. */
const PURCHASE_LINES = `
  order_items oi
  JOIN shop_orders so ON so.id = oi.shop_order_id AND so.status <> 'cancelled'
  JOIN orders o ON o.id = so.order_id AND o.status IN ('paid', 'confirmed')`;

/**
 * Distinct (user_id, product_id) interactions, from buyers who allow
 * personalisation, narrowed by `actions` (on user_actions ua) and
 * `purchases` (on the order lines oi and o) so indexes are used.
 */
const interactions = (actions: string, purchases: string) => `
  SELECT DISTINCT x.user_id, x.product_id FROM (
    SELECT ua.user_id, ua.product_id FROM user_actions ua WHERE ua.product_id IS NOT NULL AND ${actions}
    UNION ALL
    SELECT o.user_id, oi.product_id FROM ${PURCHASE_LINES} WHERE oi.product_id IS NOT NULL AND ${purchases}
  ) x
  JOIN users u ON u.id = x.user_id AND u.personalization_enabled`;

/**
 * CTEs finding products engaged with by the shoppers who engaged with the
 * seed products, starting from the seeds' own shoppers (not all activity).
 * `linked` has one row per (other product, seed) with how many distinct
 * shoppers link them, at least MIN_SHOPPERS. `exclude` is a user id (the
 * buyer asking) or NULL.
 */
const coInterest = (seeds: string, exclude: string) => `
  peers AS (
    ${interactions(`ua.product_id IN (${seeds})`, `oi.product_id IN (${seeds})`)}
  ),
  their AS (
    ${interactions(
      `ua.user_id IN (SELECT user_id FROM peers WHERE user_id IS DISTINCT FROM ${exclude})`,
      `o.user_id IN (SELECT user_id FROM peers WHERE user_id IS DISTINCT FROM ${exclude})`,
    )}
  ),
  linked AS (
    SELECT t.product_id, p.product_id AS via, count(DISTINCT t.user_id) AS shoppers
    FROM peers p
    JOIN their t ON t.user_id = p.user_id AND t.product_id <> p.product_id
    WHERE p.user_id IS DISTINCT FROM ${exclude}
    GROUP BY t.product_id, p.product_id
    HAVING count(DISTINCT t.user_id) >= ${MIN_SHOPPERS}
  )`;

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
    SELECT oi.product_id, o.created_at, ${SIGNAL_WEIGHTS.purchase}
    FROM ${PURCHASE_LINES} WHERE o.user_id = $1 AND oi.product_id IS NOT NULL
  ) s
  WHERE weight IS NOT NULL
  GROUP BY product_id`;

/**
 * Activity over the last two weeks, per product, counting each shopper once
 * per kind of activity (one account cannot push a product up by repeating).
 */
const TRENDING_SCORES = `
  SELECT p.id AS product_id,
         (COALESCE(recent.viewers, 0) + 3 * COALESCE(recent.carters, 0) + 6 * COALESCE(sold.buyers, 0)
          + 0.1 * p.total_sales)::float8 AS score
  FROM products p
  LEFT JOIN (
    SELECT product_id,
           count(DISTINCT user_id) FILTER (WHERE action = 'product_view') AS viewers,
           count(DISTINCT user_id) FILTER (WHERE action = 'add_to_cart') AS carters
    FROM user_actions WHERE occurred_at > now() - interval '14 days' GROUP BY product_id
  ) recent ON recent.product_id = p.id
  LEFT JOIN (
    SELECT oi.product_id, count(DISTINCT o.user_id) AS buyers FROM ${PURCHASE_LINES}
    WHERE o.created_at > now() - interval '14 days' GROUP BY oi.product_id
  ) sold ON sold.product_id = p.id
  WHERE ${LIVE} AND p.stock > 0`;

/**
 * Keeps the best `limit` candidates with at most PER_SHOP_LIMIT per shop.
 * `ranked` must have product_id, reason, based_on, score.
 */
const diversify = (ranked: string, limit: string) => `
  SELECT product_id AS "productId", shop_id AS "shopId", reason, based_on AS "basedOn", score FROM (
    SELECT r.product_id, r.reason, r.based_on, r.score, p.shop_id,
           row_number() OVER (PARTITION BY p.shop_id ORDER BY r.score DESC, r.product_id) AS in_shop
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

/** Adds `more` to `list` without passing PER_SHOP_LIMIT for any shop, up to `limit`. */
const mergeDiverse = (list: Recommendation[], more: Recommendation[], limit: number) => {
  const perShop = new Map<string, number>();
  for (const item of list) perShop.set(item.shopId, (perShop.get(item.shopId) ?? 0) + 1);
  const merged = [...list];
  for (const item of more) {
    if (merged.length >= limit) break;
    if ((perShop.get(item.shopId) ?? 0) >= PER_SHOP_LIMIT) continue;
    perShop.set(item.shopId, (perShop.get(item.shopId) ?? 0) + 1);
    merged.push(item);
  }
  return merged;
};

/**
 * Recommendations for one buyer: products that shoppers with the same
 * interests engaged with, and popular products in the categories the buyer
 * engages with most. Products they bought, have in their cart or have
 * already looked at are left out (they are not new to them). Topped up with
 * trending products; only trending if personalisation is off.
 */
export const recommendForUser = async (userId: string, limit: number, db?: Queryable): Promise<Recommendation[]> => {
  const seen = (
    await query<{ productId: string }>(
      `SELECT product_id AS "productId" FROM cart_items WHERE user_id = $1
       UNION SELECT oi.product_id FROM ${PURCHASE_LINES} WHERE o.user_id = $1 AND oi.product_id IS NOT NULL
       UNION SELECT product_id FROM user_actions WHERE user_id = $1 AND product_id IS NOT NULL`,
      [userId],
      db,
    )
  ).map((row) => row.productId);

  let personal: Recommendation[] = [];
  if (await allowsPersonalization(userId, db)) {
    personal = await query<Recommendation>(
      `WITH my AS (${MY_SIGNALS}),
       ${coInterest("SELECT product_id FROM my", "$1::uuid")},
       co AS (
         SELECT l.product_id, sum(my.weight * l.shoppers)::float8 AS score,
                (array_agg(l.via ORDER BY my.weight DESC))[1] AS via
         FROM linked l JOIN my ON my.product_id = l.via
         GROUP BY l.product_id
       ),
       -- The buyer's three strongest categories.
       cats AS (
         SELECT p.category, sum(my.weight)::float8 AS weight
         FROM my JOIN products p ON p.id = my.product_id
         GROUP BY p.category ORDER BY weight DESC LIMIT 3
       ),
       candidates AS (
         SELECT co.product_id, 'based_on_your_interest' AS reason, vp.title AS based_on, co.score * 2 AS score
         FROM co JOIN products vp ON vp.id = co.via
         UNION ALL
         SELECT p.id, 'popular_in_category', cats.category,
                (cats.weight * 0.2 * (1 + ln(1 + p.total_sales)))::float8
         FROM products p JOIN cats ON cats.category = p.category
       ),
       best AS (
         -- One row per product: its scores added up, explained by its strongest reason.
         SELECT DISTINCT ON (c.product_id) c.product_id, c.reason, c.based_on,
                sum(c.score) OVER (PARTITION BY c.product_id) AS score
         FROM candidates c
         WHERE NOT (c.product_id = ANY ($3::uuid[]))
         ORDER BY c.product_id, c.score DESC
       )
       ${diversify("SELECT * FROM best", "$2")}`,
      [userId, limit, seen],
      db,
    );
  }
  if (personal.length >= limit) return personal;
  // Fetch extra so the per-shop limit across both lists can still fill the row.
  const fill = await trendingProducts(limit * 2, [...seen, ...personal.map((r) => r.productId)], db);
  return mergeDiverse(personal, fill, limit);
};

/**
 * Products like this one: same category (same subcategory first), close in
 * price, and ones that shoppers interested in it also liked.
 */
export const similarProducts = (productId: string, limit: number, db?: Queryable) =>
  query<Recommendation>(
    `WITH target AS (
       SELECT id, category, sub_category, ${effectivePriceSql("t")} AS price
       FROM products t WHERE t.id = $1
     ),
     ${coInterest("$1::uuid", "NULL::uuid")},
     ranked AS (
       SELECT p.id AS product_id,
              CASE WHEN l.shoppers IS NOT NULL THEN 'liked_together' ELSE 'similar_item' END AS reason,
              CASE WHEN l.shoppers IS NOT NULL THEN NULL ELSE p.sub_category END AS based_on,
              (3 * COALESCE(l.shoppers, 0)
               + CASE WHEN p.sub_category = target.sub_category THEN 2 ELSE 0 END
               + GREATEST(0, 1 - abs(ln(${effectivePriceSql("p")}::float8 / GREATEST(target.price, 1)::float8)))
               + 0.05 * ln(1 + p.total_sales) + 0.1 * p.rating)::float8 AS score
       FROM products p
       JOIN target ON p.category = target.category AND p.id <> target.id
       LEFT JOIN linked l ON l.product_id = p.id
     )
     ${diversify("SELECT * FROM ranked", "$2")}`,
    [productId, limit],
    db,
  );

/** Products bought by the same shoppers as this one (complementary items). */
export const boughtTogether = (productId: string, limit: number, db?: Queryable) =>
  query<Recommendation>(
    `WITH buyers AS (
       SELECT DISTINCT o.user_id FROM ${PURCHASE_LINES}
       JOIN users u ON u.id = o.user_id AND u.personalization_enabled
       WHERE oi.product_id = $1
     ),
     ranked AS (
       SELECT oi.product_id, 'bought_together' AS reason, count(DISTINCT o.user_id)::text AS based_on,
              count(DISTINCT o.user_id)::float8 AS score
       FROM ${PURCHASE_LINES}
       WHERE o.user_id IN (SELECT user_id FROM buyers) AND oi.product_id IS NOT NULL AND oi.product_id <> $1
       GROUP BY oi.product_id
       HAVING count(DISTINCT o.user_id) >= ${MIN_SHOPPERS}
     )
     ${diversify("SELECT * FROM ranked", "$2")}`,
    [productId, limit],
    db,
  );

/**
 * For what is in the buyer's cart now (their current intent): items that
 * shoppers interested in those products also liked, else popular items in
 * the same categories.
 */
export const recommendForCart = async (userId: string, limit: number, db?: Queryable) =>
  query<Recommendation>(
    `WITH cart AS (
       SELECT c.product_id, p.title, p.category FROM cart_items c JOIN products p ON p.id = c.product_id WHERE c.user_id = $1
     ),
     ${coInterest("SELECT product_id FROM cart", "$1::uuid")},
     candidates AS (
       SELECT l.product_id, 'goes_with_cart' AS reason, cart.title AS based_on, (l.shoppers * 2)::float8 AS score
       FROM linked l JOIN cart ON cart.product_id = l.via
       UNION ALL
       SELECT p.id, 'popular_in_category', p.category, (0.2 * (1 + ln(1 + p.total_sales)))::float8
       FROM products p WHERE p.category IN (SELECT category FROM cart)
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
    // Only products that can still be opened.
    query<{ productId: string; title: string; slug: string; viewedAt: Date }>(
      `SELECT * FROM (
         SELECT DISTINCT ON (ua.product_id) ua.product_id AS "productId", p.title, p.slug, ua.occurred_at AS "viewedAt"
         FROM user_actions ua JOIN products p ON p.id = ua.product_id
         WHERE ua.user_id = $1 AND ua.action = 'product_view' AND ${LIVE}
         ORDER BY ua.product_id, ua.occurred_at DESC
       ) v ORDER BY "viewedAt" DESC LIMIT 12`,
      [userId],
      db,
    ),
    queryOne<{ n: number }>("SELECT count(*)::int AS n FROM user_actions WHERE user_id = $1", [userId], db),
  ]);
  return { enabled, inferredInterests: interests, recentlyViewed: recent, activityCount: count?.n ?? 0 };
};

/** Deletes the buyer's browsing history and visit profile (purchases stay: they are orders). */
export const clearActivity = (userId: string) =>
  withTransaction(async (client) => {
    // Waits for any event being recorded for this buyer (see applyAnalyticsEvent).
    await client.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
    await client.query("DELETE FROM user_actions WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM user_analytics WHERE user_id = $1", [userId]);
  });

/**
 * Turns personalisation on or off. Turning it off also deletes the activity
 * kept so far and what the shopping assistant remembered.
 */
export const setPersonalization = (userId: string, enabled: boolean) =>
  withTransaction(async (client) => {
    // The row lock makes an event being recorded either finish first (and be
    // deleted here) or wait and see the new setting.
    await client.query("UPDATE users SET personalization_enabled = $2 WHERE id = $1", [userId, enabled]);
    if (!enabled) {
      await client.query("DELETE FROM user_actions WHERE user_id = $1", [userId]);
      await client.query("DELETE FROM user_analytics WHERE user_id = $1", [userId]);
      await client.query("DELETE FROM ai_customer_memory WHERE user_id = $1", [userId]);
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
  /** Units bought in paid or confirmed orders, all time. */
  purchases: number;
  unitsSold30d: number;
  stock: number;
}

/**
 * Suggestions for a seller's live products from their real numbers: views
 * and cart adds from the analytics counters, sales from orders. Each product
 * gets at most one suggestion: the most pressing.
 */
export const productInsights = (shopId: string, db?: Queryable) =>
  query<ProductInsight>(
    `WITH sold AS (
       SELECT oi.product_id,
              sum(oi.quantity)::int AS units,
              COALESCE(sum(oi.quantity) FILTER (WHERE o.created_at > now() - interval '30 days'), 0)::int AS units30
       FROM ${PURCHASE_LINES}
       WHERE so.shop_id = $1 AND oi.product_id IS NOT NULL
       GROUP BY oi.product_id
     ),
     stats AS (
       SELECT p.id, p.title, p.stock, p.created_at, s.low_stock_threshold,
              COALESCE(pa.views, 0)::int AS views, COALESCE(pa.cart_adds, 0)::int AS cart_adds,
              COALESCE(sold.units, 0) AS purchases, COALESCE(sold.units30, 0) AS sold30, pa.last_viewed_at
       FROM products p
       JOIN shops s ON s.id = p.shop_id
       LEFT JOIN product_analytics pa ON pa.product_id = p.id
       LEFT JOIN sold ON sold.product_id = p.id
       WHERE p.shop_id = $1 AND ${LIVE}
     ),
     judged AS (
       SELECT stats.*,
              CASE
                WHEN stock = 0 AND sold30 > 0 THEN 'out_of_stock_demand'
                WHEN sold30 >= 3 AND stock <= GREATEST(low_stock_threshold, sold30 / 2) THEN 'restock_soon'
                WHEN cart_adds >= 5 AND purchases * 5 < cart_adds THEN 'abandoned_in_cart'
                WHEN views >= 20 AND purchases * 50 < views THEN 'low_conversion'
                WHEN created_at < now() - interval '14 days'
                     AND (last_viewed_at IS NULL OR last_viewed_at < now() - interval '30 days') THEN 'no_views'
              END AS kind
       FROM stats
     )
     SELECT id AS "productId", title, kind, views, cart_adds AS "cartAdds", purchases,
            sold30 AS "unitsSold30d", stock
     FROM judged
     WHERE kind IS NOT NULL
     ORDER BY array_position(ARRAY['out_of_stock_demand', 'restock_soon', 'abandoned_in_cart', 'low_conversion', 'no_views'], kind),
              sold30 DESC, views DESC
     LIMIT 20`,
    [shopId],
    db,
  );
