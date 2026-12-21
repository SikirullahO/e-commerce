/**
 * Integration tests for the PostgreSQL data layer, and for the limits kept in
 * Redis (packages/libs/redis/*.integration.spec.ts). Requires the Compose
 * database and Redis (docker compose up -d postgres redis); see
 * test/global-setup.cjs and test/setup-env.cjs.
 */
const base = require("../../jest.service.config.js")(__dirname, "db");

module.exports = {
  ...base,
  roots: ["<rootDir>", "<rootDir>/../libs/redis"],
  testMatch: ["<rootDir>/**/*.spec.ts", "<rootDir>/../libs/redis/**/*.integration.spec.ts"],
  globalSetup: "<rootDir>/test/global-setup.cjs",
  setupFiles: ["<rootDir>/test/setup-env.cjs"],
  // Test files share one database, so run them one at a time.
  maxWorkers: 1,
  // These tests run real queries; allow for a machine busy with dev servers.
  testTimeout: 30_000,
};
