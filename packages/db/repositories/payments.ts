import { query, queryOne, Queryable, withTransaction } from "../index";

export type PaymentStatus = "initialized" | "succeeded" | "failed" | "abandoned";

/** Payment providers (declared once in packages/payments); stored on each payment. */
export type { PaymentProviderId } from "@packages/payments/provider";
import type { PaymentProviderId } from "@packages/payments/provider";

export interface Payment {
  id: string;
  orderId: string;
  provider: PaymentProviderId;
  reference: string;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  authorizationUrl: string | null;
  failureReason: string | null;
  requiresRefund: boolean;
  verifiedAt: Date | null;
  createdAt: Date;
}

const COLUMNS = `
  id, order_id AS "orderId", provider, reference, amount_minor AS "amountMinor",
  currency, status, authorization_url AS "authorizationUrl",
  failure_reason AS "failureReason", requires_refund AS "requiresRefund",
  verified_at AS "verifiedAt", created_at AS "createdAt"`;

export type StartPaymentResult =
  | { status: "started"; payment: Payment; buyerEmail: string; orderNumber: string }
  | { status: "not_found" }
  | { status: "not_payable"; reason: string };

/**
 * Records a new payment attempt for one of the buyer's unpaid online
 * orders. The amount always comes from the order, never from the client.
 */
export const startPayment = (orderId: string, userId: string, reference: string, provider: PaymentProviderId = "paystack") =>
  withTransaction(async (client): Promise<StartPaymentResult> => {
    const order = await queryOne<{
      status: string;
      paymentMethod: string;
      totalMinor: number;
      currency: string;
      reservedUntil: Date | null;
      orderNumber: string;
      email: string;
    }>(
      `SELECT o.status, o.payment_method AS "paymentMethod", o.total_minor AS "totalMinor",
              o.currency, o.reserved_until AS "reservedUntil",
              o.order_number AS "orderNumber", u.email
       FROM orders o JOIN users u ON u.id = o.user_id
       WHERE o.id = $1 AND o.user_id = $2
       FOR UPDATE OF o`,
      [orderId, userId],
      client,
    );
    if (!order) return { status: "not_found" };
    if (order.paymentMethod !== "online") {
      return { status: "not_payable", reason: "This order is paid on delivery." };
    }
    if (order.status !== "pending_payment") {
      return { status: "not_payable", reason: `This order is ${order.status.replace("_", " ")}.` };
    }
    if (!order.reservedUntil || order.reservedUntil <= new Date()) {
      return { status: "not_payable", reason: "The time to pay for this order has passed." };
    }

    const payment = await queryOne<Payment>(
      `INSERT INTO payments (order_id, provider, reference, amount_minor, currency, status)
       VALUES ($1, $5, $2, $3, $4, 'initialized')
       RETURNING ${COLUMNS}`,
      [orderId, reference, order.totalMinor, order.currency, provider],
      client,
    );
    return {
      status: "started",
      payment: payment!,
      buyerEmail: order.email,
      orderNumber: order.orderNumber,
    };
  });

export const setPaymentAuthorizationUrl = async (
  reference: string,
  url: string,
  db?: Queryable,
) => {
  await queryOne(
    "UPDATE payments SET authorization_url = $2 WHERE reference = $1 RETURNING id",
    [reference, url],
    db,
  );
};

/** Marks an attempt that never reached the provider as failed. */
export const markPaymentFailed = async (reference: string, reason: string, db?: Queryable) => {
  await queryOne(
    `UPDATE payments SET status = 'failed', failure_reason = $2
     WHERE reference = $1 AND status = 'initialized' RETURNING id`,
    [reference, reason],
    db,
  );
};

export interface ProviderVerification {
  /**
   * The provider-neutral outcome (see packages/payments): "pending" leaves
   * the payment as it is, anything but "success" records a failed attempt.
   */
  status: "success" | "failed" | "abandoned" | "pending";
  amountMinor: number;
  currency: string;
  payload: unknown;
}

export type ConfirmResult =
  | "paid"
  | "pending"
  | "already_processed"
  | "not_successful"
  | "amount_mismatch"
  | "refund_required"
  | "unknown_reference";

/**
 * Provider statuses for a transaction that has not finished yet. They are not
 * failures: the buyer may still be paying or the bank is still processing.
 */
const IN_PROGRESS_STATUSES = new Set<ProviderVerification["status"]>(["pending"]);

/**
 * Applies a provider-verified payment result. This is the only way an order
 * becomes paid. It is idempotent (webhooks and the verify call may both
 * arrive) and checks that the amount and currency match the order.
 */
export const confirmPayment = (reference: string, verification: ProviderVerification) =>
  withTransaction(async (client): Promise<ConfirmResult> => {
    const payment = await queryOne<{
      id: string;
      orderId: string;
      status: PaymentStatus;
      amountMinor: number;
      currency: string;
    }>(
      `SELECT id, order_id AS "orderId", status, amount_minor AS "amountMinor", currency
       FROM payments WHERE reference = $1 FOR UPDATE`,
      [reference],
      client,
    );
    if (!payment) return "unknown_reference";
    if (payment.status === "succeeded") return "already_processed";
    if (IN_PROGRESS_STATUSES.has(verification.status)) return "pending";

    const order = await queryOne<{ status: string; totalMinor: number; currency: string }>(
      `SELECT status, total_minor AS "totalMinor", currency FROM orders
       WHERE id = $1 FOR UPDATE`,
      [payment.orderId],
      client,
    );
    const payload = JSON.stringify(verification.payload ?? null);

    if (verification.status !== "success") {
      await client.query(
        `UPDATE payments SET status = $2, provider_payload = $3::jsonb, verified_at = now()
         WHERE id = $1`,
        [payment.id, verification.status === "abandoned" ? "abandoned" : "failed", payload],
      );
      return "not_successful";
    }

    const amountMatches =
      verification.amountMinor === payment.amountMinor &&
      verification.currency.toUpperCase() === payment.currency &&
      payment.amountMinor === order!.totalMinor &&
      payment.currency === order!.currency;
    if (!amountMatches) {
      await client.query(
        `UPDATE payments SET status = 'failed', provider_payload = $2::jsonb, verified_at = now(),
           failure_reason = 'amount_mismatch', requires_refund = true,
           -- What actually arrived: that is what must be refunded.
           received_amount_minor = $3, received_currency = upper($4)
         WHERE id = $1`,
        [payment.id, payload, verification.amountMinor, verification.currency],
      );
      return "amount_mismatch";
    }

    const otherSuccess = await queryOne<{ id: string }>(
      "SELECT id FROM payments WHERE order_id = $1 AND status = 'succeeded'",
      [payment.orderId],
      client,
    );

    if (otherSuccess) {
      // The order was already paid by another attempt. Only one payment per
      // order can be "succeeded", so record this one as failed and owed back.
      await client.query(
        `UPDATE payments SET status = 'failed', provider_payload = $2::jsonb, verified_at = now(),
           failure_reason = 'duplicate_payment', requires_refund = true
         WHERE id = $1`,
        [payment.id, payload],
      );
      return "refund_required";
    }

    if (order!.status !== "pending_payment") {
      // Money arrived after the order expired or was cancelled; its stock has
      // been released, so the order is not revived. The buyer is refunded.
      await client.query(
        `UPDATE payments SET status = 'succeeded', provider_payload = $2::jsonb, verified_at = now(),
           failure_reason = 'order_not_payable', requires_refund = true
         WHERE id = $1`,
        [payment.id, payload],
      );
      return "refund_required";
    }

    await client.query(
      `UPDATE payments SET status = 'succeeded', provider_payload = $2::jsonb, verified_at = now()
       WHERE id = $1`,
      [payment.id, payload],
    );
    await client.query(
      `UPDATE orders SET status = 'paid', paid_at = now(), reserved_until = NULL
       WHERE id = $1`,
      [payment.orderId],
    );
    await client.query(
      "UPDATE shop_orders SET status = 'processing' WHERE order_id = $1 AND status = 'awaiting_payment'",
      [payment.orderId],
    );
    return "paid";
  });

export const findPaymentByReference = (reference: string, db?: Queryable) =>
  queryOne<Payment & { userId: string }>(
    `SELECT payment.*, o.user_id AS "userId"
     FROM (SELECT ${COLUMNS} FROM payments WHERE reference = $1) payment
     JOIN orders o ON o.id = payment."orderId"`,
    [reference],
    db,
  );

export interface SplitPartRow {
  shopOrderId: string;
  sellerPayoutMinor: number;
  /** The seller's settlement account with this payment's provider, if connected. */
  providerAccountCode: string | null;
}

/**
 * Each shop's part of an order with its seller's settlement account at the
 * given provider (an account at another provider cannot receive this split).
 */
export const findOrderSplitParts = (orderId: string, provider: PaymentProviderId, db?: Queryable) =>
  query<SplitPartRow>(
    `SELECT so.id AS "shopOrderId", so.seller_payout_minor::float8 AS "sellerPayoutMinor",
            CASE WHEN spa.provider = $2 THEN spa.provider_account_code END AS "providerAccountCode"
     FROM shop_orders so
     JOIN shops s ON s.id = so.shop_id
     LEFT JOIN seller_payout_accounts spa ON spa.seller_id = s.seller_id
     WHERE so.order_id = $1
     ORDER BY so.id`,
    [orderId, provider],
    db,
  );

/** Records how the payment was split, for reconciling seller payouts. */
export const setPaymentSplit = async (reference: string, split: unknown, db?: Queryable) => {
  await query("UPDATE payments SET split = $2::jsonb WHERE reference = $1", [
    reference,
    JSON.stringify(split),
  ], db);
};
