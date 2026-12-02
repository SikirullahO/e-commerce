import { NextFunction, Request, Response } from "express";
import { AuthError, NotFoundError, ValidationError } from "@packages/error-handler";
import { recordAuditEvent } from "@packages/db/repositories/admins";
import { agentMetrics, agentSecurityAlerts, findAgentRunTrace, listAgentRuns } from "@packages/db/repositories/ai-monitoring";
import { withTransaction } from "@packages/db";
import { isUuid } from "@packages/utils/ids";
import { agentConfig } from "../config";

/**
 * AI monitoring for admins who can view the audit log: usage, cost, latency,
 * security alerts, runs, and one run's full trace. Opening a trace shows what
 * a person wrote, so it is recorded in the admin audit log.
 */

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

const days = (req: Request, fallback: number) => {
  const value = req.query.days === undefined ? fallback : Number(req.query.days);
  if (!Number.isInteger(value) || value < 1 || value > 90) throw new ValidationError("days must be 1 to 90.");
  return value;
};

const oneOf = (value: unknown, allowed: readonly string[], name: string) => {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !allowed.includes(value)) throw new ValidationError(`Unknown ${name}.`);
  return value;
};

/** GET /admin/ai-monitoring?days: figures and current alerts. */
export const getMonitoring = wrap(async (req, res) => {
  const [metrics, alerts] = await Promise.all([agentMetrics(days(req, 7)), agentSecurityAlerts(agentConfig.limits.dailyBudgetMicroUsd)]);
  res.status(200).json({
    success: true,
    metrics,
    alerts,
    limits: {
      dailyBudgetUsd: agentConfig.limits.dailyBudgetMicroUsd / 1e6,
      dailyBudgetPerPersonUsd: agentConfig.limits.dailyBudgetPerActorMicroUsd / 1e6,
      runBudgetUsd: agentConfig.limits.runBudgetMicroUsd / 1e6,
    },
    model: agentConfig.model,
  });
});

/** GET /admin/ai-runs?agent&status&actorType&refused&days&limit&offset: runs without their content. */
export const getRuns = wrap(async (req, res) => {
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ValidationError("limit must be 1 to 50.");
  if (!Number.isInteger(offset) || offset < 0 || offset > 10_000) throw new ValidationError("offset must be 0 to 10000.");
  const rows = await listAgentRuns({
    agent: oneOf(req.query.agent, ["customer", "seller", "admin"], "assistant"),
    status: oneOf(req.query.status, ["running", "completed", "failed", "step_limit", "time_limit", "budget_exceeded"], "status"),
    actorType: oneOf(req.query.actorType, ["user", "seller", "admin"], "person type"),
    refusedOnly: req.query.refused === "true",
    days: days(req, 7),
    limit: limit + 1,
    offset,
  });
  res.status(200).json({ success: true, runs: rows.slice(0, limit), hasMore: rows.length > limit });
});

/** GET /admin/ai-runs/:id: one run's trace (recorded: it shows what a person wrote). */
export const getRunTrace = wrap(async (req, res) => {
  if (!req.admin) throw new AuthError();
  if (!isUuid(req.params.id)) throw new NotFoundError("Run not found.");
  const trace = await findAgentRunTrace(req.params.id);
  if (!trace) throw new NotFoundError("Run not found.");
  const admin = req.admin;
  await withTransaction((client) =>
    recordAuditEvent(client, { id: admin.id, email: admin.email }, {
      action: "agent.trace_viewed",
      targetType: "ai_agent_task",
      targetId: req.params.id,
      details: { agent: trace.run.agent, actorType: trace.run.actorType },
    }),
  );
  res.status(200).json({ success: true, ...trace });
});
