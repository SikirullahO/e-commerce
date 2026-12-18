/**
 * Direct access to the browser tests' database, for what a test sets up and
 * checks behind the page: a fresh buyer for each test (so tests and their
 * retries never share state), the real contents of a cart, and orders.
 */
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import pg from "pg";
import { E2E } from "./env.mjs";

// One pool per test file: each file closes it when done (the files share a worker).
let current = null;
const pool = {
  query: (...args) => {
    current ??= new pg.Pool({ connectionString: E2E.POSTGRES_URL, max: 2 });
    return current.query(...args);
  },
};

export const BUYER_PASSWORD = "e2e-password-123";
const passwordHash = bcrypt.hash(BUYER_PASSWORD, 10);

/** A new buyer account with nothing in their cart or conversations. */
export const createBuyer = async () => {
  const email = `e2e-buyer-${randomUUID().slice(0, 8)}@example.test`;
  const { rows } = await pool.query("INSERT INTO users (name, email, password_hash) VALUES ('E2E Buyer', $1, $2) RETURNING id", [
    email,
    await passwordHash,
  ]);
  return { id: rows[0].id, email, password: BUYER_PASSWORD };
};

/** How many of a product are in the buyer's cart, as stored (not as a page shows it). */
export const cartQuantity = async (userId, productSlug) => {
  const { rows } = await pool.query(
    `SELECT COALESCE(sum(c.quantity), 0)::int AS quantity
     FROM cart_items c JOIN products p ON p.id = c.product_id
     WHERE c.user_id = $1 AND p.slug = $2`,
    [userId, productSlug],
  );
  return rows[0].quantity;
};

/** A product's id, from its slug. */
export const productIdOf = async (slug) => {
  const { rows } = await pool.query("SELECT id FROM products WHERE slug = $1", [slug]);
  return rows[0].id;
};

/**
 * The buyer's latest order as stored: its status, money, how it was paid and
 * where its shop's part stands (each test has one shop, so one part).
 */
export const latestOrder = async (userId) => {
  const { rows } = await pool.query(
    `SELECT o.id, o.order_number AS "orderNumber", o.status, o.payment_method AS "paymentMethod",
            o.subtotal_minor::int AS "subtotalMinor", o.shipping_minor::int AS "shippingMinor",
            o.total_minor::int AS "totalMinor",
            (SELECT p.status FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS "paymentStatus",
            (SELECT so.status FROM shop_orders so WHERE so.order_id = o.id LIMIT 1) AS "shopOrderStatus"
     FROM orders o WHERE o.user_id = $1 ORDER BY o.created_at DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ?? null;
};

export const closeDb = async () => {
  const ending = current;
  current = null;
  await ending?.end();
};
