import { randomUUID } from "node:crypto";
import redis from "./index";

/**
 * Limits shared by every copy of a service, kept in Redis.
 *
 * Both use Redis's own clock and change Redis in a single step, so copies
 * whose clocks differ, or that ask at the same moment, still agree.
 */

/**
 * Sliding window: the times of recent hits in a sorted set. Hits older than
 * the window are dropped; a new hit is recorded only if fewer than `max`
 * remain. Returns {1, 0} when allowed, or {0, milliseconds until the oldest
 * hit leaves the window}.
 */
const SLIDING_WINDOW = `
local time = redis.call("TIME")
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local window = tonumber(ARGV[1])
local max = tonumber(ARGV[2])
redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", now - window)
if redis.call("ZCARD", KEYS[1]) >= max then
  local oldest = redis.call("ZRANGE", KEYS[1], 0, 0, "WITHSCORES")
  return {0, tonumber(oldest[2]) + window - now}
end
redis.call("ZADD", KEYS[1], now, ARGV[3])
redis.call("PEXPIRE", KEYS[1], window)
return {1, 0}`;

/** When allowed, `hit` identifies the recorded hit (to give it back with giveBackToWindow). */
export type LimitResult = { allowed: true; hit: string } | { allowed: false; retryAfterSeconds: number };

/** Records a hit for `key` if fewer than `max` happened in the last `windowMs`. */
export const takeFromWindow = async (key: string, max: number, windowMs: number): Promise<LimitResult> => {
  // A unique member, so two hits in the same millisecond both count.
  const hit = randomUUID();
  const [allowed, waitMs] = (await redis.eval(SLIDING_WINDOW, 1, key, windowMs, max, hit)) as [number, number];
  return allowed === 1 ? { allowed: true, hit } : { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
};

/** Removes a hit recorded by takeFromWindow (it should not have counted). */
export const giveBackToWindow = async (key: string, hit: string): Promise<void> => {
  await redis.zrem(key, hit);
};

/** Deletes the lock only if it still holds this token (it may have expired and been taken by someone else). */
const RELEASE = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0`;

/** Extends the lock only if it still holds this token. */
const RENEW = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0`;

/**
 * Takes a lock that expires by itself after `ttlMs` (so a copy that crashes,
 * or a release lost to a network error, cannot hold it for long; renew it
 * with renewLock while the work goes on). Returns the token needed to renew
 * and release it, or null if someone holds it.
 */
export const tryLock = async (key: string, ttlMs: number): Promise<string | null> => {
  const token = randomUUID();
  return (await redis.set(key, token, "PX", ttlMs, "NX")) === "OK" ? token : null;
};

/** Keeps a lock taken with tryLock for another `ttlMs`; false if it is no longer held with this token. */
export const renewLock = async (key: string, token: string, ttlMs: number): Promise<boolean> =>
  (await redis.eval(RENEW, 1, key, token, ttlMs)) === 1;

/** Releases a lock taken with tryLock; true if it was still held with this token. */
export const releaseLock = async (key: string, token: string): Promise<boolean> =>
  (await redis.eval(RELEASE, 1, key, token)) === 1;
