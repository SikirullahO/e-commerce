import { randomUUID } from "node:crypto";
import redis from "./index";
import { giveBackToWindow, releaseLock, renewLock, takeFromWindow, tryLock } from "./limits";

/** Against real Redis (the test database, see packages/db/test/setup-env.cjs). */

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Keys unique to this run, so runs never see each other's counts.
const run = randomUUID();
const key = (name: string) => `test:${run}:${name}`;
const ALLOWED = { allowed: true, hit: expect.any(String) };

afterAll(async () => {
  const keys = await redis.keys(`test:${run}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
});

describe("a sliding-window limit kept in Redis", () => {
  it("allows max hits per window per key, then says when to retry, then lets the window move on", async () => {
    expect(await takeFromWindow(key("ada"), 2, 1_500)).toEqual(ALLOWED);
    expect(await takeFromWindow(key("ada"), 2, 1_500)).toEqual(ALLOWED);
    const refused = await takeFromWindow(key("ada"), 2, 1_500);
    expect(refused.allowed).toBe(false);
    // Whole seconds until the oldest hit leaves the window (1 or 2, depending on how fast this machine is).
    expect(refused.allowed === false && refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(refused.allowed === false && refused.retryAfterSeconds).toBeLessThanOrEqual(2);
    // Someone else is not affected.
    expect(await takeFromWindow(key("bola"), 2, 1_500)).toEqual(ALLOWED);
    // A refused hit is not counted, and the key expires with its window.
    expect(await redis.zcard(key("ada"))).toBe(2);
    expect(await redis.pttl(key("ada"))).toBeGreaterThan(0);
    await wait(1_600);
    expect(await takeFromWindow(key("ada"), 2, 1_500)).toEqual(ALLOWED);
  });

  it("gives back a hit that should not have counted", async () => {
    const first = await takeFromWindow(key("given-back"), 1, 60_000);
    expect(await takeFromWindow(key("given-back"), 1, 60_000)).toMatchObject({ allowed: false });
    await giveBackToWindow(key("given-back"), first.allowed ? first.hit : "");
    expect(await takeFromWindow(key("given-back"), 1, 60_000)).toEqual(ALLOWED);
  });

  it("counts hits sent at the same moment exactly, as two copies of a service would", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => takeFromWindow(key("burst"), 3, 60_000)));
    expect(results.filter((result) => result.allowed)).toHaveLength(3);
    expect(await redis.zcard(key("burst"))).toBe(3);
  });
});

describe("a lock kept in Redis", () => {
  it("is held by one caller at a time and released only by its holder", async () => {
    const first = await tryLock(key("lock"), 10_000);
    expect(first).toEqual(expect.any(String));
    expect(await tryLock(key("lock"), 10_000)).toBeNull();
    // A wrong token changes nothing.
    expect(await releaseLock(key("lock"), "not-the-token")).toBe(false);
    expect(await tryLock(key("lock"), 10_000)).toBeNull();
    expect(await releaseLock(key("lock"), first!)).toBe(true);
    expect(await tryLock(key("lock"), 10_000)).toEqual(expect.any(String));
  });

  it("only one of many simultaneous callers gets it", async () => {
    const tokens = await Promise.all(Array.from({ length: 10 }, () => tryLock(key("race"), 10_000)));
    expect(tokens.filter(Boolean)).toHaveLength(1);
  });

  it("is kept while its holder renews it, and only by its holder", async () => {
    const token = await tryLock(key("renewed"), 1_000);
    await wait(600);
    expect(await renewLock(key("renewed"), token!, 1_000)).toBe(true);
    expect(await renewLock(key("renewed"), "not-the-token", 60_000)).toBe(false);
    await wait(600);
    // Past the first expiry, still held thanks to the renewal.
    expect(await tryLock(key("renewed"), 1_000)).toBeNull();
    await wait(700);
    // Not renewed again: gone, and cannot be renewed any more.
    expect(await renewLock(key("renewed"), token!, 1_000)).toBe(false);
    expect(await tryLock(key("renewed"), 1_000)).toEqual(expect.any(String));
  });

  it("expires by itself, and an old holder cannot release the new holder's lock", async () => {
    const old = await tryLock(key("expiring"), 300);
    await wait(400);
    const next = await tryLock(key("expiring"), 10_000);
    expect(next).toEqual(expect.any(String));
    expect(await releaseLock(key("expiring"), old!)).toBe(false);
    expect(await redis.get(key("expiring"))).toBe(next);
  });
});
