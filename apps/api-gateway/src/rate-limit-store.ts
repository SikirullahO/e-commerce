import type { ClientRateLimitInfo, IncrementResponse, Options, Store } from "express-rate-limit";
import redis from "@packages/libs/redis";

/**
 * Rate-limit counts kept in Redis, so every copy of the gateway shares them:
 * running two copies does not double what one visitor may send.
 *
 * Each key counts hits in a fixed window that starts with the first hit.
 * Counting and starting the window happen in one Redis step, so the window
 * cannot be left without an expiry.
 */

const INCREMENT = `
local hits = redis.call("INCR", KEYS[1])
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {hits, ttl}`;

export class RedisRateLimitStore implements Store {
  /** Counts are shared between gateway copies, not kept in this process. */
  localKeys = false;
  private windowMs = 15 * 60 * 1000;

  constructor(public prefix: string) {}

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  private key(key: string) {
    return `${this.prefix}${key}`;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const [hits, ttl] = (await redis.eval(INCREMENT, 1, this.key(key), this.windowMs)) as [number, number];
    return { totalHits: hits, resetTime: new Date(Date.now() + ttl) };
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const [hits, ttl] = await Promise.all([redis.get(this.key(key)), redis.pttl(this.key(key))]);
    if (hits === null || ttl < 0) return undefined;
    return { totalHits: Number(hits), resetTime: new Date(Date.now() + ttl) };
  }

  async decrement(key: string) {
    await redis.decr(this.key(key));
  }

  async resetKey(key: string) {
    await redis.del(this.key(key));
  }
}
