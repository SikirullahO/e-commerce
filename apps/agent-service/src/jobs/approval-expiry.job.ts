import cron from "node-cron";
import { expireApprovalRequests } from "@packages/db/repositories/approvals";

/** Expires approval requests past their time, and fails ones a crash left executing. */
export const expireApprovals = async () => {
  const { expired, failed } = await expireApprovalRequests();
  if (expired + failed > 0) console.log(`Approval requests: ${expired} expired, ${failed} interrupted marked failed.`);
};

// Every minute.
cron.schedule("* * * * *", () => {
  expireApprovals().catch((error: unknown) => {
    console.error("Approval expiry job failed:", error);
  });
});
