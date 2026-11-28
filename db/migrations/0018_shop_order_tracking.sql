-- Finer fulfilment steps for order tracking:
-- processing -> packed -> shipped -> out_for_delivery -> delivered.
ALTER TABLE shop_orders DROP CONSTRAINT shop_orders_status_check;
ALTER TABLE shop_orders ADD CONSTRAINT shop_orders_status_check CHECK (status IN (
  'awaiting_payment', 'processing', 'packed', 'shipped',
  'out_for_delivery', 'delivered', 'cancelled'));

-- When each shop order reached each status, for the buyer's timeline.
-- Written by a trigger so every code path that changes a status is recorded.
CREATE TABLE shop_order_status_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_order_id  uuid NOT NULL REFERENCES shop_orders (id) ON DELETE CASCADE,
  status         text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX shop_order_status_events_order_idx
  ON shop_order_status_events (shop_order_id, created_at);

CREATE FUNCTION record_shop_order_status() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO shop_order_status_events (shop_order_id, status)
    VALUES (NEW.id, NEW.status);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER shop_orders_record_status
  AFTER INSERT OR UPDATE OF status ON shop_orders
  FOR EACH ROW EXECUTE FUNCTION record_shop_order_status();

-- Existing orders: only the current status and its time (the last update)
-- are known; earlier steps have no recorded time.
INSERT INTO shop_order_status_events (shop_order_id, status, created_at)
SELECT id, status, updated_at FROM shop_orders;
