import { ValidationError } from "@packages/error-handler";
import { isUuid } from "@packages/utils/ids";

const MAX_ORDERS_PER_PAYOUT = 200;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export interface PayoutInput {
  sellerId: string;
  shopOrderIds: string[];
  reference: string;
  note: string | null;
  /** The account the admin saw and sent the transfer to. */
  paidTo: { bankName: string; accountNumberLast4: string };
}

/**
 * A recorded bank transfer: the seller, which of their shop orders it pays,
 * the transfer reference and an optional note. The amount is never accepted
 * from the client; it is worked out from the orders.
 */
export const parsePayoutInput = (body: unknown): PayoutInput => {
  const input = (body ?? {}) as Record<string, unknown>;
  if (!isUuid(input.sellerId)) throw new ValidationError("Choose the seller to pay.");

  const ids = input.shopOrderIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_ORDERS_PER_PAYOUT || !ids.every(isUuid)) {
    throw new ValidationError(`Choose between 1 and ${MAX_ORDERS_PER_PAYOUT} orders to pay.`);
  }

  const reference = typeof input.reference === "string" ? input.reference.trim() : "";
  if (!reference || reference.length > 100 || CONTROL_CHARACTERS.test(reference)) {
    throw new ValidationError("Enter the bank transfer reference (up to 100 characters).");
  }

  const rawNote = typeof input.note === "string" ? input.note.trim() : "";
  if (rawNote.length > 500 || CONTROL_CHARACTERS.test(rawNote.replace(/\r?\n/g, " "))) {
    throw new ValidationError("The note can be up to 500 characters.");
  }

  const paidTo = (input.paidTo ?? {}) as Record<string, unknown>;
  const bankName = typeof paidTo.bankName === "string" ? paidTo.bankName : "";
  const accountNumberLast4 = typeof paidTo.accountNumberLast4 === "string" ? paidTo.accountNumberLast4 : "";
  if (!bankName || bankName.length > 100 || !/^[0-9]{4}$/.test(accountNumberLast4)) {
    throw new ValidationError("Say which bank account the transfer was sent to.");
  }

  return {
    sellerId: input.sellerId,
    shopOrderIds: [...new Set(ids)],
    reference,
    note: rawNote || null,
    paidTo: { bankName, accountNumberLast4 },
  };
};
