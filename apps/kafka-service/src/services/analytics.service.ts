import { isPgError, PG_ERROR } from "@packages/db";
import { applyAnalyticsEvent } from "@packages/db/repositories/analytics";
import type { UserEvent } from "@packages/utils/kafka";

export type ProcessResult = "applied" | "duplicate" | "skipped";

/**
 * Applies a consumed event exactly once.
 *
 * - "duplicate": already processed (a Kafka redelivery); nothing changes.
 * - "skipped": the buyer or product no longer exists, so the event can never
 *   be applied. Retrying would block the partition forever.
 *
 * Other failures throw, so the message is not committed and is retried.
 */
export const processUserEvent = async (event: UserEvent): Promise<ProcessResult> => {
  try {
    const applied = await applyAnalyticsEvent({
      eventId: event.eventId,
      userId: event.userId,
      action: event.action,
      productId: event.productId,
      shopId: event.shopId,
      country: event.country,
      city: event.city,
      device: event.device,
      occurredAt: new Date(event.occurredAt),
    });
    return applied ? "applied" : "duplicate";
  } catch (error) {
    if (isPgError(error, PG_ERROR.FOREIGN_KEY_VIOLATION)) {
      console.warn(
        `Skipping analytics event ${event.eventId}: its buyer, product or shop no longer exists.`,
      );
      return "skipped";
    }
    throw error;
  }
};
