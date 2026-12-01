-- Follow-ups to order cases (0039, 0040).

-- A shop order cancelled through a cancellation request or a dispute is
-- announced by the case notifications, not as "the buyer cancelled this order".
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
    -- Cancelled through a request or dispute: the case's own messages tell
    -- both sides (and say it was the shop's or Ebuy's decision).
    IF EXISTS (SELECT 1 FROM order_cases oc WHERE oc.shop_order_id = NEW.id
               AND oc.status IN ('requested', 'open')) THEN
      RETURN NEW;
    END IF;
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
