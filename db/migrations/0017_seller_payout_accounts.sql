-- The bank account a seller is paid into, verified with Paystack. Only the
-- last four digits of the account number are kept; Paystack holds the full
-- number on the subaccount it creates for the seller.
CREATE TABLE seller_payout_accounts (
  seller_id                 uuid PRIMARY KEY REFERENCES sellers (id) ON DELETE CASCADE,
  bank_code                 text NOT NULL CHECK (length(bank_code) BETWEEN 1 AND 20),
  bank_name                 text NOT NULL CHECK (length(trim(bank_name)) > 0),
  account_name              text NOT NULL CHECK (length(trim(account_name)) > 0),
  account_number_last4      text NOT NULL CHECK (account_number_last4 ~ '^[0-9]{4}$'),
  -- Set once Paystack has created the seller's subaccount; payouts need it.
  paystack_subaccount_code  text UNIQUE,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER seller_payout_accounts_set_updated_at
  BEFORE UPDATE ON seller_payout_accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
