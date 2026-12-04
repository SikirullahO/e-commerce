/**
 * Settings for the stack the browser tests start: their own database and
 * Redis database, a fake model instead of OpenAI, and placeholder keys. Set
 * E2E_POSTGRES_URL / E2E_REDIS_URL to use other servers (CI does).
 */
export const FAKE_MODEL_PORT = 4010;

export const E2E = {
  POSTGRES_URL: process.env.E2E_POSTGRES_URL || "postgres://ebuy:ebuy@localhost:55432/ebuy_e2e",
  REDIS_DATABASE_URL: process.env.E2E_REDIS_URL || "redis://localhost:56379/14",
  ACCESS_TOKEN_SECRET: "e2e-only-access-token-secret-not-used-anywhere-else",
  CORS_ORIGINS: "http://localhost:3000",
  // The assistants talk to setup/fake-model.mjs: no OpenAI account, no cost, the same answers every run.
  OPENAI_API_KEY: "e2e-fake-model",
  OPENAI_BASE_URL: `http://localhost:${FAKE_MODEL_PORT}/v1`,
  // The product service needs these to start; no test uploads images.
  IMAGEKIT_PUBLIC_KEY: "e2e-placeholder",
  IMAGEKIT_PRIVATE_KEY: "e2e-placeholder",
  IMAGEKIT_URL_ENDPOINT: "https://ik.imagekit.io/e2e-placeholder",
};

/** The shop and product prepare.mjs adds (each test creates its own buyer, see db.mjs). */
export const SEED = {
  product: { title: "E2E Trail Sneaker", slug: "e2e-trail-sneaker" },
};
