// Load .env before any module reads process.env at import time.
import "dotenv/config";
import "./config-check";
import { healthHandler } from "@packages/libs/health";
import express from "express";
import "./jobs/product-cron.job";
import "./jobs/domain-recheck.job";
import cors from "cors";
import { errorMiddleware, notFoundHandler } from "@packages/error-handler/error-middleware";
import cookieParser from "cookie-parser";
import router from "./routes/product.routes";
import shopRouter from "./routes/shop.routes";
import reviewRouter from "./routes/review.routes";
import adminRouter from "./routes/admin.routes";

import swaggerUi from "swagger-ui-express";
const swaggerDocument = require("./swagger-output.json");

const app = express();
// Database and Redis reachability, for Docker and uptime monitoring.
app.get("/health", healthHandler("product-service"));

app.use(
  cors({
    origin: (process.env.CORS_ORIGINS || "http://localhost:3000,http://localhost:3001")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    allowedHeaders: ["Authorization", "Content-Type"],
    credentials: true,
  }),
);

// Product images are uploaded as base64 data URLs (max 5 MB each).
app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());

app.get("/", (req, res) => {
  res.send({ message: "Hello Product API" });
});

app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocument));
app.get("/docs-json", (req, res) => {
  res.json(swaggerDocument);
});

// Routes
app.use("/api", router);
app.use("/api", shopRouter);
app.use("/api", reviewRouter);
app.use("/api", adminRouter);

app.use(notFoundHandler);
app.use(errorMiddleware);

const port = process.env.PORT || 6002;

const server = app.listen(port, () => {
  console.log(`Product service is running at http://localhost:${port}/api `);
  console.log(`Swagger Docs available at http://localhost:${port}/api-docs`);
});

server.on("error", (err) => {
  console.log("Server Error:", err);
});
