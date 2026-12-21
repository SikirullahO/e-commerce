import { Kafka, Partitioners, Producer } from "kafkajs";

const brokers = (process.env.KAFKA_BROKERS ?? "")
  .split(",")
  .map((broker) => broker.trim())
  .filter(Boolean);

/**
 * Analytics events are only produced and consumed when KAFKA_BROKERS is set.
 * Without it the rest of the platform works normally and analytics is off.
 */
export const isKafkaConfigured = brokers.length > 0;

const username = process.env.KAFKA_API_KEY;
const password = process.env.KAFKA_API_SECRET;

let client: Kafka | null = null;

/** The shared Kafka client. Call only when isKafkaConfigured is true. */
export const getKafka = (): Kafka => {
  if (!isKafkaConfigured) {
    throw new Error("Kafka is not configured (set KAFKA_BROKERS).");
  }
  if (!client) {
    client = new Kafka({
      clientId: process.env.KAFKA_CLIENT_ID || "ebuy",
      brokers,
      ssl: process.env.KAFKA_SSL !== "false",
      // Managed clusters (e.g. Confluent Cloud) need credentials; a local
      // broker usually does not.
      sasl: username && password ? { mechanism: "plain", username, password } : undefined,
    });
  }
  return client;
};

export const USER_EVENTS_TOPIC =
  process.env.KAFKA_USER_EVENTS_TOPIC || "user-events";

let producerPromise: Promise<Producer> | null = null;

/** Returns a connected producer shared by the whole process. */
export const getProducer = (): Promise<Producer> => {
  if (!producerPromise) {
    const producer = getKafka().producer({
      createPartitioner: Partitioners.DefaultPartitioner,
    });
    producerPromise = producer
      .connect()
      .then(() => producer)
      .catch((error: unknown) => {
        producerPromise = null;
        throw error;
      });
  }
  return producerPromise;
};

export * from "./events";
