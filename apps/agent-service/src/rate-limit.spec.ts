const locks = new Map<string, string>();
const hits = new Map<string, string[]>();
let redisDown = false;
let releaseFails = false;
let nextToken = 0;

/** An in-memory stand-in for the Redis helpers (tested against real Redis in limits.integration.spec.ts). */
jest.mock("@packages/libs/redis/limits", () => {
  const down = () => {
    if (redisDown) throw new Error("connect ECONNREFUSED");
  };
  return {
    tryLock: jest.fn(async (key: string) => {
      down();
      if (locks.has(key)) return null;
      const token = `token-${++nextToken}`;
      locks.set(key, token);
      return token;
    }),
    renewLock: jest.fn(async (key: string, token: string) => locks.get(key) === token),
    releaseLock: jest.fn(async (key: string, token: string) => {
      if (releaseFails) throw new Error("connection lost");
      if (locks.get(key) !== token) return false;
      locks.delete(key);
      return true;
    }),
    takeFromWindow: jest.fn(async (key: string, max: number) => {
      down();
      const list = hits.get(key) ?? [];
      if (list.length >= max) return { allowed: false, retryAfterSeconds: 42 };
      const hit = `hit-${list.length + 1}`;
      hits.set(key, [...list, hit]);
      return { allowed: true, hit };
    }),
    giveBackToWindow: jest.fn(async (key: string, hit: string) => {
      hits.set(key, (hits.get(key) ?? []).filter((h) => h !== hit));
    }),
  };
});

import { AnswerInProgressError, createChatLimits, LimitsUnavailableError, MessageLimitError } from "./rate-limit";

const onHoldError = jest.fn();
const limits = createChatLimits({ max: 2, windowMs: 60_000, onHoldError });

beforeEach(() => {
  locks.clear();
  hits.clear();
  redisDown = false;
  releaseFails = false;
});

describe("the assistant's message limits", () => {
  it("runs the work, counts the message, and releases the hold before returning", async () => {
    let heldDuringWork = false;
    const result = await limits.run("user:ada", async () => {
      heldDuringWork = locks.has("agent:answering:user:ada");
      return "answer";
    });
    expect(result).toBe("answer");
    expect(heldDuringWork).toBe(true);
    // Released by the time the caller sends the answer.
    expect(locks.has("agent:answering:user:ada")).toBe(false);
    expect(hits.get("agent:chat:user:ada")).toHaveLength(1);
  });

  it("refuses a second message while the first is answered, without counting it", async () => {
    let finish!: () => void;
    const first = limits.run("user:ada", () => new Promise<void>((resolve) => (finish = resolve)));
    await new Promise((resolve) => setImmediate(resolve));
    const work = jest.fn();
    await expect(limits.run("user:ada", work)).rejects.toBeInstanceOf(AnswerInProgressError);
    expect(work).not.toHaveBeenCalled();
    // Someone else is not held up.
    await expect(limits.run("user:bola", async () => "ok")).resolves.toBe("ok");
    finish();
    await first;
    expect(hits.get("agent:chat:user:ada")).toHaveLength(1);
  });

  it("refuses past the limit with the time to wait, and releases the hold", async () => {
    await limits.run("user:ada", async () => null);
    await limits.run("user:ada", async () => null);
    const work = jest.fn();
    const refused = limits.run("user:ada", work);
    await expect(refused).rejects.toBeInstanceOf(MessageLimitError);
    await expect(refused).rejects.toMatchObject({ retryAfterSeconds: 42 });
    expect(work).not.toHaveBeenCalled();
    expect(locks.size).toBe(0);
  });

  it("does not count a message whose work failed, and releases the hold", async () => {
    await expect(
      limits.run("user:ada", async () => {
        throw new Error("database error");
      }),
    ).rejects.toThrow("database error");
    expect(hits.get("agent:chat:user:ada")).toEqual([]);
    expect(locks.size).toBe(0);
  });

  it("does nothing while Redis is down (never runs without limits)", async () => {
    redisDown = true;
    const work = jest.fn();
    await expect(limits.run("user:ada", work)).rejects.toBeInstanceOf(LimitsUnavailableError);
    expect(work).not.toHaveBeenCalled();
  });

  it("still returns the answer if releasing the hold fails (it then expires by itself)", async () => {
    releaseFails = true;
    await expect(limits.run("user:ada", async () => "answer")).resolves.toBe("answer");
    expect(onHoldError).toHaveBeenCalledWith(expect.objectContaining({ message: "connection lost" }));
  });

  it("renews the hold while a long answer is written", async () => {
    jest.useFakeTimers();
    try {
      const { renewLock } = jest.requireMock("@packages/libs/redis/limits");
      let finish!: () => void;
      const running = limits.run("user:ada", () => new Promise<void>((resolve) => (finish = resolve)));
      await jest.advanceTimersByTimeAsync(16_000);
      expect(renewLock).toHaveBeenCalledTimes(3);
      expect(renewLock).toHaveBeenLastCalledWith("agent:answering:user:ada", expect.any(String), 15_000);
      finish();
      await running;
      await jest.advanceTimersByTimeAsync(20_000);
      // Stopped once the answer was done.
      expect(renewLock).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });
});
