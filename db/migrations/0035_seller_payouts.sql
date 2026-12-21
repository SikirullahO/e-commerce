-- Manual seller payouts.
--
-- A seller's share of an online order is either sent by Paystack through the
-- payment split (to their connected subaccount) or held by the platform and
-- paid out by hand (recorded in payments.split -> 'manual', or the whole
-- payment when split is NULL). An admin pays held shares by bank transfer and
-- records it here: one payout per transfer, covering one or more delivered
-- shop orders. A shop order can be paid out only once.
CREATE TABLE seller_payouts (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id             uuid NOT NULL REFERENCES sellers (id) ON DELETE RESTRICT,
  currency              char(3) NOT NULL,
  amount_minor          bigint NOT NULL CHECK (amount_minor > 0),
  -- The bank transfer's reference, so the seller and finance can match it.
  reference             text NOT NULL CHECK (reference = trim(reference) AND length(reference) BETWEEN 1 AND 100),
  note                  text CHECK (note IS NULL OR length(trim(note)) BETWEEN 1 AND 500),
  -- Where the money was sent, as it was then (the seller may change account later).
  bank_name             text NOT NULL,
  account_name          text NOT NULL,
  account_number_last4  text NOT NULL CHECK (account_number_last4 ~ '^[0-9]{4}$'),
  -- The admin who recorded it (no foreign key: admins are deactivated, not deleted,
  -- and the record must outlive any change to them).
  paid_by               uuid NOT NULL,
  paid_by_email         text NOT NULL,
  paid_at               timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX seller_payouts_seller_idx ON seller_payouts (seller_id, paid_at DESC);
CREATE INDEX seller_payouts_paid_at_idx ON seller_payouts (paid_at DESC, id DESC);

CREATE TABLE seller_payout_items (
  -- The primary key makes paying a shop order twice impossible.
  shop_order_id  uuid PRIMARY KEY REFERENCES shop_orders (id) ON DELETE RESTRICT,
  payout_id      uuid NOT NULL REFERENCES seller_payouts (id) ON DELETE RESTRICT,
  amount_minor   bigint NOT NULL CHECK (amount_minor > 0)
);

CREATE INDEX seller_payout_items_payout_idx ON seller_payout_items (payout_id);

-- Money records are never edited or deleted.
CREATE FUNCTION prevent_payout_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'seller payouts cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER seller_payouts_append_only
  BEFORE UPDATE OR DELETE ON seller_payouts
  FOR EACH ROW EXECUTE FUNCTION prevent_payout_changes();
CREATE TRIGGER seller_payouts_no_truncate
  BEFORE TRUNCATE ON seller_payouts
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_payout_changes();
CREATE TRIGGER seller_payout_items_append_only
  BEFORE UPDATE OR DELETE ON seller_payout_items
  FOR EACH ROW EXECUTE FUNCTION prevent_payout_changes();
CREATE TRIGGER seller_payout_items_no_truncate
  BEFORE TRUNCATE ON seller_payout_items
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_payout_changes();

-- At commit, a payout's amount must equal the sum of its shop orders.
CREATE FUNCTION check_seller_payout_total() RETURNS trigger AS $$
DECLARE
  p_id     uuid;
  expected bigint;
  actual   bigint;
BEGIN
  IF TG_TABLE_NAME = 'seller_payouts' THEN
    p_id := NEW.id;
  ELSE
    p_id := NEW.payout_id;
  END IF;
  SELECT amount_minor INTO expected FROM seller_payouts WHERE id = p_id;
  SELECT COALESCE(sum(amount_minor), 0) INTO actual FROM seller_payout_items WHERE payout_id = p_id;
  IF expected IS DISTINCT FROM actual THEN
    RAISE EXCEPTION 'seller payout % is % but its shop orders add up to %', p_id, expected, actual;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER seller_payouts_total_matches
  AFTER INSERT ON seller_payouts DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_seller_payout_total();
CREATE CONSTRAINT TRIGGER seller_payout_items_total_matches
  AFTER INSERT ON seller_payout_items DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_seller_payout_total();

-- The seller is told when money is sent.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'order_confirmed', 'payment_received', 'payment_failed',
  'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered',
  'order_cancelled', 'order_expired',
  'new_order', 'order_cancelled_by_buyer', 'new_review', 'low_stock',
  'seller_verified', 'seller_rejected', 'seller_suspended', 'seller_reinstated',
  'product_taken_down', 'product_restored',
  'payout_sent'));

CREATE FUNCTION notify_seller_payout() RETURNS trigger AS $$
BEGIN
  PERFORM add_notification(NULL, NEW.seller_id, 'payout_sent', 'Payout sent',
    'Ebuy sent ' || NEW.currency || ' ' || to_char(NEW.amount_minor / 100.0, 'FM999,999,999,990.00')
      || ' to your ' || NEW.bank_name || ' account ending ' || NEW.account_number_last4
      || '. Transfer reference: ' || NEW.reference || '.',
    '/dashboard/payments');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER seller_payouts_notify
  AFTER INSERT ON seller_payouts
  FOR EACH ROW EXECUTE FUNCTION notify_seller_payout();
