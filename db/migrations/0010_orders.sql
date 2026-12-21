-- Human-friendly order numbers (EB-000001, ...).
CREATE SEQUENCE order_number_seq START 1;

-- One order per checkout. Amounts are integer minor units of `currency`.
CREATE TABLE orders (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number       text NOT NULL UNIQUE
                     DEFAULT 'EB-' || lpad(nextval('order_number_seq')::text, 6, '0'),
  user_id            uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  -- Client-supplied key: repeated submissions of the same checkout return
  -- the existing order instead of creating another.
  idempotency_key    text NOT NULL,
  status             text NOT NULL CHECK (status IN (
                       'pending_payment', 'confirmed', 'paid',
                       'cancelled', 'expired')),
  payment_method     text NOT NULL CHECK (payment_method IN ('online', 'cash_on_delivery')),
  currency           char(3) NOT NULL,
  subtotal_minor     bigint NOT NULL CHECK (subtotal_minor >= 0),
  shipping_minor     bigint NOT NULL DEFAULT 0 CHECK (shipping_minor >= 0),
  discount_minor     bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor        bigint NOT NULL CHECK (total_minor >= 0),
  -- Copy of the address at checkout; later edits to the address book do not
  -- change where an order ships.
  shipping_address   jsonb NOT NULL CHECK (jsonb_typeof(shipping_address) = 'object'),
  -- Stock is reserved until this time for unpaid online orders.
  reserved_until     timestamptz,
  paid_at            timestamptz,
  cancelled_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  CONSTRAINT orders_total_matches CHECK (
    total_minor = subtotal_minor + shipping_minor - discount_minor
  ),
  CONSTRAINT orders_paid_has_time CHECK (status <> 'paid' OR paid_at IS NOT NULL)
);

CREATE INDEX orders_user_id_idx ON orders (user_id, created_at DESC);
CREATE INDEX orders_reservation_expiry_idx ON orders (reserved_until)
  WHERE status = 'pending_payment';

CREATE TRIGGER orders_set_updated_at
  BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The part of an order fulfilled by one shop.
CREATE TABLE shop_orders (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id             uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  shop_id              uuid NOT NULL REFERENCES shops (id) ON DELETE RESTRICT,
  status               text NOT NULL CHECK (status IN (
                         'awaiting_payment', 'processing', 'shipped',
                         'delivered', 'cancelled')),
  subtotal_minor       bigint NOT NULL CHECK (subtotal_minor >= 0),
  shipping_minor       bigint NOT NULL DEFAULT 0 CHECK (shipping_minor >= 0),
  discount_minor       bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor          bigint NOT NULL CHECK (total_minor >= 0),
  -- Platform commission in basis points (1/100 of a percent) at checkout.
  commission_bps       integer NOT NULL CHECK (commission_bps BETWEEN 0 AND 10000),
  commission_minor     bigint NOT NULL CHECK (commission_minor >= 0),
  seller_payout_minor  bigint NOT NULL CHECK (seller_payout_minor >= 0),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, shop_id),
  CONSTRAINT shop_orders_total_matches CHECK (
    total_minor = subtotal_minor + shipping_minor - discount_minor
  ),
  CONSTRAINT shop_orders_payout_matches CHECK (
    seller_payout_minor = total_minor - commission_minor
  )
);

CREATE INDEX shop_orders_shop_id_idx ON shop_orders (shop_id, created_at DESC);

CREATE TRIGGER shop_orders_set_updated_at
  BEFORE UPDATE ON shop_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Purchased lines with the product details frozen at checkout.
CREATE TABLE order_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_order_id     uuid NOT NULL REFERENCES shop_orders (id) ON DELETE CASCADE,
  -- Kept as NULL if the product is later purged.
  product_id        uuid REFERENCES products (id) ON DELETE SET NULL,
  title             text NOT NULL,
  slug              text NOT NULL,
  image_url         text,
  selected_color    text,
  selected_size     text,
  unit_price_minor  bigint NOT NULL CHECK (unit_price_minor > 0),
  quantity          integer NOT NULL CHECK (quantity > 0),
  line_total_minor  bigint NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_items_total_matches CHECK (line_total_minor = unit_price_minor * quantity)
);

CREATE INDEX order_items_shop_order_id_idx ON order_items (shop_order_id);
CREATE INDEX order_items_product_id_idx ON order_items (product_id);

-- Payment attempts. Only the provider (webhook or verification API) can mark
-- a payment as succeeded; the amount and currency must match the order.
CREATE TABLE payments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  provider          text NOT NULL CHECK (provider IN ('paystack')),
  reference         text NOT NULL UNIQUE,
  amount_minor      bigint NOT NULL CHECK (amount_minor > 0),
  currency          char(3) NOT NULL,
  status            text NOT NULL CHECK (status IN (
                      'initialized', 'succeeded', 'failed', 'abandoned')),
  authorization_url text,
  provider_payload  jsonb,
  verified_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payments_order_id_idx ON payments (order_id);
-- An order can be paid only once.
CREATE UNIQUE INDEX payments_one_success_per_order_idx
  ON payments (order_id) WHERE status = 'succeeded';

CREATE TRIGGER payments_set_updated_at
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
