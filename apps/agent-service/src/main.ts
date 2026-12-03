// Load .env before any module reads process.env at import time.
import "dotenv/config";
import "./config-check";
import { healthHandler } from "@packages/libs/health";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { errorMiddleware, notFoundHandler } from "@packages/error-handler/error-middleware";
import { agentConfig } from "./config";
import "./jobs/session-retention.job";
import "./jobs/approval-expiry.job";
import "./jobs/ai-alerts.job";
import "./jobs/workflows.job";
import agentRouter from "./routes/agent.routes";

const app = express();
// Database and Redis reachability, for Docker and uptime monitoring.
app.get("/health", healthHandler("agent-service"));

app.use(
  cors({
    origin: (process.env.CORS_ORIGINS || "http://localhost:3000,http://localhost:3001,http://localhost:3002")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    allowedHeaders: ["Authorization", "Content-Type"],
    credentials: true,
  }),
);
app.use(express.json({ limit: "20kb" }));
app.use(cookieParser());

app.get("/", (_req, res) => {
  res.send({ message: "Hello Agent API" });
});
app.use("/api", agentRouter);

app.use(notFoundHandler);
app.use(errorMiddleware);

const port = process.env.AGENT_PORT || 6004;
const server = app.listen(port, () => {
  console.log(
    `Agent service on http://localhost:${port}/api (${agentConfig.enabled ? `model ${agentConfig.model}` : "agents off: OPENAI_API_KEY not set"})`,
  );
});
server.on("error", console.error);
