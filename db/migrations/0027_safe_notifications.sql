-- Notifications must never block the event that causes them, and an order
-- spanning several shops must not send the buyer the same message per shop.

-- Notifications created in one transaction keep the order they were made in.
ALTER TABLE notifications ALTER COLUMN created_at SET DEFAULT clock_timestamp();

-- Writes one notification. Text is shortened to fit; `once_per_link` skips it
-- if the recipient already has this kind of notification for the same link
-- (order-wide messages for multi-shop orders). Any failure is logged as a
-- warning and swallowed, so the order, payment or review still goes through.
CREATE FUNCTION add_notification(
  p_user_id uuid, p_seller_id uuid, p_kind text, p_title text, p_body text, p_link text,
  p_once_per_link boolean DEFAULT false
) RETURNS void AS $$
BEGIN
  IF p_once_per_link AND EXISTS (
    SELECT 1 FROM notifications
    WHERE kind = p_kind AND link IS NOT DISTINCT FROM p_link
      AND user_id IS NOT DISTINCT FROM p_user_id AND seller_id IS NOT DISTINCT FROM p_seller_id
  ) THEN
    RETURN;
  END IF;
  INSERT INTO notifications (user_id, seller_id, kind, title, body, link)
  VALUES (p_user_id, p_seller_id, p_kind,
          left(p_title, 200), left(p_body, 1000), p_link);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notification % not written: %', p_kind, SQLERRM;
END;
$$ LANGUAGE plpgsql;

-- Product titles are shortened inside messages.
CREATE FUNCTION notification_name(p_name text) RETURNS text AS $$
  SELECT CASE WHEN length(p_name) > 80 THEN left(p_name, 79) || '…' ELSE p_name END;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION notify_shop_order_status() RETURNS trigger AS $$
DECLARE
  o          record;
  shop_name  text;
  seller     uuid;
  old_status text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END;
  order_link text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  SELECT id, user_id, order_number, status, payment_method INTO o
  FROM orders WHERE id = NEW.order_id;
  SELECT notification_name(name), seller_id INTO shop_name, seller FROM shops WHERE id = NEW.shop_id;
  order_link := '/orders/' || o.id;

  IF NEW.status = 'processing' THEN
    -- Each seller hears about their own part of the order.
    PERFORM add_notification(NULL, seller, 'new_order', 'New order ' || o.order_number,
      'You have a new order to pack' ||
        CASE WHEN o.payment_method = 'cash_on_delivery' THEN ' (pay on delivery).' ELSE ' (paid online).' END,
      '/dashboard/orders');
    -- The buyer hears once per order, however many shops it spans.
    IF old_status = 'awaiting_payment' THEN
      PERFORM add_notification(o.user_id, NULL, 'payment_received', 'Payment received for ' || o.order_number,
        'Your payment was confirmed and your order is being prepared.', order_link, true);
    ELSE
      PERFORM add_notification(o.user_id, NULL, 'order_confirmed', 'Order confirmed: ' || o.order_number,
        'Your order is being prepared.', order_link, true);
    END IF;

  ELSIF NEW.status IN ('packed', 'shipped', 'out_for_delivery', 'delivered') THEN
    -- Fulfilment is per shop, so each shop's step is its own message.
    PERFORM add_notification(o.user_id, NULL, 'order_' || NEW.status,
      CASE NEW.status
        WHEN 'packed' THEN 'Order ' || o.order_number || ' is packed'
        WHEN 'shipped' THEN 'Order ' || o.order_number || ' has shipped'
        WHEN 'out_for_delivery' THEN 'Order ' || o.order_number || ' is out for delivery'
        ELSE 'Order ' || o.order_number || ' was delivered'
      END,
      CASE NEW.status
        WHEN 'delivered' THEN 'Your items from ' || shop_name || ' were delivered. You can now review them.'
        ELSE 'Your items from ' || shop_name || ' are on their way.'
      END,
      order_link);

  ELSIF NEW.status = 'cancelled' THEN
    IF o.status = 'expired' THEN
      -- Unpaid in time. Sellers never saw this order, so only the buyer hears.
      PERFORM add_notification(o.user_id, NULL, 'order_expired',
        'Order ' || o.order_number || ' was not paid in time',
        'The items were released. You can place the order again from your cart.', order_link, true);
    ELSE
      PERFORM add_notification(o.user_id, NULL, 'order_cancelled',
        'Order ' || o.order_number || ' was cancelled', 'Your order was cancelled.', order_link, true);
      IF old_status IS DISTINCT FROM 'awaiting_payment' THEN
        PERFORM add_notification(NULL, seller, 'order_cancelled_by_buyer',
          'Order ' || o.order_number || ' was cancelled',
          'The buyer cancelled this order. Do not ship it.', '/dashboard/orders');
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION notify_payment_failed() RETURNS trigger AS $$
DECLARE
  o record;
BEGIN
  IF NEW.status IN ('failed', 'abandoned') AND OLD.status = 'initialized' AND NOT NEW.requires_refund
     AND (NEW.failure_reason IS NULL OR NEW.failure_reason NOT LIKE 'initialize:%') THEN
    SELECT id, user_id, order_number INTO o FROM orders WHERE id = NEW.order_id;
    PERFORM add_notification(o.user_id, NULL, 'payment_failed',
      'Payment for ' || o.order_number || ' did not go through',
      'No money was taken. You can try again from the order page before it expires.',
      '/orders/' || o.id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION notify_new_product_review() RETURNS trigger AS $$
DECLARE
  p record;
BEGIN
  SELECT notification_name(pr.title) AS title, s.seller_id INTO p
  FROM products pr JOIN shops s ON s.id = pr.shop_id WHERE pr.id = NEW.product_id;
  PERFORM add_notification(NULL, p.seller_id, 'new_review', 'New ' || NEW.rating || '-star review',
    'A buyer reviewed ' || p.title || '.', '/dashboard/reviews');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION notify_new_shop_review() RETURNS trigger AS $$
DECLARE
  seller uuid;
BEGIN
  SELECT seller_id INTO seller FROM shops WHERE id = NEW.shop_id;
  PERFORM add_notification(NULL, seller, 'new_review', 'New ' || NEW.rating || '-star review',
    'A buyer reviewed your shop.', '/dashboard/reviews');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION notify_low_stock() RETURNS trigger AS $$
DECLARE
  s record;
  name text := notification_name(NEW.title);
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.stock >= OLD.stock THEN
    RETURN NEW;
  END IF;
  SELECT seller_id, low_stock_threshold INTO s FROM shops WHERE id = NEW.shop_id;

  IF NEW.stock = 0 THEN
    PERFORM add_notification(NULL, s.seller_id, 'low_stock', name || ' is out of stock',
      'Buyers can no longer order it until you restock.', '/dashboard/all-products');
  ELSIF OLD.stock > s.low_stock_threshold AND NEW.stock <= s.low_stock_threshold THEN
    PERFORM add_notification(NULL, s.seller_id, 'low_stock', name || ' is running low',
      'Only ' || NEW.stock || ' left. Restock soon so buyers can keep ordering.', '/dashboard/all-products');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
