import { authServiceUrl } from "./service-url";

const TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 500;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until the auth service answers HTTP requests. */
module.exports = async function waitForAuthService() {
  const deadline = Date.now() + TIMEOUT_MS;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${authServiceUrl}/`);
      if (response.ok) return;
      lastError = new Error(`Unexpected status ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(RETRY_DELAY_MS);
  }

  throw new Error(
    `Auth service at ${authServiceUrl} did not become ready within ${TIMEOUT_MS / 1000}s: ${String(lastError)}`,
  );
};
