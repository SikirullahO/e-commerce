// Load .env before any module reads process.env at import time.
import "dotenv/config";
import express, { Response } from "express";
import cors from "cors";
import proxy from "express-http-proxy";
import morgan from "morgan";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import cookieParser from "cookie-parser";

const app = express();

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

app.use(
  cors({
    origin: corsOrigins,
    allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key"],
    credentials: true,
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
const limiter = rateLimit({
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

app.use(limiter);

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
app.use("/", proxyTo("auth-service", authServiceUrl));

const port = process.env.PORT || 8081;
const server = app.listen(port, () => {
  console.log(`Listening at http://localhost:${port}/api`);
});
server.on("error", console.error);
