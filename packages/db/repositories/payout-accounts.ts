import { queryOne, Queryable } from "../index";

/** Payment providers a seller can be paid through (declared once in packages/payments). */
export type { PaymentProviderId as PayoutProviderId } from "@packages/payments/provider";
import type { PaymentProviderId as PayoutProviderId } from "@packages/payments/provider";

/** A seller's verified payout bank account. Never holds the full account number. */
export interface PayoutAccount {
  sellerId: string;
  bankCode: string;
  bankName: string;
  accountName: string;
  accountNumberLast4: string;
  /** The provider holding the seller's settlement account. */
  provider: PayoutProviderId;
  /** The provider's code for it (Paystack: subaccount code); null until connected. */
  providerAccountCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SavePayoutAccountInput {
  sellerId: string;
  bankCode: string;
  bankName: string;
  accountName: string;
  accountNumberLast4: string;
  provider: PayoutProviderId;
  providerAccountCode: string | null;
}

const COLUMNS = `
  seller_id AS "sellerId", bank_code AS "bankCode", bank_name AS "bankName",
  account_name AS "accountName", account_number_last4 AS "accountNumberLast4",
  provider, provider_account_code AS "providerAccountCode",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

export const findPayoutAccount = (sellerId: string, db?: Queryable) =>
  queryOne<PayoutAccount>(
    `SELECT ${COLUMNS} FROM seller_payout_accounts WHERE seller_id = $1`,
    [sellerId],
    db,
  );

/**
 * Creates or replaces the seller's payout account. A known provider account
 * code is kept when the new one is null (and the provider is unchanged), so a
 * failed provider call never disconnects a seller who was already connected.
 */
export const savePayoutAccount = async (input: SavePayoutAccountInput, db?: Queryable) => {
  const row = await queryOne<PayoutAccount>(
    `INSERT INTO seller_payout_accounts
       (seller_id, bank_code, bank_name, account_name, account_number_last4, provider_account_code, provider)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (seller_id) DO UPDATE SET
       bank_code = EXCLUDED.bank_code,
       bank_name = EXCLUDED.bank_name,
       account_name = EXCLUDED.account_name,
       account_number_last4 = EXCLUDED.account_number_last4,
       provider_account_code = CASE
         WHEN EXCLUDED.provider = seller_payout_accounts.provider
           THEN COALESCE(EXCLUDED.provider_account_code, seller_payout_accounts.provider_account_code)
         ELSE EXCLUDED.provider_account_code END,
       provider = EXCLUDED.provider
     RETURNING ${COLUMNS}`,
    [
      input.sellerId,
      input.bankCode,
      input.bankName,
      input.accountName,
      input.accountNumberLast4,
      input.providerAccountCode,
      input.provider,
    ],
    db,
  );
  if (!row) throw new Error("Saving the payout account returned no row");
  return row;
};
