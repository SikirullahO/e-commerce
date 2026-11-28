-- How a payment was split between sellers' Paystack subaccounts and the
-- platform, as sent to Paystack. Null when the whole amount went to the
-- platform. Seller payouts listed under "manual" must be paid out by hand.
ALTER TABLE payments ADD COLUMN split jsonb CHECK (split IS NULL OR jsonb_typeof(split) = 'object');
