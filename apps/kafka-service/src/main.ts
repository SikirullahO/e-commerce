// Load .env before any module reads process.env at import time.
import "dotenv/config";
import "./config-check";
import {
  getKafka,
  isKafkaConfigured,
  parseUserEvent,
  USER_EVENTS_TOPIC,
} from "@packages/utils/kafka";
import { processUserEvent } from "./services/analytics.service";

if (!isKafkaConfigured) {
  console.warn("Analytics consumer is off: set KAFKA_BROKERS to enable it.");
  process.exit(0);
}

const consumer = getKafka().consumer({
  groupId: process.env.KAFKA_ANALYTICS_GROUP_ID || "user-events-group",
});

/**
 * Processes a message before its offset is committed (at-least-once
 * delivery). The database records each event id in the same transaction as
 * its updates, so redelivered events are applied exactly once.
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

  await processUserEvent(event);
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
