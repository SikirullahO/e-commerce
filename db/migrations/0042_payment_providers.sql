-- Payment providers behind one interface (Paystack first).
--
-- A seller's payout account now records which provider holds their settlement
-- account and that provider's code for it (Paystack: the subaccount code), so
-- another provider can be added without another column per provider.
ALTER TABLE seller_payout_accounts RENAME COLUMN paystack_subaccount_code TO provider_account_code;
ALTER TABLE seller_payout_accounts
  ADD COLUMN provider text NOT NULL DEFAULT 'paystack' CHECK (provider IN ('paystack'));
ALTER TABLE seller_payout_accounts RENAME CONSTRAINT seller_payout_accounts_paystack_subaccount_code_key
  TO seller_payout_accounts_provider_account_code_key;

COMMENT ON COLUMN seller_payout_accounts.provider_account_code IS
  'The provider''s code for the seller''s settlement account (Paystack: subaccount code); set once connected.';
COMMENT ON COLUMN payments.provider IS 'The payment provider that handled this attempt.';
