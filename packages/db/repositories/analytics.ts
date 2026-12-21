import { PoolClient } from "pg";
import { query, queryOne, Queryable, withTransaction } from "../index";

export type AnalyticsAction =
  | "product_view"
  | "add_to_cart"
  | "remove_from_cart"
  | "add_to_wishlist"
  | "remove_from_wishlist"
  | "purchase";

export interface AnalyticsEvent {
  eventId: string;
  userId: string;
  action: AnalyticsAction;
  productId?: string;
  shopId?: string;
  country?: string;
  city?: string;
  device?: string;
  occurredAt: Date;
}

/** Number of recent actions kept per buyer for recommendations. */
export const MAX_ACTIONS_PER_USER = 100;

const COUNTER_COLUMN: Record<AnalyticsAction, string> = {
  product_view: "views",
  add_to_cart: "cart_adds",
  remove_from_cart: "cart_adds",
  add_to_wishlist: "wishlist_adds",
  remove_from_wishlist: "wishlist_adds",
  purchase: "purchases",
};

const isRemoval = (action: AnalyticsAction) =>
  action === "remove_from_cart" || action === "remove_from_wishlist";

const recordUserProfile = (client: PoolClient, event: AnalyticsEvent) =>
  client.query(
    `INSERT INTO user_analytics (user_id, country, city, device, last_visited_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE SET
       country = COALESCE(EXCLUDED.country, user_analytics.country),
       city = COALESCE(EXCLUDED.city, user_analytics.city),
       device = COALESCE(EXCLUDED.device, user_analytics.device),
       last_visited_at = GREATEST(user_analytics.last_visited_at, EXCLUDED.last_visited_at)`,
    [event.userId, event.country ?? null, event.city ?? null, event.device ?? null, event.occurredAt],
  );

const recordUserAction = async (client: PoolClient, event: AnalyticsEvent) => {
  const productId = event.productId ?? null;

  if (event.action === "remove_from_cart" || event.action === "remove_from_wishlist") {
    const added = event.action === "remove_from_cart" ? "add_to_cart" : "add_to_wishlist";
    await client.query(
      "DELETE FROM user_actions WHERE user_id = $1 AND product_id = $2 AND action = $3",
      [event.userId, productId, added],
    );
    return;
  }

  const onePerProduct = event.action === "add_to_cart" || event.action === "add_to_wishlist";
  await client.query(
    `INSERT INTO user_actions (user_id, action, product_id, shop_id, occurred_at)
     SELECT $1, $2, $3, $4, $5
     WHERE NOT $6 OR NOT EXISTS (
       SELECT 1 FROM user_actions
       WHERE user_id = $1 AND action = $2 AND product_id = $3
     )`,
    [event.userId, event.action, productId, event.shopId ?? null, event.occurredAt, onePerProduct],
  );

  await client.query(
    `DELETE FROM user_actions WHERE user_id = $1 AND id NOT IN (
       SELECT id FROM user_actions WHERE user_id = $1
       ORDER BY occurred_at DESC, id DESC LIMIT $2
     )`,
    [event.userId, MAX_ACTIONS_PER_USER],
  );
};

const recordProductCounters = async (client: PoolClient, event: AnalyticsEvent) => {
  if (!event.productId) return;
  const column = COUNTER_COLUMN[event.action];
  const delta = isRemoval(event.action) ? -1 : 1;
  const lastViewed = event.action === "product_view" ? event.occurredAt : null;

  // `column` comes from the fixed COUNTER_COLUMN map, never from input.
  await client.query(
    `INSERT INTO product_analytics (product_id, shop_id, ${column}, last_viewed_at)
     VALUES ($1, $2, GREATEST($3, 0), $4)
     ON CONFLICT (product_id) DO UPDATE SET
       ${column} = GREATEST(product_analytics.${column} + $3, 0),
       last_viewed_at = COALESCE(
         GREATEST(product_analytics.last_viewed_at, EXCLUDED.last_viewed_at),
         product_analytics.last_viewed_at)`,
    [event.productId, event.shopId ?? null, delta, lastViewed],
  );
};

/**
 * Applies an analytics event exactly once. Returns false when the event was
 * already processed. Everything, including the processed marker, commits
 * together, so a failure leaves no partial update and allows a retry.
 */
export const applyAnalyticsEvent = (event: AnalyticsEvent): Promise<boolean> =>
  withTransaction(async (client) => {
    const claimed = await queryOne<{ eventId: string }>(
      `INSERT INTO processed_events (event_id) VALUES ($1)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id AS "eventId"`,
      [event.eventId],
      client,
    );
    if (!claimed) return false;

    // A buyer who turned personalisation off has no activity or profile kept;
    // the product's anonymous counters still count.
    // FOR SHARE: an opt-out (which updates this row) and this event take
    // turns, so activity is never kept after the buyer turned it off.
    const person = await queryOne<{ enabled: boolean }>(
      "SELECT personalization_enabled AS enabled FROM users WHERE id = $1 FOR SHARE",
      [event.userId],
      client,
    );
    if (person?.enabled) {
      await recordUserProfile(client, event);
      await recordUserAction(client, event);
    }
    await recordProductCounters(client, event);
    return true;
  });

export interface ProductAnalytics {
  productId: string;
  shopId: string | null;
  views: number;
  cartAdds: number;
  wishlistAdds: number;
  purchases: number;
  lastViewedAt: Date | null;
}

export const findProductAnalytics = (productId: string, db?: Queryable) =>
  queryOne<ProductAnalytics>(
    `SELECT product_id AS "productId", shop_id AS "shopId", views,
            cart_adds AS "cartAdds", wishlist_adds AS "wishlistAdds", purchases,
            last_viewed_at AS "lastViewedAt"
     FROM product_analytics WHERE product_id = $1`,
    [productId],
    db,
  );

export const listRecentUserActions = (userId: string, limit: number, db?: Queryable) =>
  query<{ action: AnalyticsAction; productId: string | null; occurredAt: Date }>(
    `SELECT action, product_id AS "productId", occurred_at AS "occurredAt"
     FROM user_actions WHERE user_id = $1
     ORDER BY occurred_at DESC, id DESC LIMIT $2`,
    [userId, limit],
    db,
  );

/** Deletes idempotency records older than `olderThan`. */
export const pruneProcessedEvents = async (olderThan: Date, db?: Queryable) => {
  const rows = await query<{ eventId: string }>(
    `DELETE FROM processed_events WHERE processed_at < $1 RETURNING event_id AS "eventId"`,
    [olderThan],
    db,
  );
  return rows.length;
};
