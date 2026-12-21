/**
 * Settings for the stack the browser tests start: their own database and
 * Redis database, a fake model instead of OpenAI, and placeholder keys. Set
 * E2E_POSTGRES_URL / E2E_REDIS_URL to use other servers (CI does).
 */
export const FAKE_MODEL_PORT = 4010;
export const FAKE_PAYSTACK_PORT = 4011;
export const FAKE_IMAGEKIT_PORT = 4012;

export const E2E = {
  POSTGRES_URL: process.env.E2E_POSTGRES_URL || "postgres://ebuy:ebuy@localhost:55432/ebuy_e2e",
  REDIS_DATABASE_URL: process.env.E2E_REDIS_URL || "redis://localhost:56379/14",
  ACCESS_TOKEN_SECRET: "e2e-only-access-token-secret-not-used-anywhere-else",
  CORS_ORIGINS: "http://localhost:3000,http://localhost:3001,http://localhost:3002",
  USER_UI_URL: "http://localhost:3000",
  // Payments go to setup/fake-paystack.mjs, which signs its webhooks with this test key.
  PAYSTACK_SECRET_KEY: "sk_test_e2e_fake_paystack_key",
  PAYSTACK_BASE_URL: `http://localhost:${FAKE_PAYSTACK_PORT}`,
  // Ebuy's business setting: ₦1,500 delivery per shop without its own rates.
  SHIPPING_FLAT_FEE_PER_SHOP: "1500",
  // Ebuy's business setting: 5% commission.
  PLATFORM_COMMISSION_BPS: "500",
  // The assistants talk to setup/fake-model.mjs: no OpenAI account, no cost, the same answers every run.
  OPENAI_API_KEY: "e2e-fake-model",
  OPENAI_BASE_URL: `http://localhost:${FAKE_MODEL_PORT}/v1`,
  // Product and shop images go to setup/fake-imagekit.mjs.
  IMAGEKIT_PRIVATE_KEY: "private_e2e_fake_imagekit_key",
  IMAGEKIT_API_BASE_URL: `http://localhost:${FAKE_IMAGEKIT_PORT}`,
};

/** The shop and product prepare.mjs adds (each test creates its own buyer, see db.mjs). */
export const SEED = {
  product: { title: "E2E Trail Sneaker", slug: "e2e-trail-sneaker", priceNaira: 25_000 },
  seller: { email: "e2e-seller@example.test", password: "e2e-seller-password" },
  admin: { email: "e2e-admin@example.test", password: "e2e-admin-password" },
};
