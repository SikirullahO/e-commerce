import { ValidationError } from "@packages/error-handler";
import { isUuid } from "@packages/utils/ids";

export const MAX_MESSAGE_LENGTH = 2000;
// Line breaks and tabs are allowed; other control characters are not.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f]/;

export interface ParsedMessage {
  body: string;
  productId: string | null;
  orderId: string | null;
}

/**
 * A chat message: 1 to 2,000 characters of plain text (shown as text, never
 * HTML), optionally about one product or order. Whether that product or
 * order belongs to the conversation is checked against the database.
 */
export const parseMessage = (body: unknown): ParsedMessage => {
  const input = (body ?? {}) as Record<string, unknown>;
  const text = typeof input.body === "string" ? input.body.replace(/\r\n?/g, "\n").trim() : "";
  if (!text) throw new ValidationError("Write a message.");
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw new ValidationError(`Messages can be up to ${MAX_MESSAGE_LENGTH.toLocaleString("en-NG")} characters.`);
  }
  if (CONTROL_CHARACTERS.test(text)) throw new ValidationError("The message contains characters that cannot be sent.");

  const optionalId = (value: unknown, what: string) => {
    if (value === undefined || value === null || value === "") return null;
    if (!isUuid(value)) throw new ValidationError(`That ${what} cannot be attached.`);
    return value;
  };
  return { body: text, productId: optionalId(input.productId, "product"), orderId: optionalId(input.orderId, "order") };
};

/** A message id from a query string (for paging and polling), or undefined. */
export const parseMessageId = (value: unknown): number | undefined => {
  if (value === undefined || value === "") return undefined;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 0) throw new ValidationError("Invalid message position.");
  return id;
};
