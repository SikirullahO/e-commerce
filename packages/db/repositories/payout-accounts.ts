import { queryOne, Queryable } from "../index";

/** A seller's verified payout bank account. Never holds the full account number. */
export interface PayoutAccount {
  sellerId: string;
  bankCode: string;
  bankName: string;
  accountName: string;
  accountNumberLast4: string;
  /** Null until Paystack has created the seller's subaccount. */
  paystackSubaccountCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SavePayoutAccountInput {
  sellerId: string;
  bankCode: string;
  bankName: string;
  accountName: string;
  accountNumberLast4: string;
  paystackSubaccountCode: string | null;
}

const COLUMNS = `
  seller_id AS "sellerId", bank_code AS "bankCode", bank_name AS "bankName",
  account_name AS "accountName", account_number_last4 AS "accountNumberLast4",
  paystack_subaccount_code AS "paystackSubaccountCode",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

export const findPayoutAccount = (sellerId: string, db?: Queryable) =>
  queryOne<PayoutAccount>(
    `SELECT ${COLUMNS} FROM seller_payout_accounts WHERE seller_id = $1`,
    [sellerId],
    db,
  );

/**
 * Creates or replaces the seller's payout account. A known subaccount code
 * is kept when the new one is null, so a failed Paystack call never
 * disconnects a seller who was already connected.
 */
export const savePayoutAccount = async (input: SavePayoutAccountInput, db?: Queryable) => {
  const row = await queryOne<PayoutAccount>(
    `INSERT INTO seller_payout_accounts
       (seller_id, bank_code, bank_name, account_name, account_number_last4, paystack_subaccount_code)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (seller_id) DO UPDATE SET
       bank_code = EXCLUDED.bank_code,
       bank_name = EXCLUDED.bank_name,
       account_name = EXCLUDED.account_name,
       account_number_last4 = EXCLUDED.account_number_last4,
       paystack_subaccount_code = COALESCE(EXCLUDED.paystack_subaccount_code,
                                           seller_payout_accounts.paystack_subaccount_code)
     RETURNING ${COLUMNS}`,
    [
      input.sellerId,
      input.bankCode,
      input.bankName,
      input.accountName,
      input.accountNumberLast4,
      input.paystackSubaccountCode,
    ],
    db,
  );
  if (!row) throw new Error("Saving the payout account returned no row");
  return row;
};
