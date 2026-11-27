// Load .env before any module reads process.env at import time.
import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { errorMiddleware } from "@packages/error-handler/error-middleware";
import cartRouter from "./routes/cart.routes";

const app = express();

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

app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

app.get("/", (_req, res) => {
  res.send({ message: "Hello Order API" });
});

app.use("/api", cartRouter);

app.use(errorMiddleware);

const port = process.env.PORT || 6003;

const server = app.listen(port, () => {
  console.log(`Order service is running at http://localhost:${port}/api`);
});

server.on("error", (err) => {
  console.error("Server Error:", err);
});
