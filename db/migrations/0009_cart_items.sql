-- Server-side cart. Prices are never stored here: they are read from the
-- product at display and checkout time, so the client cannot set them.
CREATE TABLE cart_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  product_id      uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  quantity        integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  selected_color  text,
  selected_size   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- One line per product and option combination (NULL options count as equal).
  CONSTRAINT cart_items_unique_line
    UNIQUE NULLS NOT DISTINCT (user_id, product_id, selected_color, selected_size)
);

CREATE INDEX cart_items_user_id_idx ON cart_items (user_id, created_at);
CREATE INDEX cart_items_product_id_idx ON cart_items (product_id);

CREATE TRIGGER cart_items_set_updated_at
  BEFORE UPDATE ON cart_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
