/**
 * Unit tests for shared packages. The database layer has its own
 * integration-test config (packages/db/jest.config.cjs), which also runs the
 * Redis integration tests.
 */
const base = require("../jest.service.config.js")(__dirname, "packages");

module.exports = {
  ...base,
  testMatch: ["<rootDir>/**/*.spec.ts"],
  // These need running Postgres or Redis: run by packages/db/jest.config.cjs.
  testPathIgnorePatterns: ["/node_modules/", "<rootDir>/db/", "\\.integration\\.spec\\.ts$"],
};
