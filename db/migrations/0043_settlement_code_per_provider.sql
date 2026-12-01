-- Settlement account codes are unique within each provider, not across them
-- (two providers may issue the same code). When adding a provider, also add
-- it to the CHECK constraints on payments.provider and
-- seller_payout_accounts.provider, and to packages/payments.
ALTER TABLE seller_payout_accounts DROP CONSTRAINT seller_payout_accounts_provider_account_code_key;
ALTER TABLE seller_payout_accounts
  ADD CONSTRAINT seller_payout_accounts_provider_account_code_key UNIQUE (provider, provider_account_code);
