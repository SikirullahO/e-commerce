import { ValidationError } from "@packages/error-handler";

const BANK_CODE_PATTERN = /^[0-9A-Za-z]{1,20}$/;
// Nigerian (NUBAN) account numbers are exactly ten digits.
const ACCOUNT_NUMBER_PATTERN = /^\d{10}$/;

export interface PayoutAccountRequest {
  bankCode: string;
  accountNumber: string;
}

/** Validates the bank account a seller submits for payouts. */
export const parsePayoutAccountInput = (body: unknown): PayoutAccountRequest => {
  const input = (body ?? {}) as Record<string, unknown>;
  const bankCode = typeof input.bankCode === "string" ? input.bankCode.trim() : "";
  if (!BANK_CODE_PATTERN.test(bankCode)) {
    throw new ValidationError("Choose your bank.");
  }
  const accountNumber =
    typeof input.accountNumber === "string" ? input.accountNumber.replace(/\s/g, "") : "";
  if (!ACCOUNT_NUMBER_PATTERN.test(accountNumber)) {
    throw new ValidationError("Enter your 10-digit account number.");
  }
  return { bankCode, accountNumber };
};

/**
 * The platform's share of each split payment for Paystack, as a percentage,
 * from PLATFORM_COMMISSION_BPS (500 basis points = 5%).
 */
export const platformPercentage = (raw: string | undefined): number => {
  if (raw === undefined || raw === "") return 0;
  const bps = Number(raw);
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
    throw new Error("PLATFORM_COMMISSION_BPS must be a whole number between 0 and 10000");
  }
  return bps / 100;
};
