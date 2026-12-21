import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { E2E, FAKE_IMAGEKIT_PORT, FAKE_MODEL_PORT, FAKE_PAYSTACK_PORT } from "./setup/env.mjs";

/**
 * Browser tests against the real, built stack: gateway, services and the
 * three sites, with their own database (prepared by setup/prepare.mjs), a
 * fake model instead of OpenAI, a fake Paystack and a fake ImageKit. Run with `npm run e2e:web` after `npm run build`,
 * with the dev servers stopped (the stack uses the same ports).
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const env = { ...(process.env as Record<string, string>), ...E2E };

const service = (name: string, port: number, healthPath = "/health") => ({
  name,
  command: `node apps/${name}/dist/main.js`,
  cwd: repoRoot,
  url: `http://localhost:${port}${healthPath}`,
  // Each on its own port, whatever PORT the shell has set.
  env: { ...env, PORT: String(port), AGENT_PORT: String(port) },
  reuseExistingServer: false,
  timeout: 60_000,
  stdout: "ignore" as const,
  stderr: "pipe" as const,
});

const site = (name: string, port: number) => ({
  name,
  command: `node setup/start-site.mjs ${name} ${port}`,
  url: `http://localhost:${port}`,
  env,
  reuseExistingServer: false,
  timeout: 60_000,
});

export default defineConfig({
  testDir: "./tests",
  // One stack and one database: tests run one after another.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      name: "fake-model",
      command: "node setup/fake-model.mjs",
      url: `http://localhost:${FAKE_MODEL_PORT}/health`,
      reuseExistingServer: false,
    },
    {
      name: "fake-paystack",
      command: "node setup/fake-paystack.mjs",
      url: `http://localhost:${FAKE_PAYSTACK_PORT}/health`,
      reuseExistingServer: false,
    },
    {
      name: "fake-imagekit",
      command: "node setup/fake-imagekit.mjs",
      url: `http://localhost:${FAKE_IMAGEKIT_PORT}/health`,
      reuseExistingServer: false,
    },
    service("auth-service", 6001),
    service("product-service", 6002),
    service("order-service", 6003),
    service("agent-service", 6004),
    service("api-gateway", 8081, "/gateway-health"),
    site("user-ui", 3000),
    site("seller-ui", 3001),
    site("admin-ui", 3002),
  ],
});
