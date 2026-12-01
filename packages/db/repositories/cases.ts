import { PoolClient } from "pg";
import { isPgError, PG_ERROR, query, queryOne, Queryable, withTransaction } from "../index";
import { Actor, recordAuditEvent } from "./admins";

/**
 * Cancellation requests, returns and disputes on one shop's part of an
 * order, and the refunds they lead to. Every buyer and seller function is
 * scoped to the acting buyer (user id) or shop (shop id) from the session.
 */

export type CaseKind = "cancellation" | "return" | "dispute";
export type CaseStatus =
  | "requested"
  | "approved"
  | "open"
  | "accepted"
  | "declined"
  | "completed"
  | "withdrawn"
  | "resolved"
  | "escalated";
export type CaseParty = "buyer" | "seller" | "admin";

export const OPEN_STATUSES: CaseStatus[] = ["requested", "approved", "open"];

export const CASE_REASONS: Record<CaseKind, string[]> = {
  cancellation: ["changed_mind", "ordered_by_mistake", "found_better_price", "delivery_too_slow", "other"],
  return: ["damaged", "wrong_item", "not_as_described", "missing_parts", "other"],
  dispute: ["not_received", "request_declined", "seller_not_responding", "not_as_described", "other"],
};

export interface CasePolicy {
  /** Days after delivery a buyer can ask for a return or open a dispute. */
  returnWindowDays: number;
  /** Days a seller has to answer a request before the buyer can take it to Ebuy. */
  answerDays: number;
  /** Days after a seller declines during which the buyer can take it to Ebuy. */
  escalationDays: number;
}

export interface ReturnItem {
  orderItemId: string;
  quantity: number;
}

export interface OrderCase {
  id: string;
  shopOrderId: string;
  orderId: string;
  orderNumber: string;
  shopId: string;
  shopName: string;
  buyerName: string;
  kind: CaseKind;
  status: CaseStatus;
  reason: string;
  details: string;
  items: (ReturnItem & { title: string; unitPriceMinor: number })[] | null;
  refundMinor: number | null;
  currency: string;
  paymentMethod: "online" | "cash_on_delivery";
  sellerResponse: string | null;
  escalatedFrom: string | null;
  outcome: "refund_buyer" | "release_to_seller" | null;
  outcomeNote: string | null;
  /** For online orders: the refund owed or made, if any. */
  refund: { amountMinor: number; refundedAt: Date | null } | null;
  createdAt: Date;
  /** Last change (for an approved return: when it was approved). */
  updatedAt: Date;
  closedAt: Date | null;
}

/**
 * What a shop order has refunded so far through cases: completed returns,
 * accepted cancellations and disputes decided for the buyer (online or cash),
 * or the Ebuy refunds recorded for it, whichever is more. `so` is the
 * shop_orders alias.
 */
const REFUNDED_SQL = (so: string) => `GREATEST(
    COALESCE((SELECT sum(rc.refund_minor) FROM order_cases rc WHERE rc.shop_order_id = ${so}.id
              AND ((rc.kind = 'return' AND rc.status = 'completed')
                   OR (rc.kind = 'cancellation' AND rc.status = 'accepted')
                   OR (rc.kind = 'dispute' AND rc.status = 'resolved' AND rc.outcome = 'refund_buyer'))), 0),
    COALESCE((SELECT sum(rr.amount_minor) FROM order_refunds rr WHERE rr.shop_order_id = ${so}.id), 0))`;

const CASE_SELECT = `
  SELECT c.id, c.shop_order_id AS "shopOrderId", c.order_id AS "orderId", o.order_number AS "orderNumber",
         c.shop_id AS "shopId", sh.name AS "shopName", u.name AS "buyerName",
         c.kind, c.status, c.reason, c.details,
         (SELECT json_agg(json_build_object(
                   'orderItemId', it.item ->> 'orderItemId', 'quantity', (it.item ->> 'quantity')::int,
                   'title', oi.title, 'unitPriceMinor', oi.unit_price_minor) ORDER BY it.n)
          FROM jsonb_array_elements(c.items) WITH ORDINALITY AS it(item, n)
          JOIN order_items oi ON oi.id = (it.item ->> 'orderItemId')::uuid) AS items,
         c.refund_minor AS "refundMinor", c.currency, o.payment_method AS "paymentMethod",
         c.seller_response AS "sellerResponse", c.escalated_from AS "escalatedFrom",
         c.outcome, c.outcome_note AS "outcomeNote",
         (SELECT json_build_object('amountMinor', r.amount_minor, 'refundedAt', r.refunded_at)
          FROM order_refunds r WHERE r.case_id = c.id) AS refund,
         c.created_at AS "createdAt", c.updated_at AS "updatedAt", c.closed_at AS "closedAt"
  FROM order_cases c
  JOIN orders o ON o.id = c.order_id
  JOIN shops sh ON sh.id = c.shop_id
  JOIN users u ON u.id = c.user_id`;

export interface CaseMessage {
  id: number;
  author: CaseParty;
  body: string;
  createdAt: Date;
}

const caseMessages = (caseId: string, db?: Queryable) =>
  query<CaseMessage>(
    `SELECT id, author, body, created_at AS "createdAt" FROM order_case_messages WHERE case_id = $1 ORDER BY id`,
    [caseId],
    db,
  );

/** A shop order as the buyer sees it, locked for the change being made. */
interface ShopOrderState {
  id: string;
  orderId: string;
  shopId: string;
  status: string;
  orderStatus: string;
  paymentMethod: "online" | "cash_on_delivery";
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  /** The shop order's total less everything refunded so far. */
  leftMinor: number;
  deliveredAt: Date | null;
}

const lockBuyerShopOrder = (client: PoolClient, shopOrderId: string, userId: string) =>
  queryOne<ShopOrderState>(
    `SELECT so.id, so.order_id AS "orderId", so.shop_id AS "shopId", so.status,
            o.status AS "orderStatus", o.payment_method AS "paymentMethod", o.currency,
            so.subtotal_minor AS "subtotalMinor", so.discount_minor AS "discountMinor", so.total_minor AS "totalMinor",
            (so.total_minor - ${REFUNDED_SQL("so")})::bigint AS "leftMinor",
            (SELECT max(e.created_at) FROM shop_order_status_events e
             WHERE e.shop_order_id = so.id AND e.status = 'delivered') AS "deliveredAt"
     FROM shop_orders so JOIN orders o ON o.id = so.order_id
     WHERE so.id = $1 AND o.user_id = $2
     FOR UPDATE OF so`,
    [shopOrderId, userId],
    client,
  );

const withinDays = (from: Date | null, days: number) =>
  from !== null && from.getTime() + days * 24 * 60 * 60 * 1000 > Date.now();

export type OpenCaseResult =
  | { status: "opened"; caseId: string }
  | { status: "not_found" }
  /** The order is not in a state this kind of case allows (with a reason for the buyer). */
  | { status: "not_eligible"; why: string }
  /** Another request or dispute is already open for this order. */
  | { status: "case_open" }
  | { status: "invalid_items" };

const insertCase = async (
  client: PoolClient,
  values: {
    shopOrder: ShopOrderState;
    userId: string;
    kind: CaseKind;
    status: CaseStatus;
    reason: string;
    details: string;
    items?: ReturnItem[] | null;
    refundMinor?: number | null;
    escalatedFrom?: string | null;
  },
): Promise<OpenCaseResult> => {
  try {
    const row = await queryOne<{ id: string }>(
      `INSERT INTO order_cases (shop_order_id, order_id, user_id, shop_id, kind, status, reason, details,
         items, refund_minor, currency, escalated_from)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12) RETURNING id`,
      [
        values.shopOrder.id,
        values.shopOrder.orderId,
        values.userId,
        values.shopOrder.shopId,
        values.kind,
        values.status,
        values.reason,
        values.details,
        values.items ? JSON.stringify(values.items) : null,
        values.refundMinor ?? null,
        values.shopOrder.currency,
        values.escalatedFrom ?? null,
      ],
      client,
    );
    return { status: "opened", caseId: row!.id };
  } catch (error) {
    if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION, "order_cases_one_open")) return { status: "case_open" };
    throw error;
  }
};

/** Ebuy has already decided a dispute on this shop order. */
const hasDecidedDispute = async (client: PoolClient, shopOrderId: string) =>
  (await queryOne(
    `SELECT 1 FROM order_cases WHERE shop_order_id = $1 AND kind = 'dispute' AND status = 'resolved'`,
    [shopOrderId],
    client,
  )) !== null;

const hasOpenCase = async (client: PoolClient, shopOrderId: string) =>
  (await queryOne(
    `SELECT 1 FROM order_cases WHERE shop_order_id = $1 AND status IN ('requested', 'approved', 'open')`,
    [shopOrderId],
    client,
  )) !== null;

// ------------------------------------------------------------------- buyer

/**
 * Asks the shop to cancel a paid online order it has not shipped yet. (A
 * pay-on-delivery order is cancelled directly while nothing has shipped.)
 */
export const requestCancellation = (userId: string, shopOrderId: string, input: { reason: string; details: string }) =>
  withTransaction(async (client): Promise<OpenCaseResult> => {
    const so = await lockBuyerShopOrder(client, shopOrderId, userId);
    if (!so) return { status: "not_found" };
    if (so.paymentMethod !== "online" || so.orderStatus !== "paid") {
      return { status: "not_eligible", why: "Only paid online orders can be cancelled this way." };
    }
    if (so.status !== "processing" && so.status !== "packed") {
      return { status: "not_eligible", why: "The shop has already sent this order. Ask for a return once it arrives." };
    }
    if (await hasOpenCase(client, so.id)) return { status: "case_open" };
    return insertCase(client, {
      shopOrder: so,
      userId,
      kind: "cancellation",
      status: "requested",
      reason: input.reason,
      details: input.details,
      refundMinor: so.totalMinor,
    });
  });

/**
 * Asks to return delivered items, within the return window. The refund is
 * the items' price less their share of any discount (shipping is kept), and
 * never more than what is left after earlier returns.
 */
export const requestReturn = (
  userId: string,
  shopOrderId: string,
  input: { reason: string; details: string; items: ReturnItem[] },
  policy: CasePolicy,
) =>
  withTransaction(async (client): Promise<OpenCaseResult> => {
    const so = await lockBuyerShopOrder(client, shopOrderId, userId);
    if (!so) return { status: "not_found" };
    if (so.status !== "delivered") return { status: "not_eligible", why: "Returns open once the order is delivered." };
    if (!withinDays(so.deliveredAt, policy.returnWindowDays)) {
      return { status: "not_eligible", why: `Returns close ${policy.returnWindowDays} days after delivery.` };
    }
    if (await hasOpenCase(client, so.id)) return { status: "case_open" };
    if (await hasDecidedDispute(client, so.id)) {
      return { status: "not_eligible", why: "Ebuy has already decided on this order. Contact Ebuy support for anything else." };
    }

    // How many of each item can still be returned (bought less already returned).
    const available = await query<{ id: string; unitPriceMinor: number; left: number }>(
      `SELECT oi.id, oi.unit_price_minor AS "unitPriceMinor",
              oi.quantity - COALESCE((
                SELECT sum((it ->> 'quantity')::int) FROM order_cases c, jsonb_array_elements(c.items) it
                WHERE c.shop_order_id = oi.shop_order_id AND c.kind = 'return' AND c.status = 'completed'
                  AND it ->> 'orderItemId' = oi.id::text), 0)::int AS left
       FROM order_items oi WHERE oi.shop_order_id = $1`,
      [so.id],
      client,
    );
    const byId = new Map(available.map((item) => [item.id, item]));
    const seen = new Set<string>();
    let goodsMinor = 0;
    for (const item of input.items) {
      const line = byId.get(item.orderItemId);
      if (!line || seen.has(item.orderItemId) || item.quantity < 1 || item.quantity > line.left) {
        return { status: "invalid_items" };
      }
      seen.add(item.orderItemId);
      goodsMinor += line.unitPriceMinor * item.quantity;
    }
    if (goodsMinor === 0) return { status: "invalid_items" };
    // The order's discount is shared across its goods in proportion (exact
    // integer maths), and nothing beyond what is left of the order is refunded.
    const share =
      so.subtotalMinor > 0
        ? Number((BigInt(goodsMinor) * BigInt(so.subtotalMinor - so.discountMinor)) / BigInt(so.subtotalMinor))
        : 0;
    const refundMinor = Math.min(share, so.leftMinor);
    if (refundMinor <= 0) return { status: "not_eligible", why: "This order has already been refunded in full." };

    return insertCase(client, {
      shopOrder: so,
      userId,
      kind: "return",
      status: "requested",
      reason: input.reason,
      details: input.details,
      items: input.items,
      refundMinor,
    });
  });

/**
 * Asks Ebuy to decide. Allowed when a request was declined recently, the
 * seller has not answered a request in time, or the order has been sent
 * (not received, or a problem within the return window).
 */
export const openDispute = (
  userId: string,
  shopOrderId: string,
  input: { reason: string; details: string },
  policy: CasePolicy,
) =>
  withTransaction(async (client): Promise<OpenCaseResult> => {
    const so = await lockBuyerShopOrder(client, shopOrderId, userId);
    if (!so) return { status: "not_found" };
    if (so.orderStatus !== "paid" && so.orderStatus !== "confirmed") {
      return { status: "not_eligible", why: "Only placed orders can be disputed." };
    }
    if (await hasDecidedDispute(client, so.id)) {
      return { status: "not_eligible", why: "Ebuy has already decided on this order. Contact Ebuy support for anything else." };
    }

    const latest = await queryOne<{
      id: string;
      status: CaseStatus;
      kind: CaseKind;
      createdAt: Date;
      updatedAt: Date;
      closedAt: Date | null;
    }>(
      `SELECT id, status, kind, created_at AS "createdAt", updated_at AS "updatedAt", closed_at AS "closedAt" FROM order_cases
       WHERE shop_order_id = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [so.id],
      client,
    );

    let escalatedFrom: string | null = null;
    if (latest && OPEN_STATUSES.includes(latest.status)) {
      // A request the seller has not answered, or a return they approved but
      // never confirmed receiving, can be taken to Ebuy once their time is up.
      if (latest.kind === "dispute") return { status: "case_open" };
      const waitingSince = latest.status === "approved" ? latest.updatedAt : latest.createdAt;
      if (withinDays(waitingSince, policy.answerDays)) {
        return {
          status: "not_eligible",
          why: `The shop has ${policy.answerDays} days to answer your request before Ebuy can step in.`,
        };
      }
      await client.query(`UPDATE order_cases SET status = 'escalated', closed_at = now() WHERE id = $1`, [latest.id]);
      escalatedFrom = latest.id;
    } else if (latest && latest.status === "declined" && withinDays(latest.closedAt, policy.escalationDays)) {
      escalatedFrom = latest.id;
    } else {
      if (so.status === "cancelled") return { status: "not_eligible", why: "This order was cancelled." };
      const sent = ["shipped", "out_for_delivery"].includes(so.status);
      const recentlyDelivered = so.status === "delivered" && withinDays(so.deliveredAt, policy.returnWindowDays);
      if (!sent && !recentlyDelivered) {
        return {
          status: "not_eligible",
          why: "Ebuy can step in once the order is sent, if the shop declines your request, or if the shop does not answer.",
        };
      }
    }

    return insertCase(client, {
      shopOrder: so,
      userId,
      kind: "dispute",
      status: "open",
      reason: input.reason,
      details: input.details,
      escalatedFrom,
    });
  });

export type SimpleResult = "done" | "not_found" | "not_allowed";

/** The buyer withdraws an open request or dispute. */
export const withdrawCase = async (userId: string, caseId: string, db?: Queryable): Promise<SimpleResult> => {
  const row = await queryOne<{ id: string }>(
    `UPDATE order_cases SET status = 'withdrawn', closed_at = now()
     WHERE id = $1 AND user_id = $2 AND status IN ('requested', 'approved', 'open') RETURNING id`,
    [caseId, userId],
    db,
  );
  if (row) return "done";
  const exists = await queryOne("SELECT 1 FROM order_cases WHERE id = $1 AND user_id = $2", [caseId, userId], db);
  return exists ? "not_allowed" : "not_found";
};

/** The buyer's cases on one order (or all), newest first. */
export const listBuyerCases = (userId: string, options: { orderId?: string; limit: number; offset: number }, db?: Queryable) =>
  query<OrderCase>(
    `${CASE_SELECT} WHERE c.user_id = $1 AND ($2::uuid IS NULL OR c.order_id = $2)
     ORDER BY c.created_at DESC, c.id LIMIT $3 OFFSET $4`,
    [userId, options.orderId ?? null, options.limit, options.offset],
    db,
  );

export type CaseViewer = { party: "buyer"; userId: string } | { party: "seller"; shopId: string } | { party: "admin" };

const viewerFilter = (viewer: CaseViewer) =>
  viewer.party === "buyer" ? "c.user_id = $2" : viewer.party === "seller" ? "c.shop_id = $2" : "$2::text IS NULL";
const viewerId = (viewer: CaseViewer) =>
  viewer.party === "buyer" ? viewer.userId : viewer.party === "seller" ? viewer.shopId : null;

/** One case with its messages, if the viewer is part of it (admins: disputes only). */
export const findCase = async (viewer: CaseViewer, caseId: string, db?: Queryable) => {
  const found = await queryOne<OrderCase>(
    `${CASE_SELECT} WHERE c.id = $1 AND ${viewerFilter(viewer)}
       ${viewer.party === "admin" ? "AND c.kind = 'dispute'" : ""}`,
    [caseId, viewerId(viewer)],
    db,
  );
  if (!found) return null;
  return { case: found, messages: await caseMessages(caseId, db) };
};

/**
 * Adds a message to a case. Buyers and sellers write while it is open;
 * admins write on disputes.
 */
export const addCaseMessage = async (viewer: CaseViewer, caseId: string, body: string, db?: Queryable): Promise<SimpleResult> => {
  const target = await queryOne<{ status: CaseStatus; kind: CaseKind }>(
    `SELECT c.status, c.kind FROM order_cases c WHERE c.id = $1 AND ${viewerFilter(viewer)}`,
    [caseId, viewerId(viewer)],
    db,
  );
  if (!target || (viewer.party === "admin" && target.kind !== "dispute")) return "not_found";
  if (!OPEN_STATUSES.includes(target.status)) return "not_allowed";
  await query(`INSERT INTO order_case_messages (case_id, author, body) VALUES ($1, $2, $3)`, [caseId, viewer.party, body], db);
  return "done";
};

// ------------------------------------------------------------------ seller

/** The shop's cases: open ones first (oldest first), then closed ones (newest first). */
export const listShopCases = (shopId: string, options: { open: boolean; limit: number; offset: number }, db?: Queryable) =>
  query<OrderCase>(
    `${CASE_SELECT} WHERE c.shop_id = $1 AND (c.status IN ('requested', 'approved', 'open')) = $2
     ORDER BY ${options.open ? "c.created_at ASC" : "c.closed_at DESC"}, c.id LIMIT $3 OFFSET $4`,
    [shopId, options.open, options.limit, options.offset],
    db,
  );

export const countOpenShopCases = async (shopId: string, db?: Queryable) =>
  (
    await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM order_cases WHERE shop_id = $1 AND status IN ('requested', 'approved')`,
      [shopId],
      db,
    )
  )?.n ?? 0;

/** Records the refund owed for an online order's case (pay-on-delivery buyers are refunded by the seller). */
const createRefundIfOnline = async (client: PoolClient, caseId: string, shopOrderId: string, amountMinor: number) => {
  if (amountMinor <= 0) return;
  const payment = await queryOne<{ id: string; currency: string }>(
    `SELECT p.id, p.currency FROM payments p JOIN shop_orders so ON so.order_id = p.order_id
     JOIN orders o ON o.id = so.order_id
     WHERE so.id = $1 AND o.payment_method = 'online' AND p.status = 'succeeded' AND NOT p.requires_refund
     ORDER BY p.verified_at, p.id LIMIT 1`,
    [shopOrderId],
    client,
  );
  if (!payment) return;
  // Never refund more than was paid for this shop order, across all its cases.
  const room = await queryOne<{ left: number }>(
    `SELECT (so.total_minor - COALESCE((SELECT sum(r.amount_minor) FROM order_refunds r WHERE r.shop_order_id = so.id), 0))::bigint AS left
     FROM shop_orders so WHERE so.id = $1`,
    [shopOrderId],
    client,
  );
  const amount = Math.min(amountMinor, room?.left ?? 0);
  if (amount <= 0) return;
  await client.query(
    `INSERT INTO order_refunds (case_id, shop_order_id, payment_id, amount_minor, currency) VALUES ($1, $2, $3, $4, $5)`,
    [caseId, shopOrderId, payment.id, amount, payment.currency],
  );
};

/** Returns a cancelled shop order's items to stock. */
const releaseShopOrderStock = (client: PoolClient, shopOrderId: string) =>
  client.query(
    `UPDATE products p SET stock = p.stock + r.quantity
     FROM (SELECT oi.product_id, sum(oi.quantity)::int AS quantity FROM order_items oi
           WHERE oi.shop_order_id = $1 AND oi.product_id IS NOT NULL GROUP BY oi.product_id) r
     WHERE p.id = r.product_id`,
    [shopOrderId],
  );

/** Cancels a shop order that has not left the shop, returning its stock. True if it was cancelled. */
const cancelUnsentShopOrder = async (client: PoolClient, shopOrderId: string) => {
  const cancelled = await queryOne(
    `UPDATE shop_orders SET status = 'cancelled' WHERE id = $1 AND status IN ('processing', 'packed') RETURNING id`,
    [shopOrderId],
    client,
  );
  if (cancelled) await releaseShopOrderStock(client, shopOrderId);
  return cancelled !== null;
};

export type SellerAction =
  | { action: "accept" }
  | { action: "decline"; response: string }
  | { action: "approve"; response?: string | null }
  | { action: "received" };

export type RespondResult = "done" | "not_found" | "not_allowed" | "already_sent";

/**
 * The seller answers a request: accepts or declines a cancellation; approves
 * or declines a return, then confirms the returned items arrived.
 */
export const respondToCase = (shopId: string, caseId: string, answer: SellerAction) =>
  withTransaction(async (client): Promise<RespondResult> => {
    const target = await queryOne<{ kind: CaseKind; status: CaseStatus; shopOrderId: string; refundMinor: number | null }>(
      `SELECT kind, status, shop_order_id AS "shopOrderId", refund_minor AS "refundMinor"
       FROM order_cases WHERE id = $1 AND shop_id = $2 FOR UPDATE`,
      [caseId, shopId],
      client,
    );
    if (!target) return "not_found";
    const set = (status: CaseStatus, closed: boolean, response?: string | null) =>
      client.query(
        `UPDATE order_cases SET status = $2, seller_response = COALESCE($3, seller_response)
           ${closed ? ", closed_at = now()" : ""}
         WHERE id = $1`,
        [caseId, status, response ?? null],
      );

    if (target.kind === "cancellation" && target.status === "requested") {
      if (answer.action === "accept") {
        // Lock the shop order, then cancel it only if it has not been sent.
        await client.query("SELECT 1 FROM shop_orders WHERE id = $1 FOR UPDATE", [target.shopOrderId]);
        if (!(await cancelUnsentShopOrder(client, target.shopOrderId))) return "already_sent";
        await set("accepted", true);
        await createRefundIfOnline(client, caseId, target.shopOrderId, target.refundMinor ?? 0);
        return "done";
      }
      if (answer.action === "decline") {
        await set("declined", true, answer.response);
        return "done";
      }
    }
    if (target.kind === "return" && target.status === "requested") {
      if (answer.action === "approve") {
        await set("approved", false, answer.response);
        return "done";
      }
      if (answer.action === "decline") {
        await set("declined", true, answer.response);
        return "done";
      }
    }
    if (target.kind === "return" && target.status === "approved" && answer.action === "received") {
      await set("completed", true);
      await createRefundIfOnline(client, caseId, target.shopOrderId, target.refundMinor ?? 0);
      return "done";
    }
    return "not_allowed";
  });

/** True if a cancellation request is waiting on this shop order (it must be answered before shipping). */
export const hasPendingCancellation = async (shopOrderId: string, db?: Queryable) =>
  (await queryOne(
    `SELECT 1 FROM order_cases WHERE shop_order_id = $1 AND kind = 'cancellation' AND status = 'requested'`,
    [shopOrderId],
    db,
  )) !== null;

// ------------------------------------------------------------------- admin

export const listDisputes = (options: { open: boolean; limit: number; offset: number }, db?: Queryable) =>
  query<OrderCase & { shopOrderTotalMinor: number; alreadyRefundedMinor: number }>(
    `SELECT d.*, so.total_minor AS "shopOrderTotalMinor",
            COALESCE((SELECT sum(r.amount_minor) FROM order_refunds r WHERE r.shop_order_id = so.id), 0)::bigint
              AS "alreadyRefundedMinor"
     FROM (${CASE_SELECT} WHERE c.kind = 'dispute' AND (c.status = 'open') = $1) d
     JOIN shop_orders so ON so.id = d."shopOrderId"
     ORDER BY ${options.open ? 'd."createdAt" ASC' : 'd."closedAt" DESC'}, d.id LIMIT $2 OFFSET $3`,
    [options.open, options.limit, options.offset],
    db,
  );

export type ResolveResult = "resolved" | "not_found" | "already_resolved" | "too_much";

/**
 * An admin decides a dispute: refund the buyer (up to what is left of the
 * shop order's total) or release the money to the seller. A refund for a
 * cancellation dispute also cancels the shop order if it has not been sent.
 */
export const resolveDispute = (
  actor: Actor,
  caseId: string,
  decision: { outcome: "refund_buyer"; refundMinor: number; note: string } | { outcome: "release_to_seller"; note: string },
) =>
  withTransaction(async (client): Promise<ResolveResult> => {
    const dispute = await queryOne<{ status: CaseStatus; shopOrderId: string; escalatedKind: CaseKind | null; leftMinor: number; orderNumber: string }>(
      `SELECT c.status, c.shop_order_id AS "shopOrderId",
              (SELECT e.kind FROM order_cases e WHERE e.id = c.escalated_from) AS "escalatedKind",
              (so.total_minor - ${REFUNDED_SQL("so")})::bigint AS "leftMinor",
              o.order_number AS "orderNumber"
       FROM order_cases c JOIN shop_orders so ON so.id = c.shop_order_id JOIN orders o ON o.id = c.order_id
       WHERE c.id = $1 AND c.kind = 'dispute' FOR UPDATE OF c, so`,
      [caseId],
      client,
    );
    if (!dispute) return "not_found";
    if (dispute.status !== "open") return "already_resolved";
    const refundMinor = decision.outcome === "refund_buyer" ? decision.refundMinor : null;
    if (refundMinor !== null && (refundMinor <= 0 || refundMinor > dispute.leftMinor)) return "too_much";

    // Refunding everything that is left of an unsent order the buyer asked to
    // cancel cancels it (before the case closes, so the case notifications are
    // the ones sent). A partial refund leaves the order to go ahead.
    if (refundMinor !== null && refundMinor === dispute.leftMinor && dispute.escalatedKind === "cancellation") {
      await cancelUnsentShopOrder(client, dispute.shopOrderId);
    }
    await client.query(
      `UPDATE order_cases SET status = 'resolved', closed_at = now(), outcome = $2, outcome_note = $3,
         resolved_by = $4, refund_minor = $5
       WHERE id = $1`,
      [caseId, decision.outcome, decision.note, actor.id, refundMinor],
    );
    if (refundMinor !== null) await createRefundIfOnline(client, caseId, dispute.shopOrderId, refundMinor);
    await recordAuditEvent(client, actor, {
      action: "dispute.resolved",
      targetType: "order_case",
      targetId: caseId,
      details: { orderNumber: dispute.orderNumber, outcome: decision.outcome, refundMinor, note: decision.note },
    });
    return "resolved";
  });

export interface OwedOrderRefund {
  id: string;
  caseId: string;
  kind: CaseKind;
  orderId: string;
  orderNumber: string;
  shopName: string;
  buyerEmail: string;
  paymentReference: string;
  amountMinor: number;
  currency: string;
  createdAt: Date;
  /** The seller's share was already sent by the Paystack split: reclaim it. */
  paidBySplit: boolean;
}

/** Refunds owed to buyers from cancellations, returns and disputes, oldest first. */
export const listOwedOrderRefunds = (db?: Queryable) =>
  query<OwedOrderRefund>(
    `SELECT r.id, r.case_id AS "caseId", c.kind, o.id AS "orderId", o.order_number AS "orderNumber",
            sh.name AS "shopName", u.email AS "buyerEmail", p.reference AS "paymentReference",
            r.amount_minor AS "amountMinor", r.currency, r.created_at AS "createdAt",
            EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p.split -> 'paidBySplit', '[]'::jsonb)) part
                    WHERE part ->> 'shopOrderId' = r.shop_order_id::text) AS "paidBySplit"
     FROM order_refunds r
     JOIN order_cases c ON c.id = r.case_id
     JOIN orders o ON o.id = c.order_id
     JOIN shops sh ON sh.id = c.shop_id
     JOIN users u ON u.id = c.user_id
     JOIN payments p ON p.id = r.payment_id
     WHERE r.refunded_at IS NULL
     ORDER BY r.created_at, r.id`,
    [],
    db,
  );

export type RecordRefundResult = "refunded" | "not_found" | "already_refunded";

/** Records that an order refund was made in Paystack, once, with the audit entry. */
export const recordOrderRefund = (actor: Actor, refundId: string, note: string) =>
  withTransaction(async (client): Promise<RecordRefundResult> => {
    const updated = await queryOne<{ amountMinor: number; currency: string; caseId: string }>(
      `UPDATE order_refunds SET refunded_at = now(), refunded_by = $2, refund_note = $3
       WHERE id = $1 AND refunded_at IS NULL
       RETURNING amount_minor AS "amountMinor", currency, case_id AS "caseId"`,
      [refundId, actor.id, note],
      client,
    );
    if (!updated) {
      const exists = await queryOne("SELECT 1 FROM order_refunds WHERE id = $1", [refundId], client);
      return exists ? "already_refunded" : "not_found";
    }
    await recordAuditEvent(client, actor, {
      action: "case.refund_recorded",
      targetType: "order_refund",
      targetId: refundId,
      details: { caseId: updated.caseId, amountMinor: updated.amountMinor, currency: updated.currency, note },
    });
    return "refunded";
  });
