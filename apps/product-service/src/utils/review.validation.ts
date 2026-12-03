import { ValidationError } from "@packages/error-handler";
import type { ReviewInput } from "@packages/db/repositories/reviews";

export const MAX_REVIEW_LENGTH = 2000;

// Control characters other than tab and newline; they have no place in a review.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

/**
 * Validates a review: a whole-number rating from 1 to 5 and optional text.
 * The text is stored and shown as plain text (never rendered as HTML).
 */
export const parseReviewInput = (body: unknown): ReviewInput => {
  const input = (body ?? {}) as Record<string, unknown>;
  // Only a whole number, or its exact text (as a form may send it), counts.
  const raw = input.rating;
  const rating =
    typeof raw === "number" ? raw : typeof raw === "string" && /^[1-5]$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new ValidationError("Choose a rating from 1 to 5 stars.");
  }

  if (input.review !== undefined && input.review !== null && typeof input.review !== "string") {
    throw new ValidationError("The review must be text.");
  }
  const text = typeof input.review === "string"
    ? input.review
        .replace(/\r\n?/g, "\n")
        .replace(CONTROL_CHARACTERS, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
    : "";
  if (text.length > MAX_REVIEW_LENGTH) {
    throw new ValidationError(`Reviews can be at most ${MAX_REVIEW_LENGTH} characters.`);
  }
  return { rating, review: text || null };
};
