-- Seller settings and closing (deleting) a shop.
ALTER TABLE shops
  -- Products at or below this stock count are flagged as running low.
  ADD COLUMN low_stock_threshold integer NOT NULL DEFAULT 10
    CHECK (low_stock_threshold BETWEEN 0 AND 100000),
  -- A closed shop is hidden from buyers at once. The seller can restore it
  -- until restore_until; after that the closure is final and its products
  -- are removed. The row stays because past orders refer to it.
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN restore_until timestamptz,
  ADD CONSTRAINT shops_closing_complete CHECK ((closed_at IS NULL) = (restore_until IS NULL));

-- Finding shops whose restore window has passed.
CREATE INDEX shops_restore_until_idx ON shops (restore_until) WHERE closed_at IS NOT NULL;
