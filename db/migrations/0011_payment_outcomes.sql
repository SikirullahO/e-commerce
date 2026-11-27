-- Why a payment was rejected (e.g. amount mismatch) and whether a payment
-- that succeeded must be refunded because its order had already expired or
-- been cancelled.
ALTER TABLE payments
  ADD COLUMN failure_reason text,
  ADD COLUMN requires_refund boolean NOT NULL DEFAULT false;

CREATE INDEX payments_requires_refund_idx ON payments (created_at) WHERE requires_refund;
