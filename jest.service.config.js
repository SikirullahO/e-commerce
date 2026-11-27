/**
 * Shared Jest settings for the Node services. Each service's jest config
 * spreads this and sets its own displayName/rootDir.
 */
const path = require("path");

const repoRoot = __dirname;

module.exports = (serviceDir, displayName) => ({
  displayName,
  rootDir: serviceDir,
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.spec.ts"],
  transform: {
    "^.+\.[tj]s$": [
      "@swc/jest",
      {
        swcrc: false,
        jsc: {
          target: "es2022",
          parser: { syntax: "typescript" },
        },
        module: { type: "commonjs" },
        sourceMaps: "inline",
      },
    ],
  },
  moduleNameMapper: {
    "^@packages/(.*)$": path.join(repoRoot, "packages/$1"),
    "^generated/(.*)$": path.join(repoRoot, "generated/$1"),
  },
  // htmlparser2 (used by sanitize-html) is published as ESM only.
  transformIgnorePatterns: [
    "node_modules/(?!(htmlparser2|domhandler|domutils|dom-serializer|domelementtype|entities)/)",
  ],
  moduleFileExtensions: ["ts", "js", "json"],
  clearMocks: true,
});
