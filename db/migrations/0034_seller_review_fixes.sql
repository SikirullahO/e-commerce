-- Fixes to seller verification (0031).
--
-- 0031 marked every existing seller verified, including sign-ups that never
-- opened a shop; their future shop would then skip review. Those sellers go
-- back to pending, unless an admin verified them since (audit entry).
UPDATE sellers SET verification_status = 'pending', verified_at = NULL
WHERE verification_status = 'verified'
  AND NOT EXISTS (SELECT 1 FROM shops WHERE shops.seller_id = sellers.id)
  AND NOT EXISTS (SELECT 1 FROM admin_audit_events e
                  WHERE e.action = 'seller.verified' AND e.target_id = sellers.id::text);

-- The "approved" message no longer promises buyers can see a shop that is
-- still hidden by a suspension or because the seller closed it.
CREATE OR REPLACE FUNCTION notify_seller_account() RETURNS trigger AS $$
DECLARE
  shop_closed boolean;
BEGIN
  IF NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
    IF NEW.verification_status = 'verified' THEN
      SELECT closed_at IS NOT NULL INTO shop_closed FROM shops WHERE seller_id = NEW.id;
      PERFORM add_notification(NULL, NEW.id, 'seller_verified', 'Your shop is approved',
        CASE
          WHEN NEW.suspended_at IS NOT NULL THEN
            'Ebuy has verified your shop. It stays hidden from buyers while your shop is suspended.'
          WHEN shop_closed THEN
            'Ebuy has verified your shop. Restore your shop to let buyers see it.'
          ELSE 'Ebuy has verified your shop. Buyers can now see your shop and products.'
        END, '/dashboard');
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
