-- Who settled a refund that was owed, when, and the provider or bank
-- reference for it.
ALTER TABLE payments
  ADD COLUMN refunded_at timestamptz,
  ADD COLUMN refunded_by uuid REFERENCES admins (id) ON DELETE SET NULL,
  ADD COLUMN refund_note text,
  ADD CONSTRAINT payments_refund_only_when_owed
    CHECK (refunded_at IS NULL OR requires_refund);

DROP INDEX payments_requires_refund_idx;
CREATE INDEX payments_refund_queue_idx ON payments (created_at)
  WHERE requires_refund AND refunded_at IS NULL;
