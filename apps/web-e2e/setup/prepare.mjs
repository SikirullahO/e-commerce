/**
 * Prepares the browser tests' own database and Redis before the services
 * start: recreates the database (its name must end in "_e2e"), applies every
 * migration, clears the Redis database (never number 0), and adds the
 * seller, shop, product and admin the tests use.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import Redis from "ioredis";
import pg from "pg";
import { E2E, SEED } from "./env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

const dbUrl = new URL(E2E.POSTGRES_URL);
const database = dbUrl.pathname.slice(1);
if (!/_e2e$/.test(database)) throw new Error(`Refusing to reset "${database}": the browser tests' database name must end in _e2e`);

const adminUrl = new URL(E2E.POSTGRES_URL);
adminUrl.pathname = "/postgres";
const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
try {
  await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${database}"`);
} finally {
  await admin.end();
}
execFileSync(process.execPath, [path.join(repoRoot, "scripts/migrate.mjs")], {
  env: { ...process.env, POSTGRES_URL: E2E.POSTGRES_URL },
  stdio: "pipe",
});

const redisDb = Number(new URL(E2E.REDIS_DATABASE_URL).pathname.slice(1) || 0);
if (redisDb === 0) throw new Error("Refusing to clear Redis database 0: give the browser tests their own number");
const redis = new Redis(E2E.REDIS_DATABASE_URL);
await redis.flushdb();
redis.disconnect();

const db = new pg.Client({ connectionString: E2E.POSTGRES_URL });
await db.connect();
try {
  const seller = await db.query(
    `INSERT INTO sellers (name, email, phone_number, country, password_hash, verification_status, verified_at)
     VALUES ('E2E Seller', $1, '+2348000000000', 'Nigeria', $2, 'verified', now()) RETURNING id`,
    [SEED.seller.email, await bcrypt.hash(SEED.seller.password, 10)],
  );
  // The first admin, with the built-in role that has every permission.
  const admin = await db.query(
    `INSERT INTO admins (name, email, password_hash, role_id)
     SELECT 'E2E Admin', $1, $2, id FROM admin_roles WHERE name = 'Super admin' RETURNING id`,
    [SEED.admin.email, await bcrypt.hash(SEED.admin.password, 10)],
  );
  if (admin.rowCount !== 1) throw new Error('No "Super admin" role, so the browser tests have no admin');
  const shop = await db.query(
    "INSERT INTO shops (seller_id, name, category, address) VALUES ($1, 'E2E Trail Shop', 'Fashion', '1 Test Road, Ikeja') RETURNING id",
    [seller.rows[0].id],
  );
  await db.query(
    `INSERT INTO products (shop_id, title, slug, category, sub_category, short_description,
       regular_price_minor, sale_price_minor, stock, tags, status)
     VALUES ($1, $2, $3, 'Fashion', 'Shoes', 'Light trail sneaker for the browser tests', $4, $4, 100, ARRAY['sneaker'], 'Active')`,
    [shop.rows[0].id, SEED.product.title, SEED.product.slug, SEED.product.priceNaira * 100],
  );
} finally {
  await db.end();
}
console.log(`Browser test data ready in ${database}.`);
