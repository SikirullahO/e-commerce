import { PoolClient } from "pg";
import { getPool, query, queryOne, Queryable, withTransaction } from "../index";
import type { Address } from "./addresses";
import { effectivePriceSql, liveProductSql } from "./visibility";
import { findCheckoutCoupon } from "./discount-codes";
import { CheckoutError, OrderPlan, PaymentMethod, PlanLine, planOrder } from "./order-plan";
import { deliveryRatesFor } from "./delivery-rates";
import { quoteDelivery } from "../../utils/shipping";
import { toMinorUnits } from "../../utils/money";

export type OrderStatus = "pending_payment" | "confirmed" | "paid" | "cancelled" | "expired";
export type ShopOrderStatus =
  | "awaiting_payment"
  | "processing"
  | "packed"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

/** When a shop order reached a status. */
export interface StatusEvent {
  status: ShopOrderStatus;
  at: Date;
}

export interface OrderItem {
  id: string;
  productId: string | null;
  title: string;
  slug: string;
  imageUrl: string | null;
  selectedColor: string | null;
  selectedSize: string | null;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
  /** Whether buyers can still see the product (so it can be opened and reviewed). */
  productLive: boolean;
}

export interface ShopOrder {
  id: string;
  orderId: string;
  shopId: string;
  shopName: string;
  status: ShopOrderStatus;
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
  commissionBps: number;
  commissionMinor: number;
  sellerPayoutMinor: number;
  createdAt: Date;
  items: OrderItem[];
  /** Every status the shop order has had, oldest first. */
  statusHistory: StatusEvent[];
}

export interface ShippingAddressSnapshot {
  label: string;
  fullName: string;
  phoneNumber: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  country: string;
  postalCode: string | null;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  currency: string;
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
  discountCode: string | null;
  shippingAddress: ShippingAddressSnapshot;
  reservedUntil: Date | null;
  paidAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  shopOrders: ShopOrder[];
}

export interface PlaceOrderInput {
  userId: string;
  idempotencyKey: string;
  paymentMethod: PaymentMethod;
  address: Address;
  /** The flat delivery fee for shops that have not set prices of their own. */
  shippingPerShopMinor: number;
  commissionBps: number;
  /** How long stock stays reserved for an unpaid online order. */
  reservationMinutes: number;
  couponCode?: string;
  /**
   * The total the buyer was shown, in major units. When given, the order is
   * refused (total_changed) if prices or delivery changed since then.
   */
  expectedTotal?: number;
}

const ITEMS_JSON = `
  COALESCE((
    SELECT json_agg(json_build_object(
      'id', oi.id, 'productId', oi.product_id, 'title', oi.title, 'slug', oi.slug,
      'imageUrl', oi.image_url, 'selectedColor', oi.selected_color,
      'selectedSize', oi.selected_size, 'unitPriceMinor', oi.unit_price_minor,
      'quantity', oi.quantity, 'lineTotalMinor', oi.line_total_minor,
      'productLive', EXISTS (SELECT 1 FROM products p WHERE p.id = oi.product_id
                             AND ${liveProductSql("p")})
    ) ORDER BY oi.created_at, oi.id)
    FROM order_items oi WHERE oi.shop_order_id = so.id
  ), '[]'::json)`;

const STATUS_HISTORY_JSON = `
  COALESCE((
    SELECT json_agg(json_build_object('status', ev.status, 'at', ev.created_at)
                    ORDER BY ev.created_at, ev.id)
    FROM shop_order_status_events ev WHERE ev.shop_order_id = so.id
  ), '[]'::json)`;

const SHOP_ORDER_JSON = `
  json_build_object(
    'id', so.id, 'orderId', so.order_id, 'shopId', so.shop_id, 'shopName', sh.name,
    'status', so.status, 'subtotalMinor', so.subtotal_minor,
    'shippingMinor', so.shipping_minor, 'discountMinor', so.discount_minor,
    'totalMinor', so.total_minor, 'commissionBps', so.commission_bps,
    'commissionMinor', so.commission_minor,
    'sellerPayoutMinor', so.seller_payout_minor, 'createdAt', so.created_at,
    'items', ${ITEMS_JSON},
    'statusHistory', ${STATUS_HISTORY_JSON}
  )`;

/** An order with its shop orders and items, in one query. */
const ORDER_SELECT = `
  SELECT o.id, o.order_number AS "orderNumber", o.user_id AS "userId", o.status,
         o.payment_method AS "paymentMethod", o.currency,
         o.subtotal_minor AS "subtotalMinor", o.shipping_minor AS "shippingMinor",
         o.discount_minor AS "discountMinor", o.total_minor AS "totalMinor",
         o.discount_code AS "discountCode",
         o.shipping_address AS "shippingAddress", o.reserved_until AS "reservedUntil",
         o.paid_at AS "paidAt", o.cancelled_at AS "cancelledAt", o.created_at AS "createdAt",
         COALESCE((
           SELECT json_agg(${SHOP_ORDER_JSON} ORDER BY sh.name, so.id)
           FROM shop_orders so JOIN shops sh ON sh.id = so.shop_id
           WHERE so.order_id = o.id
         ), '[]'::json) AS "shopOrders"
  FROM orders o`;

interface OrderRow extends Omit<Order, "shopOrders"> {
  shopOrders: (Omit<ShopOrder, "createdAt" | "statusHistory"> & {
    createdAt: string;
    statusHistory: { status: ShopOrderStatus; at: string }[];
  })[];
}

const toOrder = (row: OrderRow): Order => ({
  ...row,
  shopOrders: row.shopOrders.map((so) => ({
    ...so,
    createdAt: new Date(so.createdAt),
    statusHistory: so.statusHistory.map((event) => ({ ...event, at: new Date(event.at) })),
  })),
});

/** Any order by id. Only for admin-authenticated routes; buyers use findUserOrder. */
export const findOrderById = async (id: string, db?: Queryable) => {
  const row = await queryOne<OrderRow>(`${ORDER_SELECT} WHERE o.id = $1`, [id], db);
  return row ? toOrder(row) : null;
};

export const findUserOrder = async (orderId: string, userId: string, db?: Queryable) => {
  const row = await queryOne<OrderRow>(
    `${ORDER_SELECT} WHERE o.id = $1 AND o.user_id = $2`,
    [orderId, userId],
    db,
  );
  return row ? toOrder(row) : null;
};

/** The buyer's order by its number (e.g. EB-000123); null if it is not theirs. */
export const findUserOrderByNumber = async (orderNumber: string, userId: string, db?: Queryable) => {
  const row = await queryOne<OrderRow>(
    `${ORDER_SELECT} WHERE o.order_number = $1 AND o.user_id = $2`,
    [orderNumber, userId],
    db,
  );
  return row ? toOrder(row) : null;
};

export const listUserOrders = async (
  userId: string,
  options: { limit: number; offset: number },
  db?: Queryable,
) => {
  const rows = await query<OrderRow>(
    `${ORDER_SELECT} WHERE o.user_id = $1 ORDER BY o.created_at DESC, o.id LIMIT $2 OFFSET $3`,
    [userId, options.limit, options.offset],
    db,
  );
  return rows.map(toOrder);
};

export interface UserOrderCounts {
  /** Every order the buyer has, as listed in their order history. */
  total: number;
  /** Paid (or pay-on-delivery) orders with at least one shop still to deliver. */
  inProgress: number;
  /** Orders whose every shop has delivered. */
  completed: number;
}

/** Order counts for the buyer's profile, in one query. */
export const countUserOrders = async (userId: string, db?: Queryable) => {
  const row = await queryOne<UserOrderCounts>(
    `WITH placed AS (
       SELECT o.id,
              bool_and(so.status = 'delivered') AS all_delivered,
              o.status IN ('paid', 'confirmed')
                AND bool_or(so.status NOT IN ('delivered', 'cancelled')) AS open_shop
       FROM orders o JOIN shop_orders so ON so.order_id = o.id
       WHERE o.user_id = $1
       GROUP BY o.id, o.status
     )
     SELECT count(*)::int AS total,
            (count(*) FILTER (WHERE open_shop))::int AS "inProgress",
            (count(*) FILTER (WHERE all_delivered))::int AS completed
     FROM placed`,
    [userId],
    db,
  );
  return row ?? { total: 0, inProgress: 0, completed: 0 };
};

/** The buyer's cart lines with the product data checkout needs. */
const loadPlanLines = (userId: string, db: Queryable) =>
  query<PlanLine>(
    `SELECT c.product_id AS "productId", p.shop_id AS "shopId", p.title, p.slug,
            (SELECT i.url FROM product_images i WHERE i.product_id = p.id
             ORDER BY i.position LIMIT 1) AS "imageUrl",
            c.selected_color AS "selectedColor", c.selected_size AS "selectedSize",
            c.quantity, ${effectivePriceSql("p")} AS "unitPriceMinor", p.currency, p.stock,
            (${liveProductSql("p")}) AS available,
            p.cash_on_delivery AS "cashOnDelivery"
     FROM cart_items c JOIN products p ON p.id = c.product_id
     WHERE c.user_id = $1
     ORDER BY c.created_at, c.id`,
    [userId],
    db,
  );

/** Cart lines with the product rows locked, in a fixed order to avoid deadlocks. */
const lockCartProducts = async (client: PoolClient, userId: string) => {
  // Share-lock the shops first: closing a shop takes an update lock on its
  // row, so a checkout and a closure cannot both see the shop as open.
  await client.query(
    `SELECT s.id FROM shops s
     WHERE s.id IN (SELECT p.shop_id FROM cart_items c JOIN products p ON p.id = c.product_id
                    WHERE c.user_id = $1)
     ORDER BY s.id
     FOR SHARE OF s`,
    [userId],
  );
  await client.query(
    `SELECT p.id FROM products p
     WHERE p.id IN (SELECT product_id FROM cart_items WHERE user_id = $1)
     ORDER BY p.id
     FOR UPDATE OF p`,
    [userId],
  );
  return loadPlanLines(userId, client);
};

type PlanSettings = Pick<
  PlaceOrderInput,
  "paymentMethod" | "shippingPerShopMinor" | "commissionBps" | "couponCode"
> & {
  /** Where the order goes; null before the buyer has chosen an address. */
  destination: { country: string; state: string } | null;
};

const buildPlan = async (
  lines: PlanLine[],
  settings: PlanSettings,
  db: Queryable,
): Promise<OrderPlan> => {
  let coupon = null;
  if (settings.couponCode) {
    coupon = await findCheckoutCoupon(settings.couponCode, db);
    if (!coupon) throw new CheckoutError([{ code: "invalid_coupon" }]);
  }
  // Each shop's own price for this address, or the flat fee if it has none.
  let delivery = null;
  if (settings.destination) {
    const rates = await deliveryRatesFor([...new Set(lines.map((line) => line.shopId))], db);
    const quotes = new Map([...rates].map(([shopId, shopRates]) => [shopId, quoteDelivery(shopRates, settings.destination!)] as const));
    delivery = { flatMinor: settings.shippingPerShopMinor, quotes };
  }
  return planOrder(lines, {
    paymentMethod: settings.paymentMethod,
    delivery,
    commissionBps: settings.commissionBps,
    coupon,
  });
};

/**
 * Calculates what checkout would charge right now (shipping, discount,
 * total) without reserving anything. Throws CheckoutError like placeOrder.
 */
export const previewOrder = async (
  userId: string,
  settings: PlanSettings,
  db: Queryable = getPool(),
) => buildPlan(await loadPlanLines(userId, db), settings, db);

const snapshotAddress = (address: Address): ShippingAddressSnapshot => ({
  label: address.label,
  fullName: address.fullName,
  phoneNumber: address.phoneNumber,
  line1: address.line1,
  line2: address.line2,
  city: address.city,
  state: address.state,
  country: address.country,
  postalCode: address.postalCode,
});

export interface PlaceOrderResult {
  order: Order;
  /** True when the idempotency key matched an order placed earlier. */
  replayed: boolean;
}

/**
 * Turns the buyer's cart into an order in one transaction: validates every
 * line against locked product rows, reserves stock, freezes prices and the
 * address, and empties the cart. Throws CheckoutError when the cart cannot
 * be checked out. Repeating a request with the same idempotency key returns
 * the order created the first time.
 */
export const placeOrder = (input: PlaceOrderInput): Promise<PlaceOrderResult> =>
  withTransaction(async (client) => {
    // One checkout at a time per buyer.
    await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [input.userId]);

    const existing = await queryOne<{ id: string }>(
      "SELECT id FROM orders WHERE user_id = $1 AND idempotency_key = $2",
      [input.userId, input.idempotencyKey],
      client,
    );
    if (existing) {
      return { order: (await findOrderById(existing.id, client))!, replayed: true };
    }

    const lines = await lockCartProducts(client, input.userId);
    const plan = await buildPlan(lines, { ...input, destination: input.address }, client);
    if (input.expectedTotal !== undefined && toMinorUnits(input.expectedTotal, plan.currency) !== plan.totalMinor) {
      throw new CheckoutError([{ code: "total_changed" }]);
    }

    const online = input.paymentMethod === "online";
    const order = await queryOne<{ id: string }>(
      `INSERT INTO orders (user_id, idempotency_key, status, payment_method, currency,
         subtotal_minor, shipping_minor, discount_minor, total_minor, shipping_address,
         reserved_until, discount_code_id, discount_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb,
         CASE WHEN $11::boolean THEN now() + make_interval(mins => $12::int) END, $13, $14)
       RETURNING id`,
      [
        input.userId,
        input.idempotencyKey,
        online ? "pending_payment" : "confirmed",
        input.paymentMethod,
        plan.currency,
        plan.subtotalMinor,
        plan.shippingMinor,
        plan.discountMinor,
        plan.totalMinor,
        JSON.stringify(snapshotAddress(input.address)),
        online,
        input.reservationMinutes,
        plan.discountCodeId,
        plan.discountCode,
      ],
      client,
    );
    const orderId = order!.id;

    for (const shopOrder of plan.shopOrders) {
      const inserted = await queryOne<{ id: string }>(
        `INSERT INTO shop_orders (order_id, shop_id, status, subtotal_minor, shipping_minor,
           discount_minor, total_minor, commission_bps, commission_minor, seller_payout_minor,
           discount_code_id, delivery_zone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [
          orderId,
          shopOrder.shopId,
          online ? "awaiting_payment" : "processing",
          shopOrder.subtotalMinor,
          shopOrder.shippingMinor,
          shopOrder.discountMinor,
          shopOrder.totalMinor,
          input.commissionBps,
          shopOrder.commissionMinor,
          shopOrder.sellerPayoutMinor,
          shopOrder.discountCodeId,
          shopOrder.deliveryZone,
        ],
        client,
      );

      await client.query(
        `INSERT INTO order_items (shop_order_id, product_id, title, slug, image_url,
           selected_color, selected_size, unit_price_minor, quantity, line_total_minor)
         SELECT $1, * FROM unnest($2::uuid[], $3::text[], $4::text[], $5::text[],
           $6::text[], $7::text[], $8::bigint[], $9::int[], $10::bigint[])`,
        [
          inserted!.id,
          shopOrder.lines.map((l) => l.productId),
          shopOrder.lines.map((l) => l.title),
          shopOrder.lines.map((l) => l.slug),
          shopOrder.lines.map((l) => l.imageUrl),
          shopOrder.lines.map((l) => l.selectedColor),
          shopOrder.lines.map((l) => l.selectedSize),
          shopOrder.lines.map((l) => l.unitPriceMinor),
          shopOrder.lines.map((l) => l.quantity),
          shopOrder.lines.map((l) => l.lineTotalMinor),
        ],
      );
    }

    // Reserve stock. The rows are locked and were validated above; the CHECK
    // (stock >= 0) is a final safeguard.
    await client.query(
      `UPDATE products p SET stock = p.stock - c.quantity
       FROM (SELECT product_id, sum(quantity)::int AS quantity
             FROM cart_items WHERE user_id = $1 GROUP BY product_id) c
       WHERE p.id = c.product_id`,
      [input.userId],
    );
    await client.query("DELETE FROM cart_items WHERE user_id = $1", [input.userId]);

    return { order: (await findOrderById(orderId, client))!, replayed: false };
  });

/** Returns reserved stock for a set of orders' items. */
const releaseStock = (client: PoolClient, orderIds: string[]) =>
  client.query(
    `UPDATE products p SET stock = p.stock + r.quantity
     FROM (SELECT oi.product_id, sum(oi.quantity)::int AS quantity
           FROM order_items oi JOIN shop_orders so ON so.id = oi.shop_order_id
           WHERE so.order_id = ANY($1::uuid[]) AND oi.product_id IS NOT NULL
           GROUP BY oi.product_id) r
     WHERE p.id = r.product_id`,
    [orderIds],
  );

/**
 * Expires unpaid online orders whose reservation has passed and returns
 * their stock. Rows are claimed with SKIP LOCKED so concurrent runs and a
 * simultaneous payment cannot both act on the same order.
 */
export const expireUnpaidOrders = (limit: number) =>
  withTransaction(async (client) => {
    const expired = await query<{ id: string }>(
      `UPDATE orders SET status = 'expired', cancelled_at = now(), reserved_until = NULL
       WHERE id IN (
         SELECT id FROM orders
         WHERE status = 'pending_payment' AND reserved_until < now()
         ORDER BY reserved_until
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING id`,
      [limit],
      client,
    );
    const ids = expired.map((row) => row.id);
    if (ids.length === 0) return [];

    await client.query(
      "UPDATE shop_orders SET status = 'cancelled' WHERE order_id = ANY($1::uuid[])",
      [ids],
    );
    await releaseStock(client, ids);
    return ids;
  });

export type CancelResult = "cancelled" | "not_found" | "not_cancellable";

/** A buyer may cancel an order until it has been paid for or has left the shop. */
export const cancelUserOrder = (orderId: string, userId: string) =>
  withTransaction(async (client): Promise<CancelResult> => {
    const order = await queryOne<{ status: OrderStatus }>(
      "SELECT status FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE",
      [orderId, userId],
      client,
    );
    if (!order) return "not_found";
    if (order.status !== "pending_payment" && order.status !== "confirmed") {
      return "not_cancellable";
    }
    // Lock the shop orders too: a seller marking one shipped at the same
    // moment must either finish first (and block the cancel) or wait for it.
    const shopOrders = await query<{ status: ShopOrderStatus }>(
      "SELECT status FROM shop_orders WHERE order_id = $1 FOR UPDATE",
      [orderId],
      client,
    );
    const leftTheShop = new Set<ShopOrderStatus>(["shipped", "out_for_delivery", "delivered"]);
    if (shopOrders.some((shopOrder) => leftTheShop.has(shopOrder.status))) {
      return "not_cancellable";
    }

    await client.query(
      `UPDATE orders SET status = 'cancelled', cancelled_at = now(), reserved_until = NULL
       WHERE id = $1`,
      [orderId],
    );
    await client.query("UPDATE shop_orders SET status = 'cancelled' WHERE order_id = $1", [
      orderId,
    ]);
    await releaseStock(client, [orderId]);
    return "cancelled";
  });

// ---------------------------------------------------------------- sellers

export interface SellerShopOrder extends ShopOrder {
  orderNumber: string;
  paymentMethod: PaymentMethod;
  currency: string;
  /** Only present once the order is paid or confirmed (cash on delivery). */
  shippingAddress: ShippingAddressSnapshot | null;
}

const SELLER_SHOP_ORDER_SELECT = `
  SELECT ${SHOP_ORDER_JSON} AS "shopOrder",
         o.order_number AS "orderNumber", o.payment_method AS "paymentMethod",
         o.currency,
         CASE WHEN o.status IN ('paid', 'confirmed') THEN o.shipping_address END
           AS "shippingAddress"
  FROM shop_orders so
  JOIN shops sh ON sh.id = so.shop_id
  JOIN orders o ON o.id = so.order_id`;

interface SellerShopOrderRow {
  shopOrder: OrderRow["shopOrders"][number];
  orderNumber: string;
  paymentMethod: PaymentMethod;
  currency: string;
  shippingAddress: ShippingAddressSnapshot | null;
}

const toSellerShopOrder = (row: SellerShopOrderRow): SellerShopOrder => ({
  ...row.shopOrder,
  createdAt: new Date(row.shopOrder.createdAt),
  statusHistory: row.shopOrder.statusHistory.map((event) => ({ ...event, at: new Date(event.at) })),
  orderNumber: row.orderNumber,
  paymentMethod: row.paymentMethod,
  currency: row.currency,
  shippingAddress: row.shippingAddress,
});

/** A shop's orders, newest first. Unpaid online orders are excluded. */
export const listShopOrders = async (
  shopId: string,
  options: { status?: ShopOrderStatus; limit: number; offset: number },
  db?: Queryable,
) => {
  const rows = await query<SellerShopOrderRow>(
    `${SELLER_SHOP_ORDER_SELECT}
     WHERE so.shop_id = $1 AND so.status <> 'awaiting_payment'
       AND ($2::text IS NULL OR so.status = $2)
     ORDER BY so.created_at DESC, so.id
     LIMIT $3 OFFSET $4`,
    [shopId, options.status ?? null, options.limit, options.offset],
    db,
  );
  return rows.map(toSellerShopOrder);
};

export const findShopOrder = async (shopOrderId: string, shopId: string, db?: Queryable) => {
  const row = await queryOne<SellerShopOrderRow>(
    `${SELLER_SHOP_ORDER_SELECT} WHERE so.id = $1 AND so.shop_id = $2`,
    [shopOrderId, shopId],
    db,
  );
  return row ? toSellerShopOrder(row) : null;
};

/** Fulfilment steps a seller may take, from each status. */
export const NEXT_STATUS: Partial<Record<ShopOrderStatus, ShopOrderStatus>> = {
  processing: "packed",
  packed: "shipped",
  shipped: "out_for_delivery",
  out_for_delivery: "delivered",
};

export type FulfilmentResult = "updated" | "not_found" | "invalid_transition" | "cancellation_pending";

/** A cancellation request waiting for the shop, or a dispute about one waiting for Ebuy. */
const PENDING_CANCELLATION_SQL = (so: string) => `
  SELECT 1 FROM order_cases oc WHERE oc.shop_order_id = ${so}.id
    AND ((oc.kind = 'cancellation' AND oc.status = 'requested')
         OR (oc.kind = 'dispute' AND oc.status = 'open' AND EXISTS (
               SELECT 1 FROM order_cases src WHERE src.id = oc.escalated_from AND src.kind = 'cancellation')))`;

/**
 * Moves a shop order one fulfilment step forward (processing -> packed ->
 * shipped -> out_for_delivery -> delivered). The transition is checked in the UPDATE itself, so concurrent
 * requests cannot skip or repeat a step.
 */
export const advanceShopOrder = async (
  shopOrderId: string,
  shopId: string,
  to: ShopOrderStatus,
  db?: Queryable,
): Promise<FulfilmentResult> => {
  const from = (Object.keys(NEXT_STATUS) as ShopOrderStatus[]).find(
    (status) => NEXT_STATUS[status] === to,
  );
  if (!from) return "invalid_transition";

  const updated = await queryOne<{ id: string }>(
    `UPDATE shop_orders SET status = $3
     WHERE id = $1 AND shop_id = $2 AND status = $4
       -- A buyer's cancellation request must be settled before the order moves
       -- on: answered by the shop, or decided by Ebuy if it was escalated.
       AND NOT EXISTS (${PENDING_CANCELLATION_SQL("shop_orders")})
     RETURNING id`,
    [shopOrderId, shopId, to, from],
    db,
  );
  if (updated) return "updated";

  const exists = await queryOne<{ pending: boolean }>(
    `SELECT EXISTS (${PENDING_CANCELLATION_SQL("so")}) AS pending
     FROM shop_orders so WHERE so.id = $1 AND so.shop_id = $2`,
    [shopOrderId, shopId],
    db,
  );
  if (!exists) return "not_found";
  return exists.pending ? "cancellation_pending" : "invalid_transition";
};
