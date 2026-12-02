import { NextFunction, Request, Response } from "express";
import { AuthError, ForbiddenError, ServiceUnavailableError, ValidationError } from "@packages/error-handler";
import { AgentActor } from "@packages/agents";
import { mayRunWorkflow } from "@packages/agents/workflows/engine";
import {
  enqueueWorkflow,
  listMyWorkflowRuns,
  sellerWeeklyReport,
  setSellerWeeklyReport,
  WorkflowKind,
  WorkflowRun,
} from "@packages/db/repositories/workflows";
import { agentConfig, model, workflows } from "../config";

/**
 * Workflows for the people they run for: sellers' business reports and
 * admins' briefings and moderation sweeps. The person always comes from the
 * session; only their own runs are listed; nothing here changes a listing,
 * seller or setting (the moderation sweep only prepares requests).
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

const view = (run: WorkflowRun) => ({
  id: run.id,
  kind: run.kind,
  trigger: run.trigger,
  status: run.status,
  steps: run.steps,
  result: run.result,
  error: run.error,
  costMicroUsd: run.costMicroUsd,
  createdAt: run.createdAt,
  finishedAt: run.finishedAt,
});

const start = async (kind: WorkflowKind, actor: AgentActor, ref: { type: "seller" | "admin"; id: string }) => {
  if (!model) throw new ServiceUnavailableError("The assistants are not available right now.");
  if (!mayRunWorkflow(workflows[kind], actor)) throw new ForbiddenError("Your account cannot run this right now.");
  // A run already waiting or going is returned instead of starting another.
  return enqueueWorkflow({ kind, actor: ref, trigger: "manual", budgetMicroUsd: workflows[kind].budgetMicroUsd });
};

// ----------------------------------------------------------------- sellers

const sellerActor = (req: Request): AgentActor => {
  if (!req.seller) throw new AuthError();
  const shop = req.seller.shop;
  return {
    role: "seller",
    sellerId: req.seller.id,
    shopId: shop?.id ?? null,
    readOnly: Boolean(req.seller.suspendedAt || shop?.closedAt),
  };
};

/** GET /seller/ai-reports: the seller's reports and whether weekly reports are on. */
export const getSellerReports = wrap(async (req, res) => {
  const actor = sellerActor(req);
  const me = { type: "seller" as const, id: req.seller!.id };
  const [weekly, runs] = await Promise.all([sellerWeeklyReport(me.id), listMyWorkflowRuns(me, ["seller_weekly_report"], 10)]);
  res.status(200).json({
    success: true,
    enabled: agentConfig.enabled,
    canRun: mayRunWorkflow(workflows.seller_weekly_report, actor),
    weeklyReport: weekly,
    runs: runs.map(view),
  });
});

/** POST /seller/ai-reports: write a report now. */
export const postSellerReport = wrap(async (req, res) => {
  const actor = sellerActor(req);
  const { run, created } = await start("seller_weekly_report", actor, { type: "seller", id: req.seller!.id });
  res.status(created ? 202 : 200).json({ success: true, run: view(run), created });
});

/** PUT /seller/ai-reports/settings { weeklyReport }: a report every Monday morning, or not. */
export const putSellerReportSettings = wrap(async (req, res) => {
  if (!req.seller) throw new AuthError();
  const weekly = req.body?.weeklyReport;
  if (typeof weekly !== "boolean") throw new ValidationError("weeklyReport must be true or false.");
  await setSellerWeeklyReport(req.seller.id, weekly);
  res.status(200).json({ success: true, weeklyReport: weekly });
});

// ------------------------------------------------------------------ admins

const ADMIN_KINDS: WorkflowKind[] = ["admin_daily_briefing", "admin_moderation_sweep"];

const adminActor = (req: Request): AgentActor => {
  if (!req.admin) throw new AuthError();
  return { role: "admin", adminId: req.admin.id, permissions: req.admin.permissions };
};

/** GET /admin/ai-workflows: the admin's own runs, and which workflows they may start. */
export const getAdminWorkflows = wrap(async (req, res) => {
  const actor = adminActor(req);
  const runs = await listMyWorkflowRuns({ type: "admin", id: req.admin!.id }, ADMIN_KINDS, 20);
  res.status(200).json({
    success: true,
    enabled: agentConfig.enabled,
    available: ADMIN_KINDS.filter((kind) => mayRunWorkflow(workflows[kind], actor)),
    runs: runs.map(view),
  });
});

/** POST /admin/ai-workflows { kind }: start a briefing or a moderation sweep. */
export const postAdminWorkflow = wrap(async (req, res) => {
  const actor = adminActor(req);
  const kind = req.body?.kind;
  if (!ADMIN_KINDS.includes(kind)) throw new ValidationError("Unknown workflow.");
  const { run, created } = await start(kind, actor, { type: "admin", id: req.admin!.id });
  res.status(created ? 202 : 200).json({ success: true, run: view(run), created });
});
