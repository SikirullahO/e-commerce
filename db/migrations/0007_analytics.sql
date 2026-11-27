-- Latest profile seen for each buyer.
CREATE TABLE user_analytics (
  user_id          uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  country          text,
  city             text,
  device           text,
  last_visited_at  timestamptz NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER user_analytics_set_updated_at
  BEFORE UPDATE ON user_analytics
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Recent buyer interactions used for recommendations. Rows are appended
-- (no read-modify-write), and older rows beyond a per-user cap are pruned.
CREATE TABLE user_actions (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  action       text NOT NULL CHECK (action IN (
                 'product_view', 'add_to_cart', 'remove_from_cart',
                 'add_to_wishlist', 'remove_from_wishlist', 'purchase')),
  product_id   uuid REFERENCES products (id) ON DELETE CASCADE,
  shop_id      uuid REFERENCES shops (id) ON DELETE CASCADE,
  occurred_at  timestamptz NOT NULL
);

CREATE INDEX user_actions_user_recent_idx ON user_actions (user_id, occurred_at DESC);
CREATE INDEX user_actions_product_idx ON user_actions (product_id, action);

-- Aggregate counters per product. Counters can never go negative.
CREATE TABLE product_analytics (
  product_id      uuid PRIMARY KEY REFERENCES products (id) ON DELETE CASCADE,
  shop_id         uuid REFERENCES shops (id) ON DELETE CASCADE,
  views           bigint NOT NULL DEFAULT 0 CHECK (views >= 0),
  cart_adds       bigint NOT NULL DEFAULT 0 CHECK (cart_adds >= 0),
  wishlist_adds   bigint NOT NULL DEFAULT 0 CHECK (wishlist_adds >= 0),
  purchases       bigint NOT NULL DEFAULT 0 CHECK (purchases >= 0),
  last_viewed_at  timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX product_analytics_shop_id_idx ON product_analytics (shop_id);

CREATE TRIGGER product_analytics_set_updated_at
  BEFORE UPDATE ON product_analytics
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Idempotency record for consumed Kafka events. Inserted in the same
-- transaction as the analytics updates, so an event is applied exactly once
-- even if Kafka redelivers it.
CREATE TABLE processed_events (
  event_id      text PRIMARY KEY,
  processed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX processed_events_processed_at_idx ON processed_events (processed_at);
