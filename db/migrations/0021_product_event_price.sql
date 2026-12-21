-- Event (limited-time offer) price. It applies only while the offer window
-- (starting_date .. ending_date) is open; otherwise sale_price_minor does.
ALTER TABLE products
  ADD COLUMN offer_price_minor bigint CHECK (offer_price_minor > 0),
  ADD CONSTRAINT products_offer_price_has_window
    CHECK (offer_price_minor IS NULL OR starting_date IS NOT NULL);

-- Listing a shop's events.
CREATE INDEX products_shop_events_idx ON products (shop_id, ending_date DESC)
  WHERE starting_date IS NOT NULL AND deleted_at IS NULL;
