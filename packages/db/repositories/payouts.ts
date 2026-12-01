import { query, queryOne, Queryable, withTransaction } from "../index";
import { Actor, recordAuditEvent } from "./admins";

/**
 * Seller earnings and manual payouts.
 *
 * Every paid online shop order is settled one of two ways: Paystack sends the
 * seller's share straight to their subaccount (the payment split), or the
 * platform holds it and an admin pays it by bank transfer once the order is
 * delivered and a short hold has passed (time for the buyer to report a
 * problem). Pay-on-delivery orders are paid to the seller in cash.
 */

export type Settlement =
  /** The buyer paid the seller in cash on delivery. */
  | "cash_on_delivery"
  /** Paystack sent the seller's share directly (payment split). */
  | "paystack_split"
  /** Ebuy paid the seller by bank transfer (a recorded payout). */
  | "paid_out"
  /** Held by Ebuy; payable once delivered. */
  | "awaiting_delivery"
  /** Delivered, within the hold period. */
  | "on_hold"
  /** Ebuy owes the seller this now. */
  | "due";

/**
 * One row per settled-or-settling shop order: paid online orders and
 * confirmed pay-on-delivery orders, not cancelled. `hold` is the parameter
 * holding the hold period in days; `narrow` adds conditions applied before the
 * per-order lookups (see OWED_ONLY).
 *
 * `seller_payout_minor` here is what the seller is still owed: their share
 * less any refund to the buyer from a return or dispute. A shop order with an
 * open request or dispute, or one declined within the hold period (the buyer
 * may still take it to Ebuy), is on hold.
 */
const settlementSql = (hold: string, narrow = "") => `
  SELECT so.id AS shop_order_id, so.shop_id, sh.seller_id, o.order_number, o.currency,
         o.payment_method, so.status, so.total_minor, so.commission_minor,
         -- Refunds reduce what is still to be paid; money already sent (by the
         -- Paystack split or a recorded payout) is shown as sent, and the
         -- refund is reclaimed separately.
         CASE WHEN item.payout_id IS NOT NULL OR COALESCE(pay.by_split, false) THEN so.seller_payout_minor
              ELSE GREATEST(so.seller_payout_minor - refunded.minor, 0)::bigint END AS seller_payout_minor,
         so.seller_payout_minor AS full_payout_minor, refunded.minor AS refunded_minor,
         so.created_at, delivered.at AS delivered_at,
         item.payout_id,
         CASE
           WHEN o.payment_method = 'cash_on_delivery' THEN 'cash_on_delivery'
           WHEN item.payout_id IS NOT NULL THEN 'paid_out'
           WHEN COALESCE(pay.by_split, false) THEN 'paystack_split'
           WHEN so.status <> 'delivered' THEN 'awaiting_delivery'
           WHEN delivered.at > now() - make_interval(days => ${hold}) THEN 'on_hold'
           WHEN EXISTS (
             SELECT 1 FROM order_cases oc WHERE oc.shop_order_id = so.id
               AND (oc.status IN ('requested', 'approved', 'open')
                    OR (oc.status = 'declined' AND oc.closed_at > now() - make_interval(days => ${hold})))
           ) THEN 'on_hold'
           ELSE 'due'
         END AS settlement
  FROM shop_orders so
  JOIN orders o ON o.id = so.order_id
  JOIN shops sh ON sh.id = so.shop_id
  LEFT JOIN LATERAL (
    SELECT max(e.created_at) AS at FROM shop_order_status_events e
    WHERE e.shop_order_id = so.id AND e.status = 'delivered'
  ) delivered ON true
  LEFT JOIN LATERAL (
    -- The payment that paid the order (a duplicate one is owed back instead).
    SELECT EXISTS (
             SELECT 1 FROM jsonb_array_elements(COALESCE(p.split -> 'paidBySplit', '[]'::jsonb)) part
             WHERE part ->> 'shopOrderId' = so.id::text
           ) AS by_split
    FROM payments p
    WHERE p.order_id = o.id AND p.status = 'succeeded' AND NOT p.requires_refund
    ORDER BY p.verified_at, p.id
    LIMIT 1
  ) pay ON true
  LEFT JOIN seller_payout_items item ON item.shop_order_id = so.id
  CROSS JOIN LATERAL (
    SELECT COALESCE(sum(r.amount_minor), 0)::bigint AS minor FROM order_refunds r WHERE r.shop_order_id = so.id
  ) refunded
  WHERE so.status <> 'cancelled'
    AND ((o.payment_method = 'online' AND o.status = 'paid')
         OR (o.payment_method = 'cash_on_delivery' AND o.status = 'confirmed'))
    ${narrow}`;

/**
 * Only orders that can still be owed: delivered, paid online, not yet in a
 * payout. Keeps the owed lists from re-deriving every settled order.
 */
const OWED_ONLY = `
    AND so.status = 'delivered' AND o.payment_method = 'online' AND so.seller_payout_minor > 0
    AND NOT EXISTS (SELECT 1 FROM seller_payout_items paid WHERE paid.shop_order_id = so.id)`;

// ------------------------------------------------------------------ seller

export interface SellerTransaction {
  shopOrderId: string;
  orderNumber: string;
  currency: string;
  paymentMethod: "online" | "cash_on_delivery";
  status: string;
  totalMinor: number;
  commissionMinor: number;
  /** The seller's share after any refund to the buyer. */
  sellerPayoutMinor: number;
  /** Refunded to the buyer from a return or dispute. */
  refundedMinor: number;
  createdAt: Date;
  deliveredAt: Date | null;
  settlement: Settlement;
  /** For "paid_out": the transfer that paid it. */
  payoutReference: string | null;
  paidAt: Date | null;
}

/** A seller's orders with how each one is (or will be) paid to them, newest first. */
export const listSellerTransactions = (
  sellerId: string,
  options: { holdDays: number; limit: number; offset: number },
  db?: Queryable,
) =>
  query<SellerTransaction>(
    `WITH t AS (${settlementSql("$2")})
     SELECT t.shop_order_id AS "shopOrderId", t.order_number AS "orderNumber", t.currency,
            t.payment_method AS "paymentMethod", t.status,
            t.total_minor AS "totalMinor", t.commission_minor AS "commissionMinor",
            t.seller_payout_minor AS "sellerPayoutMinor", t.refunded_minor::float8 AS "refundedMinor",
            t.created_at AS "createdAt",
            t.delivered_at AS "deliveredAt", t.settlement,
            sp.reference AS "payoutReference", sp.paid_at AS "paidAt"
     FROM t LEFT JOIN seller_payouts sp ON sp.id = t.payout_id
     WHERE t.seller_id = $1
     ORDER BY t.created_at DESC, t.shop_order_id
     LIMIT $3 OFFSET $4`,
    [sellerId, options.holdDays, options.limit, options.offset],
    db,
  );

export interface EarningsSummary {
  currency: string;
  /** Paid by Ebuy by bank transfer. */
  paidOutMinor: number;
  /** Sent by Paystack directly. */
  paidBySplitMinor: number;
  /** Ebuy owes now (delivered, past the hold). */
  dueMinor: number;
  /** Delivered, still in the hold period. */
  onHoldMinor: number;
  /** Not delivered yet. */
  awaitingDeliveryMinor: number;
  /** Pay-on-delivery orders delivered: the seller collected the order total in cash... */
  cashCollectedMinor: number;
  /** ...of which this is Ebuy's commission. */
  cashCommissionMinor: number;
}

/** Totals per currency for a seller's earnings page. */
export const getSellerEarningsSummary = (sellerId: string, holdDays: number, db?: Queryable) =>
  query<EarningsSummary>(
    `WITH t AS (${settlementSql("$2")})
     SELECT currency,
            COALESCE(sum(seller_payout_minor) FILTER (WHERE settlement = 'paid_out'), 0)::float8 AS "paidOutMinor",
            COALESCE(sum(seller_payout_minor) FILTER (WHERE settlement = 'paystack_split'), 0)::float8 AS "paidBySplitMinor",
            COALESCE(sum(seller_payout_minor) FILTER (WHERE settlement = 'due'), 0)::float8 AS "dueMinor",
            COALESCE(sum(seller_payout_minor) FILTER (WHERE settlement = 'on_hold'), 0)::float8 AS "onHoldMinor",
            COALESCE(sum(seller_payout_minor) FILTER (WHERE settlement = 'awaiting_delivery'), 0)::float8 AS "awaitingDeliveryMinor",
            -- Cash is only collected once the order is delivered.
            COALESCE(sum(total_minor) FILTER (WHERE settlement = 'cash_on_delivery' AND status = 'delivered'), 0)::float8
              AS "cashCollectedMinor",
            COALESCE(sum(commission_minor) FILTER (WHERE settlement = 'cash_on_delivery' AND status = 'delivered'), 0)::float8
              AS "cashCommissionMinor"
     FROM t WHERE seller_id = $1
     GROUP BY currency ORDER BY currency`,
    [sellerId, holdDays],
    db,
  );

export interface PayoutRecord {
  id: string;
  sellerId: string;
  sellerName: string;
  shopName: string | null;
  currency: string;
  amountMinor: number;
  reference: string;
  note: string | null;
  bankName: string;
  accountName: string;
  accountNumberLast4: string;
  paidByEmail: string;
  paidAt: Date;
  orderNumbers: string[];
}

/** Recorded payouts, newest first: all of them, or one seller's. */
export const listPayouts = (
  options: { sellerId?: string; limit: number; offset: number },
  db?: Queryable,
) =>
  query<PayoutRecord>(
    `SELECT sp.id, sp.seller_id AS "sellerId", se.name AS "sellerName", sh.name AS "shopName",
            sp.currency, sp.amount_minor AS "amountMinor", sp.reference, sp.note,
            sp.bank_name AS "bankName", sp.account_name AS "accountName",
            sp.account_number_last4 AS "accountNumberLast4",
            sp.paid_by_email AS "paidByEmail", sp.paid_at AS "paidAt",
            ARRAY(SELECT o.order_number FROM seller_payout_items i
                  JOIN shop_orders so ON so.id = i.shop_order_id
                  JOIN orders o ON o.id = so.order_id
                  WHERE i.payout_id = sp.id ORDER BY o.order_number) AS "orderNumbers"
     FROM seller_payouts sp
     JOIN sellers se ON se.id = sp.seller_id
     LEFT JOIN shops sh ON sh.seller_id = sp.seller_id
     WHERE ($1::uuid IS NULL OR sp.seller_id = $1)
     ORDER BY sp.paid_at DESC, sp.id DESC
     LIMIT $2 OFFSET $3`,
    [options.sellerId ?? null, options.limit, options.offset],
    db,
  );

// ------------------------------------------------------------------- admin

export interface OwedSeller {
  sellerId: string;
  sellerName: string;
  sellerEmail: string;
  shopName: string;
  currency: string;
  dueMinor: number;
  dueOrders: number;
  onHoldMinor: number;
  onHoldOrders: number;
  /** When the longest-waiting due order was delivered. */
  oldestDueAt: Date | null;
  /** Where to send it; null when the seller has no bank account saved. */
  bankName: string | null;
  accountName: string | null;
  accountNumberLast4: string | null;
}

/** Sellers Ebuy owes money to (due now or on hold), longest-waiting first. */
export const listOwedSellers = (holdDays: number, db?: Queryable) =>
  query<OwedSeller>(
    `WITH t AS (${settlementSql("$1", OWED_ONLY)})
     SELECT t.seller_id AS "sellerId", se.name AS "sellerName", se.email AS "sellerEmail",
            sh.name AS "shopName", t.currency,
            COALESCE(sum(t.seller_payout_minor) FILTER (WHERE t.settlement = 'due'), 0)::float8 AS "dueMinor",
            (count(*) FILTER (WHERE t.settlement = 'due'))::int AS "dueOrders",
            COALESCE(sum(t.seller_payout_minor) FILTER (WHERE t.settlement = 'on_hold'), 0)::float8 AS "onHoldMinor",
            (count(*) FILTER (WHERE t.settlement = 'on_hold'))::int AS "onHoldOrders",
            min(t.delivered_at) FILTER (WHERE t.settlement = 'due') AS "oldestDueAt",
            pa.bank_name AS "bankName", pa.account_name AS "accountName",
            pa.account_number_last4 AS "accountNumberLast4"
     FROM t
     JOIN sellers se ON se.id = t.seller_id
     JOIN shops sh ON sh.id = t.shop_id
     LEFT JOIN seller_payout_accounts pa ON pa.seller_id = t.seller_id
     WHERE t.settlement IN ('due', 'on_hold') AND t.seller_payout_minor > 0
     GROUP BY t.seller_id, se.name, se.email, sh.name, t.currency,
              pa.bank_name, pa.account_name, pa.account_number_last4
     ORDER BY min(t.delivered_at) FILTER (WHERE t.settlement = 'due') NULLS LAST, se.name`,
    [holdDays],
    db,
  );

export interface OwedShopOrder {
  shopOrderId: string;
  orderNumber: string;
  currency: string;
  amountMinor: number;
  deliveredAt: Date | null;
  settlement: "due" | "on_hold";
}

/** One seller's shop orders Ebuy still has to pay (in one currency, if given), oldest delivery first. */
export const listOwedShopOrders = (
  sellerId: string,
  options: { holdDays: number; currency?: string },
  db?: Queryable,
) =>
  query<OwedShopOrder>(
    `WITH t AS (${settlementSql("$2", OWED_ONLY)})
     SELECT shop_order_id AS "shopOrderId", order_number AS "orderNumber", currency,
            seller_payout_minor AS "amountMinor", delivered_at AS "deliveredAt", settlement
     FROM t
     WHERE seller_id = $1 AND settlement IN ('due', 'on_hold')
       AND ($3::text IS NULL OR currency = $3)
     ORDER BY delivered_at, order_number`,
    [sellerId, options.holdDays, options.currency ?? null],
    db,
  );

export type RecordPayoutResult =
  | { status: "recorded"; payoutId: string; amountMinor: number; currency: string }
  /** Some shop order is not this seller's, not due, or already paid; unknown ids are counted. */
  | { status: "not_due"; orderNumbers: string[]; unknownCount: number }
  /** The seller's bank account is not the one the admin saw and paid. */
  | { status: "account_changed" }
  | { status: "mixed_currency" }
  | { status: "no_bank_account" };

/**
 * Records a bank transfer to a seller covering the chosen due shop orders.
 * The amount is computed here from the orders, never taken from the client.
 * The shop orders are locked first, and each can only ever be in one payout
 * (primary key), so a double submit or two admins at once cannot pay twice.
 */
export const recordSellerPayout = (
  actor: Actor,
  input: {
    sellerId: string;
    shopOrderIds: string[];
    reference: string;
    note: string | null;
    holdDays: number;
    /** The account shown to the admin when they made the transfer. */
    paidTo: { bankName: string; accountNumberLast4: string };
  },
) =>
  withTransaction(async (client): Promise<RecordPayoutResult> => {
    const ids = [...new Set(input.shopOrderIds)].sort();
    await client.query("SELECT id FROM shop_orders WHERE id = ANY ($1::uuid[]) ORDER BY id FOR UPDATE", [ids]);

    const due = await query<{ shopOrderId: string; orderNumber: string; amountMinor: number; currency: string }>(
      `WITH t AS (${settlementSql("$3", OWED_ONLY)})
       SELECT shop_order_id AS "shopOrderId", order_number AS "orderNumber",
              seller_payout_minor AS "amountMinor", currency
       FROM t
       WHERE shop_order_id = ANY ($1::uuid[]) AND seller_id = $2
         AND settlement = 'due' AND seller_payout_minor > 0`,
      [ids, input.sellerId, input.holdDays],
      client,
    );
    if (due.length !== ids.length) {
      const dueIds = new Set(due.map((row) => row.shopOrderId));
      const missing = await query<{ orderNumber: string }>(
        `SELECT o.order_number AS "orderNumber" FROM shop_orders so JOIN orders o ON o.id = so.order_id
         WHERE so.id = ANY ($1::uuid[]) ORDER BY o.order_number`,
        [ids.filter((id) => !dueIds.has(id))],
        client,
      );
      const notDue = ids.length - dueIds.size;
      return {
        status: "not_due",
        orderNumbers: missing.map((row) => row.orderNumber),
        unknownCount: notDue - missing.length,
      };
    }
    const currencies = new Set(due.map((row) => row.currency));
    if (currencies.size !== 1) return { status: "mixed_currency" };
    const [currency] = currencies;

    const account = await queryOne<{ bankName: string; accountName: string; last4: string; sellerName: string }>(
      `SELECT pa.bank_name AS "bankName", pa.account_name AS "accountName",
              pa.account_number_last4 AS last4, se.name AS "sellerName"
       FROM seller_payout_accounts pa JOIN sellers se ON se.id = pa.seller_id
       WHERE pa.seller_id = $1`,
      [input.sellerId],
      client,
    );
    if (!account) return { status: "no_bank_account" };
    // The record and the seller's message must name the account actually paid.
    if (account.bankName !== input.paidTo.bankName || account.last4 !== input.paidTo.accountNumberLast4) {
      return { status: "account_changed" };
    }

    const amountMinor = due.reduce((sum, row) => sum + row.amountMinor, 0);
    const payout = await queryOne<{ id: string }>(
      `INSERT INTO seller_payouts (seller_id, currency, amount_minor, reference, note,
         bank_name, account_name, account_number_last4, paid_by, paid_by_email)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [input.sellerId, currency, amountMinor, input.reference, input.note,
        account.bankName, account.accountName, account.last4, actor.id, actor.email],
      client,
    );
    await client.query(
      `INSERT INTO seller_payout_items (payout_id, shop_order_id, amount_minor)
       SELECT $1, id, amount FROM unnest($2::uuid[], $3::bigint[]) AS item(id, amount)`,
      [payout!.id, due.map((row) => row.shopOrderId), due.map((row) => row.amountMinor)],
    );
    await recordAuditEvent(client, actor, {
      action: "payout.recorded",
      targetType: "seller",
      targetId: input.sellerId,
      details: {
        payoutId: payout!.id,
        seller: account.sellerName,
        amountMinor,
        currency,
        reference: input.reference,
        orderNumbers: due.map((row) => row.orderNumber).sort(),
      },
    });
    return { status: "recorded", payoutId: payout!.id, amountMinor, currency };
  });
