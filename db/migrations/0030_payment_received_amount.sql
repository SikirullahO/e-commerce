-- What Paystack actually received, when it differs from what was charged
-- (an amount mismatch). The refund owed is this amount, not the order total.
ALTER TABLE payments
  ADD COLUMN received_amount_minor bigint CHECK (received_amount_minor IS NULL OR received_amount_minor >= 0),
  ADD COLUMN received_currency char(3),
  ADD CONSTRAINT payments_received_complete
    CHECK ((received_amount_minor IS NULL) = (received_currency IS NULL));

-- Admins search orders by the start of the order number (EB-000123).
CREATE INDEX orders_order_number_prefix_idx ON orders (order_number text_pattern_ops);
