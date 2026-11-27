import { Kafka, Partitioners, Producer } from "kafkajs";

const brokers = (
  process.env.KAFKA_BROKERS || "pkc-xrnwx.asia-south2.gcp.confluent.cloud:9092"
)
  .split(",")
  .map((broker) => broker.trim())
  .filter(Boolean);

export const kafka = new Kafka({
  clientId: process.env.KAFKA_CLIENT_ID || "ebuy",
  brokers,
  ssl: process.env.KAFKA_SSL !== "false",
  sasl: {
    mechanism: "plain",
    username: process.env.KAFKA_API_KEY!,
    password: process.env.KAFKA_API_SECRET!,
  },
});

export const USER_EVENTS_TOPIC =
  process.env.KAFKA_USER_EVENTS_TOPIC || "user-events";

let producerPromise: Promise<Producer> | null = null;

/** Returns a connected producer shared by the whole process. */
export const getProducer = (): Promise<Producer> => {
  if (!producerPromise) {
    const producer = kafka.producer({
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
