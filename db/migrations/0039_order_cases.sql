-- Cancellation requests, returns and disputes ("cases") on one shop's part
-- of an order, and the refunds they lead to.
--
-- cancellation: a paid order the shop has not shipped yet. The seller accepts
--   (the shop order is cancelled, stock comes back, the buyer is refunded) or
--   declines with a reason.
-- return:       a delivered order, within the return window. The seller
--   approves (the buyer sends the items back) or declines; once the seller
--   confirms the items arrived, the buyer is refunded for them.
-- dispute:      Ebuy decides. Opened by the buyer when a request was declined,
--   an order did not arrive, or the seller does not answer. An admin refunds
--   the buyer (all or part) or releases the money to the seller.
--
-- While a case is open, the shop order's payout is held.
CREATE TABLE order_cases (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_order_id        uuid NOT NULL REFERENCES shop_orders (id) ON DELETE CASCADE,
  order_id             uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  user_id              uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  shop_id              uuid NOT NULL REFERENCES shops (id) ON DELETE CASCADE,
  kind                 text NOT NULL CHECK (kind IN ('cancellation', 'return', 'dispute')),
  -- requested: waiting for the seller. approved: return accepted, items on
  -- their way back. open: dispute waiting for Ebuy. The rest are final.
  status               text NOT NULL CHECK (status IN (
                         'requested', 'approved', 'open',
                         'accepted', 'declined', 'completed', 'withdrawn', 'resolved')),
  reason               text NOT NULL CHECK (reason ~ '^[a-z_]{1,40}$'),
  details              text NOT NULL CHECK (length(trim(details)) BETWEEN 1 AND 2000),
  -- Returns: which items and how many, [{ "orderItemId": uuid, "quantity": n }].
  items                jsonb CHECK (items IS NULL OR jsonb_typeof(items) = 'array'),
  -- What the buyer gets back if the case goes their way (worked out by the
  -- server); for disputes, set by the admin's decision.
  refund_minor         bigint CHECK (refund_minor IS NULL OR refund_minor >= 0),
  currency             char(3) NOT NULL,
  seller_response      text CHECK (seller_response IS NULL OR length(trim(seller_response)) BETWEEN 1 AND 1000),
  -- A dispute opened about an earlier, declined request.
  escalated_from       uuid REFERENCES order_cases (id) ON DELETE SET NULL,
  -- Disputes: the admin's decision.
  outcome              text CHECK (outcome IS NULL OR outcome IN ('refund_buyer', 'release_to_seller')),
  outcome_note         text CHECK (outcome_note IS NULL OR length(trim(outcome_note)) BETWEEN 1 AND 1000),
  resolved_by          uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz,
  CONSTRAINT order_cases_items_for_returns CHECK ((kind = 'return') = (items IS NOT NULL)),
  CONSTRAINT order_cases_status_fits_kind CHECK (
    (kind = 'cancellation' AND status IN ('requested', 'accepted', 'declined', 'withdrawn'))
    OR (kind = 'return' AND status IN ('requested', 'approved', 'completed', 'declined', 'withdrawn'))
    OR (kind = 'dispute' AND status IN ('open', 'resolved', 'withdrawn'))),
  CONSTRAINT order_cases_closed_when_final CHECK (
    (status IN ('requested', 'approved', 'open')) = (closed_at IS NULL)),
  CONSTRAINT order_cases_outcome_complete CHECK (
    (status = 'resolved') = (outcome IS NOT NULL AND outcome_note IS NOT NULL AND resolved_by IS NOT NULL))
);

-- One open case per shop order at a time.
CREATE UNIQUE INDEX order_cases_one_open ON order_cases (shop_order_id)
  WHERE status IN ('requested', 'approved', 'open');
CREATE INDEX order_cases_user_idx ON order_cases (user_id, created_at DESC);
CREATE INDEX order_cases_shop_idx ON order_cases (shop_id, created_at DESC);
CREATE INDEX order_cases_open_disputes_idx ON order_cases (created_at) WHERE kind = 'dispute' AND status = 'open';

CREATE TRIGGER order_cases_set_updated_at
  BEFORE UPDATE ON order_cases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Messages on a case between the buyer, the seller and (in disputes) Ebuy.
-- Plain text; never edited.
CREATE TABLE order_case_messages (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id     uuid NOT NULL REFERENCES order_cases (id) ON DELETE CASCADE,
  author      text NOT NULL CHECK (author IN ('buyer', 'seller', 'admin')),
  body        text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX order_case_messages_case_idx ON order_case_messages (case_id, id);

CREATE TRIGGER order_case_messages_append_only
  BEFORE UPDATE OR DELETE ON order_case_messages
  FOR EACH ROW WHEN (pg_trigger_depth() < 1)
  EXECUTE FUNCTION prevent_message_changes();

-- Money owed back to a buyer for one shop's part of an online order, from a
-- case. Ebuy refunds it in Paystack and records it here. (Pay-on-delivery
-- buyers paid the seller in cash, so the seller refunds them directly.)
CREATE TABLE order_refunds (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id        uuid NOT NULL UNIQUE REFERENCES order_cases (id) ON DELETE RESTRICT,
  shop_order_id  uuid NOT NULL REFERENCES shop_orders (id) ON DELETE RESTRICT,
  payment_id     uuid NOT NULL REFERENCES payments (id) ON DELETE RESTRICT,
  amount_minor   bigint NOT NULL CHECK (amount_minor > 0),
  currency       char(3) NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  refunded_at    timestamptz,
  refunded_by    uuid,
  refund_note    text CHECK (refund_note IS NULL OR length(trim(refund_note)) BETWEEN 1 AND 500),
  CONSTRAINT order_refunds_recorded_complete
    CHECK ((refunded_at IS NULL) = (refunded_by IS NULL) AND (refunded_at IS NULL) = (refund_note IS NULL))
);

CREATE INDEX order_refunds_owed_idx ON order_refunds (created_at) WHERE refunded_at IS NULL;
CREATE INDEX order_refunds_shop_order_idx ON order_refunds (shop_order_id);

-- Notifications: the other side hears about every step.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'order_confirmed', 'payment_received', 'payment_failed',
  'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered',
  'order_cancelled', 'order_expired',
  'new_order', 'order_cancelled_by_buyer', 'new_review', 'low_stock',
  'seller_verified', 'seller_rejected', 'seller_suspended', 'seller_reinstated',
  'product_taken_down', 'product_restored',
  'payout_sent', 'new_message',
  'case_opened', 'case_updated'));

CREATE FUNCTION notify_order_case() RETURNS trigger AS $$
DECLARE
  o_number text;
  seller   uuid;
  what     text := CASE NEW.kind WHEN 'cancellation' THEN 'Cancellation request'
                                 WHEN 'return' THEN 'Return request' ELSE 'Dispute' END;
  buyer_link  text := '/orders/' || NEW.order_id;
  seller_link text := '/dashboard/requests?case=' || NEW.id;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  SELECT order_number INTO o_number FROM orders WHERE id = NEW.order_id;
  SELECT seller_id INTO seller FROM shops WHERE id = NEW.shop_id;

  IF TG_OP = 'INSERT' THEN
    PERFORM add_notification(NULL, seller, 'case_opened', what || ' for ' || o_number,
      CASE NEW.kind
        WHEN 'dispute' THEN 'The buyer asked Ebuy to step in. Add your side of the story; the payout for this order is on hold.'
        ELSE 'The buyer is waiting for your answer. The payout for this order is on hold until it is settled.'
      END, seller_link);
    RETURN NEW;
  END IF;

  CASE NEW.status
    WHEN 'accepted' THEN
      PERFORM add_notification(NEW.user_id, NULL, 'case_updated', 'Cancellation accepted for ' || o_number,
        'The shop cancelled your order. Any payment for it will be refunded.', buyer_link);
    WHEN 'approved' THEN
      PERFORM add_notification(NEW.user_id, NULL, 'case_updated', 'Return approved for ' || o_number,
        'Send the items back to the shop. You are refunded once they arrive.', buyer_link);
    WHEN 'completed' THEN
      PERFORM add_notification(NEW.user_id, NULL, 'case_updated', 'Return received for ' || o_number,
        'The shop received your return. Your refund is on its way.', buyer_link);
    WHEN 'declined' THEN
      PERFORM add_notification(NEW.user_id, NULL, 'case_updated', what || ' declined for ' || o_number,
        'The shop said: ' || COALESCE(NEW.seller_response, '') || ' You can ask Ebuy to step in.', buyer_link);
    WHEN 'resolved' THEN
      PERFORM add_notification(NEW.user_id, NULL, 'case_updated', 'Dispute decided for ' || o_number,
        CASE NEW.outcome WHEN 'refund_buyer' THEN 'Ebuy decided in your favour: ' ELSE 'Ebuy decided for the shop: ' END
          || NEW.outcome_note, buyer_link);
      PERFORM add_notification(NULL, seller, 'case_updated', 'Dispute decided for ' || o_number,
        CASE NEW.outcome WHEN 'refund_buyer' THEN 'Ebuy decided for the buyer: ' ELSE 'Ebuy decided in your favour: ' END
          || NEW.outcome_note, seller_link);
    WHEN 'withdrawn' THEN
      PERFORM add_notification(NULL, seller, 'case_updated', what || ' withdrawn for ' || o_number,
        'The buyer withdrew it.', seller_link);
    ELSE
      NULL;
  END CASE;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER order_cases_notify
  AFTER INSERT OR UPDATE OF status ON order_cases
  FOR EACH ROW EXECUTE FUNCTION notify_order_case();

-- Admins who decide disputes.
INSERT INTO admin_permissions (code, description)
VALUES ('manage_disputes', 'Decide disputes between buyers and sellers');
INSERT INTO admin_role_permissions (role_id, permission_code)
SELECT id, 'manage_disputes' FROM admin_roles WHERE name = 'Super admin' AND is_builtin;
