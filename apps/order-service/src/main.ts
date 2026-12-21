// Load .env before any module reads process.env at import time.
import "dotenv/config";
import "./config-check";
import { healthHandler } from "@packages/libs/health";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { errorMiddleware, notFoundHandler } from "@packages/error-handler/error-middleware";
import { orderConfig } from "./config";
import "./jobs/reservation-expiry.job";
import "./jobs/notification-retention.job";
import cartRouter from "./routes/cart.routes";
import orderRouter from "./routes/order.routes";
import paymentRouter, { webhookRouter } from "./routes/payment.routes";
import sellerOrderRouter from "./routes/seller-order.routes";
import adminRouter from "./routes/admin.routes";
import caseRouter from "./routes/case.routes";

const app = express();
// Database and Redis reachability, for Docker and uptime monitoring.
app.get("/health", healthHandler("order-service"));

app.use(
  cors({
    origin: (process.env.CORS_ORIGINS || "http://localhost:3000,http://localhost:3001")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key"],
    credentials: true,
  }),
);

// Webhooks need the raw request body, so they are mounted before JSON parsing.
app.use("/api", webhookRouter);
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

app.get("/", (_req, res) => {
  res.send({ message: "Hello Order API" });
});

app.use("/api", cartRouter);
app.use("/api", orderRouter);
app.use("/api", paymentRouter);
app.use("/api", sellerOrderRouter);
app.use("/api", adminRouter);
app.use("/api", caseRouter);

app.use(notFoundHandler);
app.use(errorMiddleware);

const port = process.env.PORT || 6003;

const server = app.listen(port, () => {
  console.log(`Order service is running at http://localhost:${port}/api`);
  console.log(
    `Commission ${orderConfig.commissionBps / 100}%, shipping per shop ${orderConfig.shippingPerShopMinor} minor units, reservations ${orderConfig.reservationMinutes} min`,
  );
});

server.on("error", (err) => {
  console.error("Server Error:", err);
});
