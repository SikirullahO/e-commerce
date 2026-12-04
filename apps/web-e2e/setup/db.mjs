/**
 * Direct access to the browser tests' database, for what a test sets up and
 * checks behind the page: a fresh buyer for each test (so tests and their
 * retries never share state) and the real contents of a cart.
 */
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import pg from "pg";
import { E2E } from "./env.mjs";

const pool = new pg.Pool({ connectionString: E2E.POSTGRES_URL, max: 2 });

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

export const closeDb = () => pool.end();
