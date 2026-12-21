-- Seller verification and suspension.
--
-- A new seller's shop and products stay hidden from buyers until an admin
-- verifies the seller. A rejected seller sees the reason, fixes their details
-- and asks for another review (back to pending). A suspended seller is hidden
-- from buyers whatever their verification, but can still sign in and deliver
-- the orders they already have.
ALTER TABLE sellers
  ADD COLUMN verification_status text NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  -- Why the seller was last rejected; kept while they are reviewed again.
  ADD COLUMN verification_note text
    CHECK (verification_note IS NULL OR length(trim(verification_note)) BETWEEN 1 AND 500),
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN suspension_reason text
    CHECK (suspension_reason IS NULL OR length(trim(suspension_reason)) BETWEEN 1 AND 500),
  ADD CONSTRAINT sellers_rejection_has_reason
    CHECK (verification_status <> 'rejected' OR verification_note IS NOT NULL),
  ADD CONSTRAINT sellers_verified_has_time
    CHECK ((verification_status = 'verified') = (verified_at IS NOT NULL)),
  ADD CONSTRAINT sellers_suspension_complete
    CHECK ((suspended_at IS NULL) = (suspension_reason IS NULL));

-- Sellers already trading keep trading.
UPDATE sellers SET verification_status = 'verified', verified_at = now();

-- The admin review queue, oldest first.
CREATE INDEX sellers_pending_review_idx ON sellers (created_at)
  WHERE verification_status = 'pending' AND suspended_at IS NULL;

-- Sellers are told about each decision in their notifications.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'order_confirmed', 'payment_received', 'payment_failed',
  'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered',
  'order_cancelled', 'order_expired',
  'new_order', 'order_cancelled_by_buyer', 'new_review', 'low_stock',
  'seller_verified', 'seller_rejected', 'seller_suspended', 'seller_reinstated'));

CREATE FUNCTION notify_seller_account() RETURNS trigger AS $$
BEGIN
  IF NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
    IF NEW.verification_status = 'verified' THEN
      PERFORM add_notification(NULL, NEW.id, 'seller_verified', 'Your shop is approved',
        'Ebuy has verified your shop. Buyers can now see your shop and products.', '/dashboard');
    ELSIF NEW.verification_status = 'rejected' THEN
      PERFORM add_notification(NULL, NEW.id, 'seller_rejected', 'Your shop needs changes',
        'Ebuy could not verify your shop yet: ' || NEW.verification_note
          || ' Update your details, then ask for another review.', '/dashboard');
    END IF;
  END IF;
  IF OLD.suspended_at IS NULL AND NEW.suspended_at IS NOT NULL THEN
    PERFORM add_notification(NULL, NEW.id, 'seller_suspended', 'Your shop is suspended',
      'Buyers cannot see your shop or products. Reason: ' || NEW.suspension_reason
        || ' Please keep delivering the orders you already have.', '/dashboard');
  ELSIF OLD.suspended_at IS NOT NULL AND NEW.suspended_at IS NULL THEN
    PERFORM add_notification(NULL, NEW.id, 'seller_reinstated', 'Your shop is active again',
      'Ebuy has lifted the suspension on your shop.', '/dashboard');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER sellers_notify_account
  AFTER UPDATE OF verification_status, suspended_at ON sellers
  FOR EACH ROW EXECUTE FUNCTION notify_seller_account();
