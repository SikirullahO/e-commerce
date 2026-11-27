// Load .env before any module reads process.env at import time.
import "dotenv/config";
import { kafka, parseUserEvent, USER_EVENTS_TOPIC } from "@packages/utils/kafka";
import redis from "@packages/libs/redis";
import { processUserEvent } from "./services/analytics.service";

const PROCESSED_EVENT_TTL_SECONDS = 7 * 24 * 60 * 60;

const consumer = kafka.consumer({
  groupId: process.env.KAFKA_ANALYTICS_GROUP_ID || "user-events-group",
});

const processedKey = (eventId: string) => `analytics_event:${eventId}`;

/**
 * Processes a message before its offset is committed (at-least-once).
 * Redelivered events are skipped using a processed-event marker so counters
 * are not applied twice.
 */
const handleMessage = async (value: Buffer | null) => {
  if (!value) return;

  let payload: unknown;
  try {
    payload = JSON.parse(value.toString());
  } catch {
    console.warn("Skipping malformed analytics message (invalid JSON).");
    return;
  }

  const event = parseUserEvent(payload);
  if (!event) {
    console.warn("Skipping analytics message with an invalid shape.");
    return;
  }

  const claimed = await redis.set(
    processedKey(event.eventId),
    "1",
    "EX",
    PROCESSED_EVENT_TTL_SECONDS,
    "NX",
  );
  if (claimed !== "OK") return;

  try {
    await processUserEvent(event);
  } catch (error) {
    // Release the marker so the redelivered message is processed again.
    await redis.del(processedKey(event.eventId));
    throw error;
  }
};

export const consumeKafkaMessages = async () => {
  await consumer.connect();
  await consumer.subscribe({ topic: USER_EVENTS_TOPIC, fromBeginning: false });

  await consumer.run({
    eachMessage: async ({ message }) => {
      await handleMessage(message.value);
    },
  });
};

const shutdown = async (signal: string) => {
  console.log(`${signal} received, disconnecting analytics consumer...`);
  await consumer.disconnect().catch((error: unknown) => {
    console.error("Error while disconnecting consumer:", error);
  });
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

consumeKafkaMessages().catch((error: unknown) => {
  console.error("Analytics consumer failed to start:", error);
  process.exit(1);
});
