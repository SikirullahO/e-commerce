import { ValidationError } from "@packages/error-handler";
import { CASE_REASONS, CaseKind, ReturnItem, SellerAction } from "@packages/db/repositories/cases";
import { isUuid } from "@packages/utils/ids";

// Line breaks are allowed; other control characters are not.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f]/;

/** Plain text, trimmed, between `min` and `max` characters. */
export const parseText = (value: unknown, what: string, min: number, max: number) => {
  const text = typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
  if (text.length < min || text.length > max || CONTROL_CHARACTERS.test(text)) {
    throw new ValidationError(`${what} must be ${min} to ${max.toLocaleString("en-NG")} characters.`);
  }
  return text;
};

/** A request or dispute: a known reason and the buyer's explanation (and, for returns, the items). */
export const parseCaseInput = (kind: CaseKind, body: unknown) => {
  const input = (body ?? {}) as Record<string, unknown>;
  const reason = typeof input.reason === "string" ? input.reason : "";
  if (!CASE_REASONS[kind].includes(reason)) {
    throw new ValidationError(`Choose a reason: ${CASE_REASONS[kind].join(", ")}.`);
  }
  const details = parseText(input.details, "Your explanation", 5, 2000);
  if (kind !== "return") return { reason, details, items: [] as ReturnItem[] };

  const raw = input.items;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    throw new ValidationError("Choose the items to return.");
  }
  const items = raw.map((entry) => {
    const item = (entry ?? {}) as Record<string, unknown>;
    if (!isUuid(item.orderItemId) || !Number.isInteger(item.quantity) || (item.quantity as number) < 1) {
      throw new ValidationError("Choose the items to return and how many of each.");
    }
    return { orderItemId: item.orderItemId, quantity: item.quantity as number };
  });
  return { reason, details, items };
};

/** The seller's answer to a request. */
export const parseSellerAction = (body: unknown): SellerAction => {
  const input = (body ?? {}) as Record<string, unknown>;
  switch (input.action) {
    case "accept":
      return { action: "accept" };
    case "received":
      return { action: "received" };
    case "decline":
      return { action: "decline", response: parseText(input.response, "Your reason", 5, 1000) };
    case "approve": {
      const note = typeof input.response === "string" && input.response.trim() ? input.response : null;
      return { action: "approve", response: note === null ? null : parseText(note, "Return instructions", 1, 1000) };
    }
    default:
      throw new ValidationError("action must be one of: accept, decline, approve, received.");
  }
};
