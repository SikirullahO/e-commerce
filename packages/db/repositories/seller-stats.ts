import { query, queryOne, Queryable } from "../index";

/**
 * Figures for the seller dashboard. Only sales that count are included:
 * orders paid online or confirmed for payment on delivery, and shop orders
 * that were not cancelled. Months follow Lagos time.
 */

export interface MonthlySales {
  /** Calendar month in Lagos time, "YYYY-MM". */
  month: string;
  /** What buyers paid this shop, shipping included, after discounts. */
  salesMinor: number;
  /** The shop's share after the platform commission. */
  earningsMinor: number;
  orders: number;
}

export interface SellerStats {
  currency: string;
  months: MonthlySales[];
  totals: { salesMinor: number; earningsMinor: number; orders: number };
  /** Shop orders waiting on the seller, by fulfilment step. */
  pipeline: { toPack: number; packed: number; onTheWay: number; delivered: number };
}

const TIME_ZONE = "Africa/Lagos";
const COUNTED = `o.status IN ('paid', 'confirmed') AND so.status <> 'cancelled'`;

export const getSellerStats = async (
  shopId: string,
  options: { currency: string; months: number },
  db?: Queryable,
): Promise<SellerStats> => {
  const months = await query<MonthlySales>(
    `WITH months AS (
       SELECT generate_series(
                date_trunc('month', now() AT TIME ZONE $3) - make_interval(months => $4 - 1),
                date_trunc('month', now() AT TIME ZONE $3),
                interval '1 month') AS month
     ),
     sales AS (
       SELECT date_trunc('month', so.created_at AT TIME ZONE $3) AS month,
              sum(so.total_minor) AS sales, sum(so.seller_payout_minor) AS earnings,
              count(*) AS orders
       FROM shop_orders so JOIN orders o ON o.id = so.order_id
       WHERE so.shop_id = $1 AND o.currency = $2 AND ${COUNTED}
         AND so.created_at >= (SELECT min(month) FROM months) AT TIME ZONE $3
       GROUP BY 1
     )
     SELECT to_char(m.month, 'YYYY-MM') AS month,
            COALESCE(s.sales, 0)::float8 AS "salesMinor",
            COALESCE(s.earnings, 0)::float8 AS "earningsMinor",
            COALESCE(s.orders, 0)::int AS orders
     FROM months m LEFT JOIN sales s ON s.month = m.month
     ORDER BY m.month`,
    [shopId, options.currency, TIME_ZONE, options.months],
    db,
  );

  const summary = await queryOne<{
    salesMinor: number;
    earningsMinor: number;
    orders: number;
    toPack: number;
    packed: number;
    onTheWay: number;
    delivered: number;
  }>(
    `SELECT COALESCE(sum(so.total_minor) FILTER (WHERE o.currency = $2), 0)::float8 AS "salesMinor",
            COALESCE(sum(so.seller_payout_minor) FILTER (WHERE o.currency = $2), 0)::float8
              AS "earningsMinor",
            (count(*) FILTER (WHERE o.currency = $2))::int AS orders,
            (count(*) FILTER (WHERE so.status = 'processing'))::int AS "toPack",
            (count(*) FILTER (WHERE so.status = 'packed'))::int AS packed,
            (count(*) FILTER (WHERE so.status IN ('shipped', 'out_for_delivery')))::int
              AS "onTheWay",
            (count(*) FILTER (WHERE so.status = 'delivered'))::int AS delivered
     FROM shop_orders so JOIN orders o ON o.id = so.order_id
     WHERE so.shop_id = $1 AND ${COUNTED}`,
    [shopId, options.currency],
    db,
  );

  return {
    currency: options.currency,
    months,
    totals: {
      salesMinor: summary?.salesMinor ?? 0,
      earningsMinor: summary?.earningsMinor ?? 0,
      orders: summary?.orders ?? 0,
    },
    pipeline: {
      toPack: summary?.toPack ?? 0,
      packed: summary?.packed ?? 0,
      onTheWay: summary?.onTheWay ?? 0,
      delivered: summary?.delivered ?? 0,
    },
  };
};
