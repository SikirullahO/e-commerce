-- Product moderation: an admin takes a listing down with a reason the seller
-- reads. A taken-down product is hidden from buyers whatever the seller does
-- (publishing, deleting and restoring it) until an admin restores it.
ALTER TABLE products
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN removal_reason text
    CHECK (removal_reason IS NULL OR length(trim(removal_reason)) BETWEEN 1 AND 500),
  ADD CONSTRAINT products_removal_complete CHECK ((removed_at IS NULL) = (removal_reason IS NULL));

-- The admin "taken down" list, newest first.
CREATE INDEX products_removed_idx ON products (removed_at DESC) WHERE removed_at IS NOT NULL;

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'order_confirmed', 'payment_received', 'payment_failed',
  'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered',
  'order_cancelled', 'order_expired',
  'new_order', 'order_cancelled_by_buyer', 'new_review', 'low_stock',
  'seller_verified', 'seller_rejected', 'seller_suspended', 'seller_reinstated',
  'product_taken_down', 'product_restored'));

CREATE FUNCTION notify_product_moderation() RETURNS trigger AS $$
DECLARE
  seller uuid;
BEGIN
  IF (OLD.removed_at IS NULL) = (NEW.removed_at IS NULL) THEN
    RETURN NEW;
  END IF;
  SELECT seller_id INTO seller FROM shops WHERE id = NEW.shop_id;
  IF NEW.removed_at IS NOT NULL THEN
    PERFORM add_notification(NULL, seller, 'product_taken_down',
      'Product taken down: ' || notification_name(NEW.title),
      'Ebuy has hidden this product from buyers. Reason: ' || NEW.removal_reason,
      '/dashboard/all-products');
  ELSE
    PERFORM add_notification(NULL, seller, 'product_restored',
      'Product restored: ' || notification_name(NEW.title),
      'Ebuy has lifted the takedown. Buyers can see this product again if it is published.',
      '/dashboard/all-products');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER products_notify_moderation
  AFTER UPDATE OF removed_at ON products
  FOR EACH ROW EXECUTE FUNCTION notify_product_moderation();
