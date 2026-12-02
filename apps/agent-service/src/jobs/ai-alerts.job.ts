import cron from "node-cron";
import { agentSecurityAlerts } from "@packages/db/repositories/ai-monitoring";
import { agentConfig } from "../config";
import { log } from "../log";

/**
 * Checks the AI security and health alerts every five minutes and writes
 * each new one to the structured log once a day, where log monitoring can
 * page someone. The admin AI monitoring page shows them all the time.
 */
const seen = new Map<string, string>();

export const checkAiAlerts = async () => {
  const day = new Date().toISOString().slice(0, 10);
  const alerts = await agentSecurityAlerts(agentConfig.limits.dailyBudgetMicroUsd);
  for (const alert of alerts) {
    // Severity is part of the key: a warning logged earlier does not hide the critical one.
    const key = `${alert.key}:${alert.severity}`;
    if (seen.get(key) === day) continue;
    seen.set(key, day);
    // Ids and counts only: no names or emails in logs.
    log[alert.severity === "info" ? "info" : alert.severity === "warning" ? "warn" : "error"]("ai_security_alert", {
      kind: alert.kind,
      severity: alert.severity,
      count: alert.count,
      actorType: alert.actor?.type ?? null,
      actorId: alert.actor?.id ?? null,
    });
  }
  // Forget yesterday's keys.
  for (const [key, value] of seen) if (value !== day) seen.delete(key);
};

cron.schedule("*/5 * * * *", () => {
  checkAiAlerts().catch((error: unknown) => {
    log.error("ai_alert_check_failed", { error: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
  });
});
