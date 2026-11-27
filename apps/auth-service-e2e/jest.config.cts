/**
 * End-to-end smoke tests against a running auth service.
 * Start it first (npm run dev -w apps/auth-service), then run
 * npm run e2e -w apps/auth-service-e2e. Redis and the database must be
 * reachable for the password reset checks.
 */
module.exports = {
  displayName: "auth-service-e2e",
  rootDir: __dirname,
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.spec.ts"],
  globalSetup: "<rootDir>/src/support/global-setup.ts",
  setupFiles: ["<rootDir>/src/support/test-setup.ts"],
  // Some routes touch Redis, which can take several seconds to report an outage.
  testTimeout: 20_000,
  transform: {
    "^.+\.[tj]s$": [
      "@swc/jest",
      {
        swcrc: false,
        jsc: { target: "es2022", parser: { syntax: "typescript" } },
        module: { type: "commonjs" },
      },
    ],
  },
  moduleFileExtensions: ["ts", "js", "json"],
};
