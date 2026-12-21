import type { Request, Response } from "express";
import { getPool } from "@packages/db";
import redis from "@packages/libs/redis";

/**
 * GET /health for every service: 200 when the database and Redis answer,
 * 503 otherwise. Docker restarts an unhealthy container, and an uptime
 * monitor can watch the same address. Nothing private is returned.
 */

const within = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);

const check = async (probe: () => Promise<unknown>) => {
  try {
    await within(probe(), 2_000);
    return "ok" as const;
  } catch {
    return "down" as const;
  }
};

export const healthHandler = (service: string) => async (_req: Request, res: Response) => {
  const [database, cache] = await Promise.all([check(() => getPool().query("SELECT 1")), check(() => redis.ping())]);
  const healthy = database === "ok" && cache === "ok";
  res.setHeader("Cache-Control", "no-store");
  res.status(healthy ? 200 : 503).json({ service, status: healthy ? "ok" : "degraded", database, redis: cache });
};
