import { createRateLimiter } from "./rate-limit";

describe("assistant rate limit", () => {
  it("allows a number of messages per person per window, then says when to retry", () => {
    let clock = 0;
    const limiter = createRateLimiter({ max: 2, windowMs: 60_000, now: () => clock });
    expect(limiter.take("ada")).toEqual({ allowed: true });
    clock = 10_000;
    expect(limiter.take("ada")).toEqual({ allowed: true });
    expect(limiter.take("ada")).toEqual({ allowed: false, retryAfterSeconds: 50 });
    // Other people are not affected.
    expect(limiter.take("bola")).toEqual({ allowed: true });
    // The window moves on.
    clock = 60_001;
    expect(limiter.take("ada")).toEqual({ allowed: true });
  });
});
