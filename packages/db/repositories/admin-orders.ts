import { query, queryOne, Queryable, withTransaction } from "../index";
import { Actor, recordAuditEvent } from "./admins";
import type { OrderStatus } from "./orders";

/**
 * Read models and actions for platform administrators. Every function here
 * must only be reachable through admin-authenticated routes.
 */

export interface AdminOrderSummary {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentMethod: "online" | "cash_on_delivery";
  currency: string;
  totalMinor: number;
  discountMinor: number;
  buyerName: string;
  buyerEmail: string;
  shopCount: number;
  createdAt: Date;
  paidAt: Date | null;
}

export const listAllOrders = (
  options: { status?: OrderStatus; limit: number; offset: number },
  db?: Queryable,
) =>
  query<AdminOrderSummary>(
    `SELECT o.id, o.order_number AS "orderNumber", o.status,
            o.payment_method AS "paymentMethod", o.currency,
            o.total_minor AS "totalMinor", o.discount_minor AS "discountMinor",
            u.name AS "buyerName", u.email AS "buyerEmail",
            (SELECT count(*)::int FROM shop_orders so WHERE so.order_id = o.id) AS "shopCount",
            o.created_at AS "createdAt", o.paid_at AS "paidAt"
     FROM orders o JOIN users u ON u.id = o.user_id
     WHERE ($1::text IS NULL OR o.status = $1)
     ORDER BY o.created_at DESC, o.id
     LIMIT $2 OFFSET $3`,
    [options.status ?? null, options.limit, options.offset],
    db,
  );

export interface RefundQueueItem {
  paymentId: string;
  reference: string;
  amountMinor: number;
  currency: string;
  reason: string | null;
  orderId: string;
  orderNumber: string;
  orderStatus: OrderStatus;
  buyerEmail: string;
  paidAt: Date | null;
  /**
   * Part of the payment Paystack already settled to sellers through the
   * split. The refund comes from the platform, so this must be reclaimed
   * from those sellers.
   */
  sellerSharesPaidMinor: number;
}

/** Payments that were taken but must be returned to the buyer. */
export const listRefundQueue = (db?: Queryable) =>
  query<RefundQueueItem>(
    `SELECT p.id AS "paymentId", p.reference, p.amount_minor AS "amountMinor", p.currency,
            p.failure_reason AS reason, o.id AS "orderId", o.order_number AS "orderNumber",
            o.status AS "orderStatus", u.email AS "buyerEmail", p.verified_at AS "paidAt",
            COALESCE((SELECT sum((share->>'shareMinor')::bigint)
                      FROM jsonb_array_elements(p.split->'paidBySplit') share), 0)::float8
              AS "sellerSharesPaidMinor"
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN users u ON u.id = o.user_id
     WHERE p.requires_refund AND p.refunded_at IS NULL
     ORDER BY p.created_at`,
    [],
    db,
  );

export type MarkRefundedResult = "refunded" | "not_found" | "already_refunded";

/**
 * Records that an owed refund was paid back (through Paystack or a bank
 * transfer), by whom and with what reference. Each refund is recorded once.
 */
export const markPaymentRefunded = (paymentId: string, actor: Actor, note: string) =>
  withTransaction(async (client): Promise<MarkRefundedResult> => {
    const updated = await queryOne<{ id: string; reference: string; amountMinor: number; currency: string }>(
      `UPDATE payments SET refunded_at = now(), refunded_by = $2, refund_note = $3
       WHERE id = $1 AND requires_refund AND refunded_at IS NULL
       RETURNING id, reference, amount_minor::float8 AS "amountMinor", currency`,
      [paymentId, actor.id, note],
      client,
    );
    if (updated) {
      // Recorded in the same transaction: no refund without its audit entry.
      await recordAuditEvent(client, actor, {
        action: "payment.refund_recorded",
        targetType: "payment",
        targetId: paymentId,
        details: {
          reference: updated.reference,
          amountMinor: updated.amountMinor,
          currency: updated.currency,
          note,
        },
      });
      return "refunded";
    }
    const exists = await queryOne<{ refundedAt: Date | null }>(
      `SELECT refunded_at AS "refundedAt" FROM payments WHERE id = $1 AND requires_refund`,
      [paymentId],
      client,
    );
    return exists ? "already_refunded" : "not_found";
  });

export interface PlatformStats {
  ordersByStatus: Record<string, number>;
  /** Paid or confirmed order value over the last 30 days, per currency. */
  salesLast30Days: { currency: string; totalMinor: number; orders: number }[];
  refundsOwed: number;
  buyers: number;
  sellers: number;
  liveProducts: number;
}

export const getPlatformStats = async (db?: Queryable): Promise<PlatformStats> => {
  const [byStatus, sales, counts] = await Promise.all([
    query<{ status: string; count: number }>(
      "SELECT status, count(*)::int AS count FROM orders GROUP BY status",
      [],
      db,
    ),
    query<{ currency: string; totalMinor: number; orders: number }>(
      `SELECT currency, sum(total_minor)::bigint AS "totalMinor", count(*)::int AS orders
       FROM orders
       WHERE status IN ('paid', 'confirmed') AND created_at >= now() - interval '30 days'
       GROUP BY currency ORDER BY currency`,
      [],
      db,
    ),
    queryOne<{ refundsOwed: number; buyers: number; sellers: number; liveProducts: number }>(
      `SELECT
         (SELECT count(*)::int FROM payments WHERE requires_refund AND refunded_at IS NULL)
           AS "refundsOwed",
         (SELECT count(*)::int FROM users) AS buyers,
         (SELECT count(*)::int FROM sellers) AS sellers,
         (SELECT count(*)::int FROM products WHERE deleted_at IS NULL AND status = 'Active')
           AS "liveProducts"`,
      [],
      db,
    ),
  ]);

  return {
    ordersByStatus: Object.fromEntries(byStatus.map((row) => [row.status, row.count])),
    salesLast30Days: sales,
    refundsOwed: counts?.refundsOwed ?? 0,
    buyers: counts?.buyers ?? 0,
    sellers: counts?.sellers ?? 0,
    liveProducts: counts?.liveProducts ?? 0,
  };
};
