-- Buyers following shops. Following twice is a no-op (primary key).
CREATE TABLE shop_followers (
  shop_id     uuid NOT NULL REFERENCES shops (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, user_id)
);

-- A buyer's followed shops, newest first.
CREATE INDEX shop_followers_user_id_idx ON shop_followers (user_id, created_at DESC);

-- The storefront lists shops by category.
CREATE INDEX shops_category_idx ON shops (category);
