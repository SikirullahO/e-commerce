import { query, queryOne, Queryable } from "../index";
import { effectivePriceSql, liveProductSql } from "./visibility";

/**
 * Read-only figures for the administrator agent: marketplace and seller
 * performance, operational alerts, AI activity and listing checks. Each is
 * one aggregate query. Nothing here returns buyers' names, emails, phone
 * numbers or addresses: the agent does not need them, and they would
 * otherwise be sent to the model provider.
 */

/** Orders that count as sales: paid online, or confirmed for payment on delivery, and not cancelled by the shop. */
const COUNTED = `o.status IN ('paid', 'confirmed') AND so.status <> 'cancelled'`;

export interface ShopSales {
  shopId: string;
  shopName: string;
  sellerId: string;
  salesMinor: number;
  orders: number;
  cancelled: number;
}

/** The shops that sold most in the last `days` days (NGN), with their cancellations. */
export const topShops = (days: number, limit: number, db?: Queryable) =>
  query<ShopSales>(
    `SELECT sh.id AS "shopId", sh.name AS "shopName", sh.seller_id AS "sellerId",
            COALESCE(sum(so.total_minor) FILTER (WHERE ${COUNTED}), 0)::bigint AS "salesMinor",
            (count(*) FILTER (WHERE ${COUNTED}))::int AS orders,
            (count(*) FILTER (WHERE so.status = 'cancelled'))::int AS cancelled
     FROM shop_orders so
     JOIN orders o ON o.id = so.order_id
     JOIN shops sh ON sh.id = so.shop_id
     WHERE so.created_at >= now() - make_interval(days => $1) AND o.currency = 'NGN'
     GROUP BY sh.id
     ORDER BY "salesMinor" DESC, orders DESC, sh.name
     LIMIT $2`,
    [days, limit],
    db,
  );

export interface SellerPerformance {
  sellerId: string;
  sellerName: string;
  verificationStatus: string;
  suspended: boolean;
  joinedAt: Date;
  shopId: string | null;
  shopName: string | null;
  shopClosed: boolean;
  products: number;
  liveProducts: number;
  takenDown: number;
  sales30dMinor: number;
  salesAllTimeMinor: number;
  shopOrders90d: number;
  cancelled90d: number;
  delivered90d: number;
  /** Paid or confirmed shop orders waiting to be shipped for more than 3 days. */
  slowToShip: number;
  openRequests: number;
  disputes: number;
  disputesLostBySeller: number;
  averageProductRating: number | null;
  productReviews: number;
  chatReports: number;
}

/** One seller's performance and risk signals, or null if there is no such seller. */
export const sellerPerformance = (sellerId: string, db?: Queryable) =>
  queryOne<SellerPerformance>(
    `SELECT se.id AS "sellerId", se.name AS "sellerName", se.verification_status AS "verificationStatus",
            (se.suspended_at IS NOT NULL) AS suspended, se.created_at AS "joinedAt",
            sh.id AS "shopId", sh.name AS "shopName", COALESCE(sh.closed_at IS NOT NULL, false) AS "shopClosed",
            (SELECT count(*)::int FROM products p WHERE p.shop_id = sh.id AND p.deleted_at IS NULL) AS products,
            (SELECT count(*)::int FROM products p WHERE p.shop_id = sh.id AND ${liveProductSql("p")}) AS "liveProducts",
            (SELECT count(*)::int FROM products p WHERE p.shop_id = sh.id AND p.removed_at IS NOT NULL AND p.deleted_at IS NULL)
              AS "takenDown",
            COALESCE((SELECT sum(so.total_minor) FROM shop_orders so JOIN orders o ON o.id = so.order_id
                      WHERE so.shop_id = sh.id AND ${COUNTED} AND o.currency = 'NGN'
                        AND so.created_at >= now() - interval '30 days'), 0)::bigint AS "sales30dMinor",
            COALESCE((SELECT sum(so.total_minor) FROM shop_orders so JOIN orders o ON o.id = so.order_id
                      WHERE so.shop_id = sh.id AND ${COUNTED} AND o.currency = 'NGN'), 0)::bigint AS "salesAllTimeMinor",
            (SELECT count(*)::int FROM shop_orders so WHERE so.shop_id = sh.id AND so.status <> 'awaiting_payment'
               AND so.created_at >= now() - interval '90 days') AS "shopOrders90d",
            (SELECT count(*)::int FROM shop_orders so WHERE so.shop_id = sh.id AND so.status = 'cancelled'
               AND so.created_at >= now() - interval '90 days') AS "cancelled90d",
            (SELECT count(*)::int FROM shop_orders so WHERE so.shop_id = sh.id AND so.status = 'delivered'
               AND so.created_at >= now() - interval '90 days') AS "delivered90d",
            (SELECT count(*)::int FROM shop_orders so JOIN orders o ON o.id = so.order_id
             WHERE so.shop_id = sh.id AND o.status IN ('paid', 'confirmed') AND so.status IN ('processing', 'packed')
               AND so.created_at < now() - interval '3 days') AS "slowToShip",
            (SELECT count(*)::int FROM order_cases c WHERE c.shop_id = sh.id AND c.status IN ('requested', 'approved', 'open'))
              AS "openRequests",
            (SELECT count(*)::int FROM order_cases c WHERE c.shop_id = sh.id AND c.kind = 'dispute') AS disputes,
            (SELECT count(*)::int FROM order_cases c WHERE c.shop_id = sh.id AND c.kind = 'dispute' AND c.outcome = 'refund_buyer')
              AS "disputesLostBySeller",
            (SELECT round(avg(r.rating)::numeric, 2)::float8 FROM product_reviews r JOIN products p ON p.id = r.product_id
             WHERE p.shop_id = sh.id) AS "averageProductRating",
            (SELECT count(*)::int FROM product_reviews r JOIN products p ON p.id = r.product_id WHERE p.shop_id = sh.id)
              AS "productReviews",
            (SELECT count(*)::int FROM conversation_reports cr JOIN conversations cv ON cv.id = cr.conversation_id
             WHERE cv.shop_id = sh.id) AS "chatReports"
     FROM sellers se LEFT JOIN shops sh ON sh.seller_id = se.id
     WHERE se.id = $1`,
    [sellerId],
    db,
  );

export interface OperationalAlerts {
  /** Paid or confirmed shop orders still processing or packed after 3 days. */
  slowShopOrders: number;
  slowestShops: { shopName: string; count: number }[];
  /** Refunds owed to buyers for more than 2 days. */
  overdueRefunds: number;
  /** Disputes open for more than 3 days. */
  oldDisputes: number;
  /** Sellers waiting more than 2 days for verification (since their last change). */
  sellersWaiting: number;
  /** Shops with at least 3 cancellations making up 30% or more of their last 30 days' shop orders. */
  highCancellationShops: { shopName: string; cancelled: number; orders: number }[];
  /** Online payments that failed or were abandoned in the last 24 hours, and all attempts. */
  failedPayments24h: number;
  paymentAttempts24h: number;
  openChatReports: number;
}

/** Things that need attention across the marketplace right now. */
export const operationalAlerts = async (db?: Queryable): Promise<OperationalAlerts> => {
  const [counts, slowest, cancellations] = await Promise.all([
    queryOne<Omit<OperationalAlerts, "slowestShops" | "highCancellationShops">>(
      `SELECT
         (SELECT count(*)::int FROM shop_orders so JOIN orders o ON o.id = so.order_id
          WHERE o.status IN ('paid', 'confirmed') AND so.status IN ('processing', 'packed')
            AND so.created_at < now() - interval '3 days') AS "slowShopOrders",
         (SELECT count(*)::int FROM order_refunds r WHERE r.refunded_at IS NULL AND r.created_at < now() - interval '2 days')
           -- Payments become owed when verified, not when started.
           + (SELECT count(*)::int FROM payments p WHERE p.requires_refund AND p.refunded_at IS NULL
              AND COALESCE(p.verified_at, p.created_at) < now() - interval '2 days') AS "overdueRefunds",
         (SELECT count(*)::int FROM order_cases c WHERE c.kind = 'dispute' AND c.status = 'open'
            AND c.created_at < now() - interval '3 days') AS "oldDisputes",
         -- Waiting since they last changed (submitted, or asked to be reviewed again).
         (SELECT count(*)::int FROM sellers se WHERE se.verification_status = 'pending' AND se.suspended_at IS NULL
            AND se.updated_at < now() - interval '2 days'
            AND EXISTS (SELECT 1 FROM shops sh WHERE sh.seller_id = se.id)) AS "sellersWaiting",
         (SELECT count(*)::int FROM payments p WHERE p.status IN ('failed', 'abandoned')
            AND p.created_at >= now() - interval '24 hours') AS "failedPayments24h",
         (SELECT count(*)::int FROM payments p WHERE p.created_at >= now() - interval '24 hours') AS "paymentAttempts24h",
         (SELECT count(*)::int FROM conversation_reports cr WHERE cr.resolved_at IS NULL) AS "openChatReports"`,
      [],
      db,
    ),
    query<{ shopName: string; count: number }>(
      `SELECT sh.name AS "shopName", count(*)::int AS count
       FROM shop_orders so JOIN orders o ON o.id = so.order_id JOIN shops sh ON sh.id = so.shop_id
       WHERE o.status IN ('paid', 'confirmed') AND so.status IN ('processing', 'packed')
         AND so.created_at < now() - interval '3 days'
       GROUP BY sh.id ORDER BY count DESC, sh.name LIMIT 5`,
      [],
      db,
    ),
    query<{ shopName: string; cancelled: number; orders: number }>(
      `SELECT sh.name AS "shopName",
              (count(*) FILTER (WHERE so.status = 'cancelled'))::int AS cancelled, count(*)::int AS orders
       FROM shop_orders so JOIN shops sh ON sh.id = so.shop_id
       WHERE so.status <> 'awaiting_payment' AND so.created_at >= now() - interval '30 days'
       GROUP BY sh.id
       HAVING count(*) FILTER (WHERE so.status = 'cancelled') >= 3
          AND count(*) FILTER (WHERE so.status = 'cancelled') * 10 >= count(*) * 3
       ORDER BY cancelled DESC, sh.name LIMIT 5`,
      [],
      db,
    ),
  ]);
  return { ...counts!, slowestShops: slowest, highCancellationShops: cancellations };
};

export interface AiActivity {
  days: number;
  runs: number;
  byStatus: Record<string, number>;
  costMicroUsd: number;
  byAgent: { agent: string; runs: number; costMicroUsd: number }[];
  securityEvents: Record<string, number>;
  approvals: Record<string, number>;
  toolDecisions: Record<string, number>;
}

/** How the AI agents have been used and behaved over the last `days` days. */
export const aiActivity = async (days: number, db?: Queryable): Promise<AiActivity> => {
  const [runs, byAgent, events, approvals, decisions] = await Promise.all([
    query<{ status: string; runs: number; cost: number }>(
      `SELECT status, count(*)::int AS runs, COALESCE(sum(cost_micro_usd), 0)::bigint AS cost
       FROM ai_agent_tasks WHERE started_at >= now() - make_interval(days => $1) GROUP BY status`,
      [days],
      db,
    ),
    query<{ agent: string; runs: number; costMicroUsd: number }>(
      `SELECT t.agent, count(*)::int AS runs, COALESCE(sum(t.cost_micro_usd), 0)::bigint AS "costMicroUsd"
       FROM ai_agent_tasks t
       WHERE t.started_at >= now() - make_interval(days => $1) GROUP BY t.agent ORDER BY t.agent`,
      [days],
      db,
    ),
    query<{ kind: string; count: number }>(
      `SELECT kind, count(*)::int AS count FROM ai_agent_audit_events
       WHERE created_at >= now() - make_interval(days => $1) GROUP BY kind ORDER BY kind`,
      [days],
      db,
    ),
    query<{ status: string; count: number }>(
      `SELECT status, count(*)::int AS count FROM ai_approval_requests
       WHERE created_at >= now() - make_interval(days => $1) GROUP BY status ORDER BY status`,
      [days],
      db,
    ),
    query<{ decision: string; count: number }>(
      `SELECT decision, count(*)::int AS count FROM ai_agent_tool_calls
       WHERE created_at >= now() - make_interval(days => $1) GROUP BY decision ORDER BY decision`,
      [days],
      db,
    ),
  ]);
  return {
    days,
    runs: runs.reduce((sum, row) => sum + row.runs, 0),
    byStatus: Object.fromEntries(runs.map((row) => [row.status, row.runs])),
    costMicroUsd: runs.reduce((sum, row) => sum + row.cost, 0),
    byAgent,
    securityEvents: Object.fromEntries(events.map((row) => [row.kind, row.count])),
    approvals: Object.fromEntries(approvals.map((row) => [row.status, row.count])),
    toolDecisions: Object.fromEntries(decisions.map((row) => [row.decision, row.count])),
  };
};

export interface ListingForReview {
  id: string;
  title: string;
  shortDescription: string;
  detailedDescription: string;
  category: string;
  currency: string;
  salePriceMinor: number;
  /** What buyers pay now: the offer price while an offer is open. */
  currentPriceMinor: number;
  images: number;
  status: string;
  removedAt: Date | null;
  shopId: string;
  shopName: string;
  sellerId: string;
  sellerVerified: boolean;
  /** Median current price of other live products in the same category and currency. */
  categoryMedianMinor: number | null;
  categoryPeers: number;
}

/** A product with what a listing check needs (any product not deleted by its seller). */
const LISTING_FOR_REVIEW = `
  SELECT p.id, p.title, p.short_description AS "shortDescription", p.detailed_description AS "detailedDescription",
         p.category, p.currency, p.sale_price_minor AS "salePriceMinor", ${effectivePriceSql("p")} AS "currentPriceMinor",
         (SELECT count(*)::int FROM product_images i WHERE i.product_id = p.id) AS images,
         p.status, p.removed_at AS "removedAt", sh.id AS "shopId", sh.name AS "shopName",
         se.id AS "sellerId", (se.verification_status = 'verified') AS "sellerVerified",
         (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY ${effectivePriceSql("q")})::bigint
          FROM products q WHERE q.category = p.category AND q.currency = p.currency AND q.id <> p.id
            AND ${liveProductSql("q")}) AS "categoryMedianMinor",
         (SELECT count(*)::int FROM products q WHERE q.category = p.category AND q.currency = p.currency
            AND q.id <> p.id AND ${liveProductSql("q")}) AS "categoryPeers"
  FROM products p JOIN shops sh ON sh.id = p.shop_id JOIN sellers se ON se.id = sh.seller_id`;

export const listingForReview = (productId: string, db?: Queryable) =>
  queryOne<ListingForReview>(`${LISTING_FOR_REVIEW} WHERE p.id = $1 AND p.deleted_at IS NULL`, [productId], db);

/** Listings created in the last `days` days that are not deleted or already taken down, newest first, in one query. */
export const recentListingsForReview = (days: number, limit: number, db?: Queryable) =>
  query<ListingForReview>(
    `${LISTING_FOR_REVIEW}
     WHERE p.deleted_at IS NULL AND p.removed_at IS NULL AND p.created_at >= now() - make_interval(days => $1)
     ORDER BY p.created_at DESC, p.id LIMIT $2`,
    [days, limit],
    db,
  );
