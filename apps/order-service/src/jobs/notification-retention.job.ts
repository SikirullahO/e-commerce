import {
  NOTIFICATION_RETENTION_DAYS,
  purgeOldNotifications,
} from "@packages/db/repositories/notifications";
import { scheduleJob } from "@packages/db/scheduler";

const BATCH_SIZE = 1000;

/** Deletes notifications older than the retention period, in batches. */
export const removeOldNotifications = async () => {
  let total = 0;
  for (;;) {
    const removed = await purgeOldNotifications(BATCH_SIZE);
    total += removed;
    if (removed < BATCH_SIZE) break;
  }
  if (total > 0) {
    console.log(`${total} notifications older than ${NOTIFICATION_RETENTION_DAYS} days removed.`);
  }
};

// Daily at 03:15 (server time), when the platform is quiet; run by one copy of the service.
scheduleJob("order.notification-retention", "15 3 * * *", removeOldNotifications, { minGapSeconds: 12 * 3600 });
