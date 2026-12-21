-- The discount code applied at checkout. The code text is kept even if the
-- seller later deletes the discount code.
ALTER TABLE orders
  ADD COLUMN discount_code_id uuid REFERENCES discount_codes (id) ON DELETE SET NULL,
  ADD COLUMN discount_code text;

ALTER TABLE shop_orders
  ADD COLUMN discount_code_id uuid REFERENCES discount_codes (id) ON DELETE SET NULL;

CREATE INDEX orders_discount_code_id_idx ON orders (discount_code_id)
  WHERE discount_code_id IS NOT NULL;
