/**
 * Unit tests for shared packages. The database layer has its own
 * integration-test config (packages/db/jest.config.cjs).
 */
const base = require("../jest.service.config.js")(__dirname, "packages");

module.exports = {
  ...base,
  testMatch: ["<rootDir>/**/*.spec.ts"],
  testPathIgnorePatterns: ["/node_modules/", "<rootDir>/db/"],
};
