import Redis from "ioredis";

// Fail commands after a few reconnect attempts instead of queueing them
// indefinitely, so requests return an error during a Redis outage rather
// than hanging.
const redis = new Redis(process.env.REDIS_DATABASE_URL!, {
  maxRetriesPerRequest: 2,
  connectTimeout: 10_000,
});

// Without a listener, ioredis reports every reconnect failure as an
// "Unhandled error event". Log connection problems once per error message.
let lastErrorMessage = "";
redis.on("error", (error: Error) => {
  if (error.message === lastErrorMessage) return;
  lastErrorMessage = error.message;
  console.error("Redis connection error:", error.message);
});
redis.on("ready", () => {
  lastErrorMessage = "";
});

export default redis;
