import cron from "node-cron";
import { removeOldSessions } from "@packages/db/repositories/auth-sessions";

/**
 * Once a day, removes sessions that ended (signed out or expired) more than
 * 30 days ago. Recently ended ones are kept so a "why was I signed out?"
 * question can still be answered.
 */
export const cleanUpSessions = async () => {
  const removed = await removeOldSessions();
  if (removed) console.log(`Old sign-in sessions removed: ${removed}.`);
};

// Daily at 03:40 (server time).
cron.schedule("40 3 * * *", () => {
  cleanUpSessions().catch((error: unknown) => console.error("Session clean-up failed:", error));
});
