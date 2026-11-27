/**
 * Recreates the integration-test database and applies all migrations.
 * POSTGRES_TEST_URL must point at a database whose name ends in "_test";
 * it is dropped and recreated on every run.
 */
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { Client } = require("pg");

const DEFAULT_URL = "postgres://ebuy:ebuy@localhost:55432/ebuy_test";

module.exports = async function setupTestDatabase() {
  const testUrl = process.env.POSTGRES_TEST_URL || DEFAULT_URL;
  const url = new URL(testUrl);
  const database = url.pathname.slice(1);
  if (!/_test$/.test(database)) {
    throw new Error(`Refusing to reset "${database}": test database names must end in _test`);
  }

  const adminUrl = new URL(testUrl);
  adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${database}"`);
  } finally {
    await admin.end();
  }

  execFileSync(process.execPath, [path.join(__dirname, "../../../scripts/migrate.mjs")], {
    env: { ...process.env, POSTGRES_URL: testUrl },
    stdio: "pipe",
  });

  process.env.POSTGRES_URL = testUrl;
};
