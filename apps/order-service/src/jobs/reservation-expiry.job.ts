import { expireUnpaidOrders } from "@packages/db/repositories/orders";
import cron from "node-cron";

const BATCH_SIZE = 100;

/** Expires unpaid orders past their reservation and returns their stock. */
export const releaseExpiredReservations = async () => {
  let total = 0;
  for (;;) {
    const expired = await expireUnpaidOrders(BATCH_SIZE);
    total += expired.length;
    if (expired.length < BATCH_SIZE) break;
  }
  if (total > 0) console.log(`${total} unpaid orders expired and their stock released.`);
};

// Every minute, so stock returns to sale shortly after a reservation lapses.
cron.schedule("* * * * *", () => {
  releaseExpiredReservations().catch((error: unknown) => {
    console.error("Reservation expiry job failed:", error);
  });
});
