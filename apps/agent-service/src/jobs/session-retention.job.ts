import cron from "node-cron";
import { deleteIdleAgentSessions } from "@packages/db/repositories/agents";
import { agentConfig } from "../config";

/** Deletes agent conversations idle longer than the retention period. */
export const removeIdleSessions = async () => {
  const removed = await deleteIdleAgentSessions(agentConfig.sessionRetentionDays);
  if (removed > 0) console.log(`${removed} agent conversations idle for ${agentConfig.sessionRetentionDays} days removed.`);
};

// Daily at 03:30 (server time), when the platform is quiet.
cron.schedule("30 3 * * *", () => {
  removeIdleSessions().catch((error: unknown) => {
    console.error("Agent session retention job failed:", error);
  });
});
