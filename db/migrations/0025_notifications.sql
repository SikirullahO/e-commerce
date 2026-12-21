-- In-app notifications for buyers and sellers. They are written by triggers
-- in the same transaction as the event they describe (order status changes,
-- payment failures, new reviews, low stock), so every code path produces
-- them and a rolled-back change never leaves a notification behind.
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Exactly one recipient: a buyer or a seller.
  user_id     uuid REFERENCES users (id) ON DELETE CASCADE,
  seller_id   uuid REFERENCES sellers (id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN (
                'order_confirmed', 'payment_received', 'payment_failed',
                'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered',
                'order_cancelled', 'order_expired',
                'new_order', 'order_cancelled_by_buyer', 'new_review', 'low_stock')),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  -- A path inside the app the notification opens; never an outside address.
  link        text CHECK (link IS NULL OR link ~ '^/[A-Za-z0-9]'),
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_one_recipient CHECK ((user_id IS NULL) <> (seller_id IS NULL))
);

CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX notifications_seller_idx ON notifications (seller_id, created_at DESC) WHERE seller_id IS NOT NULL;
CREATE INDEX notifications_unread_user_idx ON notifications (user_id) WHERE read_at IS NULL AND user_id IS NOT NULL;
CREATE INDEX notifications_unread_seller_idx ON notifications (seller_id) WHERE read_at IS NULL AND seller_id IS NOT NULL;
-- Daily removal of old notifications.
CREATE INDEX notifications_created_idx ON notifications (created_at);

-- ------------------------------------------------------------------ orders

-- Called for each shop order whose status is set (on insert or change).
CREATE FUNCTION notify_shop_order_status() RETURNS trigger AS $$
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
  SELECT name, seller_id INTO shop_name, seller FROM shops WHERE id = NEW.shop_id;
  order_link := '/orders/' || o.id;

  IF NEW.status = 'processing' THEN
    -- A new order the seller must pack: placed with pay on delivery, or just paid.
    INSERT INTO notifications (seller_id, kind, title, body, link)
    VALUES (seller, 'new_order', 'New order ' || o.order_number,
            'You have a new order to pack' ||
              CASE WHEN o.payment_method = 'cash_on_delivery' THEN ' (pay on delivery).' ELSE ' (paid online).' END,
            '/dashboard/orders');
    INSERT INTO notifications (user_id, kind, title, body, link)
    VALUES (o.user_id,
            CASE WHEN old_status = 'awaiting_payment' THEN 'payment_received' ELSE 'order_confirmed' END,
            CASE WHEN old_status = 'awaiting_payment' THEN 'Payment received for ' ELSE 'Order confirmed: ' END
              || o.order_number,
            shop_name || ' is preparing your order.',
            order_link);

  ELSIF NEW.status IN ('packed', 'shipped', 'out_for_delivery', 'delivered') THEN
    INSERT INTO notifications (user_id, kind, title, body, link)
    VALUES (o.user_id, 'order_' || NEW.status,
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
      -- Unpaid in time. The seller never saw this order, so only the buyer hears.
      INSERT INTO notifications (user_id, kind, title, body, link)
      VALUES (o.user_id, 'order_expired', 'Order ' || o.order_number || ' was not paid in time',
              'The items were released. You can place the order again from your cart.', order_link);
    ELSE
      INSERT INTO notifications (user_id, kind, title, body, link)
      VALUES (o.user_id, 'order_cancelled', 'Order ' || o.order_number || ' was cancelled',
              'Your order from ' || shop_name || ' was cancelled.', order_link);
      IF old_status IS DISTINCT FROM 'awaiting_payment' THEN
        INSERT INTO notifications (seller_id, kind, title, body, link)
        VALUES (seller, 'order_cancelled_by_buyer', 'Order ' || o.order_number || ' was cancelled',
                'The buyer cancelled this order. Do not ship it.', '/dashboard/orders');
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER shop_orders_notify
  AFTER INSERT OR UPDATE OF status ON shop_orders
  FOR EACH ROW EXECUTE FUNCTION notify_shop_order_status();

-- ---------------------------------------------------------------- payments

-- A payment attempt that failed or was abandoned (not one owed back as a refund).
CREATE FUNCTION notify_payment_failed() RETURNS trigger AS $$
DECLARE
  o record;
BEGIN
  IF NEW.status IN ('failed', 'abandoned') AND OLD.status = 'initialized' AND NOT NEW.requires_refund
     AND (NEW.failure_reason IS NULL OR NEW.failure_reason NOT LIKE 'initialize:%') THEN
    SELECT id, user_id, order_number INTO o FROM orders WHERE id = NEW.order_id;
    INSERT INTO notifications (user_id, kind, title, body, link)
    VALUES (o.user_id, 'payment_failed', 'Payment for ' || o.order_number || ' did not go through',
            'No money was taken. You can try again from the order page before it expires.',
            '/orders/' || o.id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER payments_notify_failed
  AFTER UPDATE OF status ON payments
  FOR EACH ROW EXECUTE FUNCTION notify_payment_failed();

-- ----------------------------------------------------------------- reviews

-- New reviews only; editing a review does not notify again.
CREATE FUNCTION notify_new_product_review() RETURNS trigger AS $$
DECLARE
  p record;
BEGIN
  SELECT pr.title, s.seller_id INTO p
  FROM products pr JOIN shops s ON s.id = pr.shop_id WHERE pr.id = NEW.product_id;
  INSERT INTO notifications (seller_id, kind, title, body, link)
  VALUES (p.seller_id, 'new_review', 'New ' || NEW.rating || '-star review',
          'A buyer reviewed ' || p.title || '.', '/dashboard/reviews');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER product_reviews_notify
  AFTER INSERT ON product_reviews
  FOR EACH ROW EXECUTE FUNCTION notify_new_product_review();

CREATE FUNCTION notify_new_shop_review() RETURNS trigger AS $$
BEGIN
  INSERT INTO notifications (seller_id, kind, title, body, link)
  SELECT s.seller_id, 'new_review', 'New ' || NEW.rating || '-star review',
         'A buyer reviewed your shop.', '/dashboard/reviews'
  FROM shops s WHERE s.id = NEW.shop_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER shop_reviews_notify
  AFTER INSERT ON shop_reviews
  FOR EACH ROW EXECUTE FUNCTION notify_new_shop_review();

-- -------------------------------------------------------------- low stock

-- When stock drops to or below the shop's threshold (once per crossing).
CREATE FUNCTION notify_low_stock() RETURNS trigger AS $$
DECLARE
  s record;
BEGIN
  SELECT seller_id, low_stock_threshold INTO s FROM shops WHERE id = NEW.shop_id;
  IF OLD.stock > s.low_stock_threshold AND NEW.stock <= s.low_stock_threshold
     AND NEW.deleted_at IS NULL THEN
    INSERT INTO notifications (seller_id, kind, title, body, link)
    VALUES (s.seller_id, 'low_stock',
            CASE WHEN NEW.stock = 0 THEN NEW.title || ' is out of stock'
                 ELSE NEW.title || ' is running low' END,
            CASE WHEN NEW.stock = 0 THEN 'Buyers can no longer order it until you restock.'
                 ELSE 'Only ' || NEW.stock || ' left. Restock soon so buyers can keep ordering.' END,
            '/dashboard/all-products');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER products_notify_low_stock
  AFTER UPDATE OF stock ON products
  FOR EACH ROW EXECUTE FUNCTION notify_low_stock();
