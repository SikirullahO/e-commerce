import { scheduleJob } from "@packages/db/scheduler";
import { expireApprovalRequests } from "@packages/db/repositories/approvals";

/** Expires approval requests past their time, and fails ones a crash left executing. */
export const expireApprovals = async () => {
  const { expired, failed } = await expireApprovalRequests();
  if (expired + failed > 0) console.log(`Approval requests: ${expired} expired, ${failed} interrupted marked failed.`);
};

// Every minute, run by one copy of the service.
scheduleJob("agent.approval-expiry", "* * * * *", expireApprovals, { minGapSeconds: 30 });
