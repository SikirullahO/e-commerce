import { ValidationError } from "@packages/error-handler";
import type { EventInput } from "@packages/db/repositories/events";
import { isUuid } from "@packages/utils/ids";
import { DEFAULT_CURRENCY, toMinorUnits } from "@packages/utils/money";

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_EVENT_DAYS = 90;
/** How far ahead an event may be scheduled. */
const MAX_START_AHEAD_DAYS = 365;
/** Starting "now" from a form a little later is still accepted. */
const START_GRACE_MS = 10 * 60 * 1000;

const parseTime = (value: unknown, label: string): Date => {
  if (typeof value !== "string" || !value.trim()) throw new ValidationError(`${label} is required.`);
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) throw new ValidationError(`${label} is not a valid date and time.`);
  return time;
};

export interface ParsedEvent extends EventInput {
  productId: string;
}

/** Validates a new event: the product, an offer price in naira, and its start and end. */
export const parseEventInput = (body: unknown, now = Date.now()): ParsedEvent => {
  const input = (body ?? {}) as Record<string, unknown>;
  if (!isUuid(input.productId)) throw new ValidationError("Choose a product for the event.");

  let offerPriceMinor: number;
  try {
    offerPriceMinor = toMinorUnits(input.offerPrice as string | number, DEFAULT_CURRENCY);
  } catch {
    throw new ValidationError("Enter the offer price in naira, e.g. 4500 or 4500.50.");
  }
  if (offerPriceMinor <= 0) throw new ValidationError("The offer price must be more than zero.");

  const startsAt = parseTime(input.startsAt, "Start");
  const endsAt = parseTime(input.endsAt, "End");
  if (startsAt.getTime() < now - START_GRACE_MS) {
    throw new ValidationError("The event cannot start in the past.");
  }
  if (startsAt.getTime() > now + MAX_START_AHEAD_DAYS * DAY_MS) {
    throw new ValidationError(`The event must start within ${MAX_START_AHEAD_DAYS} days.`);
  }
  if (endsAt.getTime() <= startsAt.getTime()) {
    throw new ValidationError("The event must end after it starts.");
  }
  if (endsAt.getTime() - startsAt.getTime() > MAX_EVENT_DAYS * DAY_MS) {
    throw new ValidationError(`An event can last at most ${MAX_EVENT_DAYS} days.`);
  }
  return {
    productId: input.productId as string,
    offerPriceMinor,
    currency: DEFAULT_CURRENCY,
    startsAt,
    endsAt,
  };
};
