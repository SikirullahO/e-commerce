/**
 * Integration tests for the PostgreSQL data layer. Requires the Compose
 * database (docker compose up -d postgres); see test/global-setup.cjs.
 */
const base = require("../../jest.service.config.js")(__dirname, "db");

module.exports = {
  ...base,
  testMatch: ["<rootDir>/**/*.spec.ts"],
  globalSetup: "<rootDir>/test/global-setup.cjs",
  setupFiles: ["<rootDir>/test/setup-env.cjs"],
  // Test files share one database, so run them one at a time.
  maxWorkers: 1,
  // These tests run real queries; allow for a machine busy with dev servers.
  testTimeout: 30_000,
};
