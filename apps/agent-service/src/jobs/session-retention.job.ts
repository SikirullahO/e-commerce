import cron from "node-cron";
import { deleteIdleAgentSessions } from "@packages/db/repositories/agents";
import { deleteUnusedCustomerMemory } from "@packages/db/repositories/customer-memory";
import { deleteUnusedSellerMemory } from "@packages/db/repositories/seller-memory";
import { agentConfig } from "../config";

/** Deletes agent conversations, and remembered preferences, unused longer than their retention periods. */
export const removeIdleSessions = async () => {
  const removed = await deleteIdleAgentSessions(agentConfig.sessionRetentionDays);
  if (removed > 0) console.log(`${removed} agent conversations idle for ${agentConfig.sessionRetentionDays} days removed.`);
  const forgotten =
    (await deleteUnusedCustomerMemory(agentConfig.memoryRetentionDays)) +
    (await deleteUnusedSellerMemory(agentConfig.memoryRetentionDays));
  if (forgotten > 0) console.log(`${forgotten} remembered preferences unused for ${agentConfig.memoryRetentionDays} days removed.`);
};

// Daily at 03:30 (server time), when the platform is quiet.
cron.schedule("30 3 * * *", () => {
  removeIdleSessions().catch((error: unknown) => {
    console.error("Agent session retention job failed:", error);
  });
});
