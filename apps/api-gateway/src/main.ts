// Load .env before any module reads process.env at import time.
import "dotenv/config";
import "./config-check";
import { healthHandler } from "@packages/libs/health";
import express, { Response } from "express";
import cors from "cors";
import proxy from "express-http-proxy";
import morgan from "morgan";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import cookieParser from "cookie-parser";
import { BlockList, isIP } from "node:net";
import { RedisRateLimitStore } from "./rate-limit-store";

const app = express();
// Database and Redis reachability, for Docker and uptime monitoring.
app.get("/health", healthHandler("api-gateway"));

const corsOrigins = (
  process.env.CORS_ORIGINS || "http://localhost:3000,http://localhost:3001,http://localhost:3002"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const authServiceUrl = process.env.AUTH_SERVICE_URL || "http://localhost:6001";
const productServiceUrl =
  process.env.PRODUCT_SERVICE_URL || "http://localhost:6002";
const orderServiceUrl = process.env.ORDER_SERVICE_URL || "http://localhost:6003";
const agentServiceUrl = process.env.AGENT_SERVICE_URL || "http://localhost:6004";

// Shops' verified domains, remembered for a minute: origin -> allowed.
const shopOrigins = new Map<string, { allowed: boolean; until: number }>();

/** Whether an origin is a shop's verified domain (asked of the product service). */
const isShopOrigin = async (origin: string) => {
  const hit = shopOrigins.get(origin);
  if (hit && hit.until > Date.now()) return hit.allowed;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && process.env.NODE_ENV === "production") return false;
  try {
    const response = await fetch(`${productServiceUrl}/api/domains/resolve?host=${encodeURIComponent(url.hostname)}`, {
      signal: AbortSignal.timeout(3_000),
    });
    if (response.status !== 200 && response.status !== 404) return false; // Not an answer; not remembered.
    if (shopOrigins.size > 5_000) shopOrigins.clear();
    shopOrigins.set(origin, { allowed: response.status === 200, until: Date.now() + 60_000 });
    return response.status === 200;
  } catch {
    return false;
  }
};

const allowedHeaders = ["Authorization", "Content-Type", "Idempotency-Key"];

/**
 * Ebuy's own sites call the API with the session cookies. A shop's verified
 * domain may read the API too, but never with credentials: that page belongs
 * to the seller's domain, and the session cookies (SameSite=None) must not
 * act for a buyer on a site Ebuy does not control.
 */
app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;
    if (!origin || corsOrigins.includes(origin)) {
      callback(null, { origin: corsOrigins, allowedHeaders, credentials: true });
      return;
    }
    isShopOrigin(origin).then(
      (allowed) => callback(null, { origin: allowed ? origin : false, allowedHeaders, credentials: false }),
      () => callback(null, { origin: false }),
    );
  }),
);

app.use(morgan("dev"));
// Product images are uploaded as base64 data URLs (max 5 MB each).
// Payment webhooks are signed over their exact bytes, so their bodies are
// passed through untouched instead of being parsed and re-serialised.
const isWebhook = (req: express.Request) => req.path.startsWith("/order/api/webhooks/");
const jsonParser = express.json({ limit: "10mb" });
const formParser = express.urlencoded({ limit: "10mb", extended: true });
app.use((req, res, next) => (isWebhook(req) ? next() : jsonParser(req, res, next)));
app.use((req, res, next) => (isWebhook(req) ? next() : formParser(req, res, next)));
app.use(cookieParser());
app.set("trust proxy", 1);

// Rate limit per client IP. Client-supplied values (query strings, headers)
// are never used as the key, so the limit cannot be bypassed by varying them.
// Counts live in Redis, shared by every copy of the gateway. If Redis is
// down, requests pass rather than the whole site failing (and it is logged).
// The storefront's own server calls the gateway on the private network
// (no X-Forwarded-For: it did not come through Caddy). Those calls carry
// many visitors' page loads, so they are not limited as one client; every
// outside request arrives through Caddy and is always counted.
const privateNetwork = new BlockList();
for (const [address, prefix] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["127.0.0.0", 8]] as const) {
  privateNetwork.addSubnet(address, prefix, "ipv4");
}
privateNetwork.addAddress("::1", "ipv6");
privateNetwork.addSubnet("fc00::", 7, "ipv6");
const isInternalCaller = (req: express.Request) => {
  if (req.headers["x-forwarded-for"] || !req.ip) return false;
  const ip = req.ip.startsWith("::ffff:") ? req.ip.slice(7) : req.ip;
  return privateNetwork.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
};
const onStoreError = { passOnStoreError: true, skip: isInternalCaller } as const;
const limiter = rateLimit({
  ...onStoreError,
  store: new RedisRateLimitStore("rl:general:"),
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_MAX) || 300,
  message: {
    status: "error",
    message: "Too many requests, please try again later!",
  },
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? "unknown"),
});

// Open chats and unread badges poll every few seconds. Those reads get their
// own, larger allowance so a buyer reading a conversation is not locked out of
// the rest of the site; sending messages stays under the general limit (and
// the chat service's own per-minute limit).
const isPollingRead = (req: express.Request) =>
  req.method === "GET" &&
  (/^\/api\/(seller\/)?chat\//.test(req.path) || /^\/api\/(seller\/)?notifications\/unread-count$/.test(req.path));
const pollLimiter = rateLimit({
  ...onStoreError,
  store: new RedisRateLimitStore("rl:poll:"),
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_POLL_MAX) || 2000,
  message: {
    status: "error",
    message: "Too many requests, please try again later!",
  },
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? "unknown"),
});

app.use((req, res, next) => (isPollingRead(req) ? pollLimiter(req, res, next) : limiter(req, res, next)));

app.get("/gateway-health", (_req, res) => {
  res.send({ message: "Welcome to api-gateway!" });
});

// Respond with JSON (not an HTML stack trace) when an upstream service is
// unreachable, and log the cause for operators.
const proxyTo = (serviceName: string, target: string) =>
  proxy(target, {
    // The gateway has already read the body, so the client's
    // "Expect: 100-continue" handshake is finished here. Passing the header on
    // makes the service wait for a body that is sent differently, and the
    // request fails (Windows PowerShell and some HTTP libraries send it).
    proxyReqOptDecorator: (options) => {
      if (options.headers) {
        delete (options.headers as Record<string, unknown>).expect;
        delete (options.headers as Record<string, unknown>).Expect;
      }
      return options;
    },
    proxyErrorHandler: (error: NodeJS.ErrnoException, res: Response) => {
      // The visitor left (closed the page or navigated away) mid-request:
      // nothing failed here, and nobody is waiting for an answer.
      if (res.req.destroyed) return;
      console.error(
        `Proxy to ${serviceName} failed:`,
        error.code ?? error.message,
      );
      if (res.headersSent) return;
      res.status(502).json({
        status: "error",
        message: "Service temporarily unavailable, please try again shortly.",
      });
    },
  });

app.use("/product", proxyTo("product-service", productServiceUrl));
app.use("/order", proxyTo("order-service", orderServiceUrl));
app.use("/agent", proxyTo("agent-service", agentServiceUrl));
app.use("/", proxyTo("auth-service", authServiceUrl));

const port = process.env.PORT || 8081;
const server = app.listen(port, () => {
  console.log(`Listening at http://localhost:${port}/api`);
});
server.on("error", console.error);
