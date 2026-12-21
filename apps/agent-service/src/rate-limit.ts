import { giveBackToWindow, releaseLock, renewLock, takeFromWindow, tryLock } from "@packages/libs/redis/limits";

/**
 * Limits on assistant messages (each one costs model tokens), on top of the
 * gateway's general limit and the daily spending caps. Kept in Redis, so
 * they hold however many copies of the agent service run:
 *  - one answer at a time per person (a second message would race on the
 *    same conversation);
 *  - at most `max` messages per person in any `windowMs`.
 */

/** Another answer for this person is still being written. */
export class AnswerInProgressError extends Error {}

/** Too many messages in the window. */
export class MessageLimitError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("message limit reached");
  }
}

/** Redis cannot be reached: without it there would be no limit, and every message costs money. */
export class LimitsUnavailableError extends Error {}

/**
 * The hold on "answering" is short and renewed while the answer is written:
 * it outlasts a slow answer, yet clears within seconds if this copy stops or
 * its release is lost to a network error.
 */
const HOLD_MS = 15_000;
const RENEW_EVERY_MS = 5_000;

const unavailable = async <T>(step: () => Promise<T>): Promise<T> => {
  try {
    return await step();
  } catch (error) {
    throw new LimitsUnavailableError(error instanceof Error ? error.message : String(error));
  }
};

export const createChatLimits = (options: {
  max: number;
  windowMs: number;
  /** Told about a release or renewal that failed (the hold then expires by itself). */
  onHoldError?: (error: unknown) => void;
}) => ({
  /**
   * Runs `work` for one message from `person`, within the limits. The hold is
   * released before this returns, so the person can send again as soon as
   * they have the answer. A message whose work fails (the server's fault, not
   * theirs) is not counted.
   */
  async run<T>(person: string, work: () => Promise<T>): Promise<T> {
    const holdKey = `agent:answering:${person}`;
    const windowKey = `agent:chat:${person}`;
    const token = await unavailable(() => tryLock(holdKey, HOLD_MS));
    if (!token) throw new AnswerInProgressError("another answer is in progress");
    const renewal = setInterval(() => {
      renewLock(holdKey, token, HOLD_MS).catch((error: unknown) => options.onHoldError?.(error));
    }, RENEW_EVERY_MS);
    try {
      const taken = await unavailable(() => takeFromWindow(windowKey, options.max, options.windowMs));
      if (!taken.allowed) throw new MessageLimitError(taken.retryAfterSeconds);
      try {
        return await work();
      } catch (error) {
        await giveBackToWindow(windowKey, taken.hit).catch((giveBackError: unknown) => options.onHoldError?.(giveBackError));
        throw error;
      }
    } finally {
      clearInterval(renewal);
      await releaseLock(holdKey, token).catch((error: unknown) => options.onHoldError?.(error));
    }
  },
});
