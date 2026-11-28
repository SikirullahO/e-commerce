/**
 * Unit tests for the storefront's plain TypeScript helpers (no DOM). Imports
 * use the app's "apps/..." base-URL paths, mapped to the repository root.
 */
const path = require("path");
const base = require("../../jest.service.config.js")(__dirname, "user-ui");

module.exports = {
  ...base,
  moduleNameMapper: {
    ...base.moduleNameMapper,
    "^apps/(.*)$": path.join(__dirname, "../../apps/$1"),
  },
};
