-- Also tell the seller when a product runs out, even if it was already below
-- the low-stock threshold (the first warning only fires when crossing it).
CREATE OR REPLACE FUNCTION notify_low_stock() RETURNS trigger AS $$
DECLARE
  s record;
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.stock >= OLD.stock THEN
    RETURN NEW;
  END IF;
  SELECT seller_id, low_stock_threshold INTO s FROM shops WHERE id = NEW.shop_id;

  IF NEW.stock = 0 THEN
    INSERT INTO notifications (seller_id, kind, title, body, link)
    VALUES (s.seller_id, 'low_stock', NEW.title || ' is out of stock',
            'Buyers can no longer order it until you restock.', '/dashboard/all-products');
  ELSIF OLD.stock > s.low_stock_threshold AND NEW.stock <= s.low_stock_threshold THEN
    INSERT INTO notifications (seller_id, kind, title, body, link)
    VALUES (s.seller_id, 'low_stock', NEW.title || ' is running low',
            'Only ' || NEW.stock || ' left. Restock soon so buyers can keep ordering.',
            '/dashboard/all-products');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
