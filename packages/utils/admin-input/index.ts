/** Longest reason an admin can give (the database allows the same). */
export const MAX_REASON_LENGTH = 500;

/**
 * The reason an admin gives for a decision the seller will read (a
 * rejection, suspension or takedown): trimmed, 5 to 500 characters, no
 * control characters other than line breaks. Null when it is not usable.
 */
export const parseReason = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const reason = value.replace(/\r\n?/g, "\n").trim();
  if (reason.length < 5 || reason.length > MAX_REASON_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(reason)) return null;
  return reason;
};

/** Page number from a query string, kept within a sane range. */
export const parsePage = (value: unknown, maxPage = 100_000) =>
  Math.min(Math.max(parseInt(String(value ?? ""), 10) || 1, 1), maxPage);
