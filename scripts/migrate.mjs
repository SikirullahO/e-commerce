#!/usr/bin/env node
/**
 * Applies SQL migrations from db/migrations in filename order.
 *
 *   node scripts/migrate.mjs            apply pending migrations
 *   node scripts/migrate.mjs --status   list applied and pending migrations
 *
 * Each migration runs in its own transaction and is recorded in
 * schema_migrations with a checksum, so an edited migration that was already
 * applied is reported instead of silently diverging. An advisory lock stops
 * two processes from migrating at the same time.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";
import pg from "pg";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(repoRoot, "db", "migrations");
const MIGRATION_LOCK_ID = 727_001;
const statusOnly = process.argv.includes("--status");

const connectionString = process.env.POSTGRES_URL;
if (!connectionString) {
  console.error("POSTGRES_URL is not configured");
  process.exit(1);
}

// Normalise line endings so a checkout with CRLF endings (Git on Windows)
// produces the same checksum as LF.
const checksum = (sql) =>
  createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");

const loadMigrations = async () => {
  const files = (await readdir(migrationsDir))
    .filter((file) => /^\d{4}_[a-z0-9_]+\.sql$/.test(file))
    .sort();
  return Promise.all(
    files.map(async (file) => {
      const sql = await readFile(path.join(migrationsDir, file), "utf8");
      return { name: file, sql, checksum: checksum(sql) };
    }),
  );
};

const client = new pg.Client({ connectionString });
try {
  await client.connect();
} catch (error) {
  console.error(`Could not connect to PostgreSQL: ${error.message}`);
  process.exit(1);
}

try {
  await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name        text PRIMARY KEY,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )
  `);

  const { rows } = await client.query(
    "SELECT name, checksum FROM schema_migrations ORDER BY name",
  );
  const applied = new Map(rows.map((row) => [row.name, row.checksum]));
  const migrations = await loadMigrations();

  const changed = migrations.filter(
    (m) => applied.has(m.name) && applied.get(m.name) !== m.checksum,
  );
  if (changed.length > 0) {
    throw new Error(
      `Applied migrations were modified: ${changed.map((m) => m.name).join(", ")}. ` +
        "Add a new migration instead of editing an applied one.",
    );
  }

  const pending = migrations.filter((m) => !applied.has(m.name));

  if (statusOnly) {
    for (const m of migrations) {
      console.log(`${applied.has(m.name) ? "applied" : "pending"}  ${m.name}`);
    }
  } else if (pending.length === 0) {
    console.log("Database is up to date.");
  } else {
    for (const migration of pending) {
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)",
          [migration.name, migration.checksum],
        );
        await client.query("COMMIT");
        console.log(`Applied ${migration.name}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${migration.name} failed: ${error.message}`, {
          cause: error,
        });
      }
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  // The lock is also released when the session ends; report but continue.
  await client
    .query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID])
    .catch((error) => console.error("Could not release migration lock:", error.message));
  await client.end();
}
