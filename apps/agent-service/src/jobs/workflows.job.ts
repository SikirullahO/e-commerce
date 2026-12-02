import cron from "node-cron";
import { databaseAgentStore } from "@packages/agents/db-store";
import { runWorkflow } from "@packages/agents/workflows/engine";
import {
  claimQueuedWorkflows,
  enqueueWorkflow,
  failStuckWorkflows,
  sellersWantingWeeklyReport,
} from "@packages/db/repositories/workflows";
import { agentConfig, approvals, model, registry, workflows } from "../config";
import { log } from "../log";

/**
 * Runs queued workflows in the background (two at a time, oldest first) and
 * queues sellers' weekly reports. A run is claimed by one worker only.
 */
let busy = false;

export const runQueuedWorkflows = async () => {
  if (busy || !model) return;
  busy = true;
  try {
    const stuck = await failStuckWorkflows(20);
    if (stuck > 0) log.warn("workflows_interrupted", { count: stuck });
    for (const run of await claimQueuedWorkflows(2)) {
      let finished: Awaited<ReturnType<typeof runWorkflow>> = null;
      try {
        finished = await runWorkflow(run, workflows[run.kind], {
          model,
          registry,
          store: databaseAgentStore,
          approvals,
          limits: agentConfig.limits,
        });
      } catch (error) {
        // Left "running", it is failed by the stuck-run check; the next run still goes.
        log.error("workflow_run_error", { runId: run.id, kind: run.kind, error: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
      }
      log[finished?.status === "completed" ? "info" : "warn"]("workflow_run", {
        runId: run.id,
        kind: run.kind,
        actorType: run.actorType,
        trigger: run.trigger,
        status: finished?.status ?? "unknown",
        steps: finished?.steps.length ?? 0,
        costMicroUsd: finished?.costMicroUsd ?? 0,
      });
    }
  } finally {
    busy = false;
  }
};

/** Mondays: a report for every seller who asked for one (an active run is not queued twice). */
export const queueWeeklyReports = async () => {
  if (!model) return;
  const sellers = await sellersWantingWeeklyReport();
  for (const seller of sellers) {
    await enqueueWorkflow({
      kind: "seller_weekly_report",
      actor: { type: "seller", id: seller.id },
      trigger: "schedule",
      budgetMicroUsd: workflows.seller_weekly_report.budgetMicroUsd,
    });
  }
  if (sellers.length) log.info("weekly_reports_queued", { count: sellers.length });
};

cron.schedule("* * * * *", () => {
  runQueuedWorkflows().catch((error: unknown) => log.error("workflow_runner_failed", { error: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
});

cron.schedule(
  "0 7 * * 1",
  () => {
    queueWeeklyReports().catch((error: unknown) => log.error("weekly_reports_failed", { error: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
  },
  { timezone: "Africa/Lagos" },
);
