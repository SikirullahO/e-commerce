import imagekit from "@packages/libs/imagekit";
import { purgeExpiredProducts as deleteExpiredProducts } from "@packages/db/repositories/products";
import { finalizeClosedShops } from "@packages/db/repositories/shops";
import { scheduleJob } from "@packages/db/scheduler";

const PURGE_BATCH_SIZE = 100;

/**
 * Permanently removes products whose restore window has passed, then deletes
 * their stored images from ImageKit. Rows are claimed with SKIP LOCKED, so
 * overlapping runs or several service instances never purge the same
 * product twice. The database is the source of truth: if deleting a file
 * fails, it is logged (with its id) for manual clean-up.
 */
export const purgeExpiredProducts = async () => {
  let total = 0;

  for (;;) {
    const purged = await deleteExpiredProducts(PURGE_BATCH_SIZE);
    total += purged.length;

    const fileIds = purged.flatMap((product) => product.imageFileIds);
    const results = await Promise.allSettled(
      fileIds.map((fileId) => imagekit.deleteFile(fileId)),
    );
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        console.error(`Could not delete ImageKit file ${fileIds[index]}:`, result.reason);
      }
    });

    if (purged.length < PURGE_BATCH_SIZE) break;
  }

  if (total > 0) {
    console.log(`${total} expired products permanently deleted.`);
  }
};

/**
 * Shops past their restore window have their products marked for removal
 * first, so the purge below removes them in the same run.
 */
const finalizeShops = async () => {
  const marked = await finalizeClosedShops();
  if (marked > 0) console.log(`${marked} products of permanently closed shops marked for removal.`);
};

/** Closed shops first, then the purge, which also removes what that just marked. */
const hourlyCleanUp = async () => {
  await finalizeShops().catch((error: unknown) => console.error("Closed shop clean-up failed:", error));
  await purgeExpiredProducts();
};

// At the start of every hour, run by one copy of the service.
scheduleJob("product.hourly-cleanup", "0 * * * *", hourlyCleanUp, { minGapSeconds: 1800 });
