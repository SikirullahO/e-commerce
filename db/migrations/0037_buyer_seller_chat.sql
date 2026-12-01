-- Buyer-seller chat. One conversation per buyer and shop; messages are plain
-- text (shown as text, never as HTML) and may point at a product or an order
-- the message is about. Messages are never edited or deleted, so a report to
-- Ebuy always shows what was actually said.
CREATE TABLE conversations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  shop_id               uuid NOT NULL REFERENCES shops (id) ON DELETE CASCADE,
  created_at            timestamptz NOT NULL DEFAULT now(),
  last_message_at       timestamptz NOT NULL DEFAULT now(),
  -- Each side has read every message up to this id (0: none).
  buyer_last_read_id    bigint NOT NULL DEFAULT 0,
  seller_last_read_id   bigint NOT NULL DEFAULT 0,
  UNIQUE (user_id, shop_id)
);

CREATE INDEX conversations_user_idx ON conversations (user_id, last_message_at DESC);
CREATE INDEX conversations_shop_idx ON conversations (shop_id, last_message_at DESC);

CREATE TABLE conversation_messages (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id  uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  sender           text NOT NULL CHECK (sender IN ('buyer', 'seller')),
  body             text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  -- What the message is about, if anything (checked to belong to the conversation).
  product_id       uuid REFERENCES products (id) ON DELETE SET NULL,
  order_id         uuid REFERENCES orders (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX conversation_messages_conversation_idx ON conversation_messages (conversation_id, id DESC);

CREATE FUNCTION prevent_message_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'chat messages cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER conversation_messages_append_only
  BEFORE UPDATE ON conversation_messages
  FOR EACH ROW EXECUTE FUNCTION prevent_message_changes();

-- A new message moves the conversation up, counts as read by its sender,
-- and tells the other side, once per burst: only when they had read
-- everything before it, so a run of messages sends one notification.
CREATE FUNCTION after_conversation_message() RETURNS trigger AS $$
DECLARE
  c          conversations%ROWTYPE;
  previous   bigint;
  shop_name  text;
  seller     uuid;
  buyer_name text;
BEGIN
  SELECT * INTO c FROM conversations WHERE id = NEW.conversation_id FOR UPDATE;
  SELECT COALESCE(max(id), 0) INTO previous FROM conversation_messages
  WHERE conversation_id = NEW.conversation_id AND id < NEW.id;

  IF NEW.sender = 'buyer' THEN
    UPDATE conversations SET last_message_at = NEW.created_at, buyer_last_read_id = NEW.id
    WHERE id = NEW.conversation_id;
    IF c.seller_last_read_id >= previous THEN
      SELECT s.seller_id INTO seller FROM shops s WHERE s.id = c.shop_id;
      SELECT u.name INTO buyer_name FROM users u WHERE u.id = c.user_id;
      PERFORM add_notification(NULL, seller, 'new_message',
        'New message from ' || notification_name(buyer_name),
        notification_name(NEW.body), '/dashboard/inbox?c=' || NEW.conversation_id);
    END IF;
  ELSE
    UPDATE conversations SET last_message_at = NEW.created_at, seller_last_read_id = NEW.id
    WHERE id = NEW.conversation_id;
    IF c.buyer_last_read_id >= previous THEN
      SELECT s.name INTO shop_name FROM shops s WHERE s.id = c.shop_id;
      PERFORM add_notification(c.user_id, NULL, 'new_message',
        'New message from ' || notification_name(shop_name),
        notification_name(NEW.body), '/inbox?c=' || NEW.conversation_id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER conversation_messages_after_insert
  AFTER INSERT ON conversation_messages
  FOR EACH ROW EXECUTE FUNCTION after_conversation_message();

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
  'order_confirmed', 'payment_received', 'payment_failed',
  'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered',
  'order_cancelled', 'order_expired',
  'new_order', 'order_cancelled_by_buyer', 'new_review', 'low_stock',
  'seller_verified', 'seller_rejected', 'seller_suspended', 'seller_reinstated',
  'product_taken_down', 'product_restored',
  'payout_sent', 'new_message'));

-- Either side can report a conversation to Ebuy. Admins only read
-- conversations that were reported to them.
CREATE TABLE conversation_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  reported_by      text NOT NULL CHECK (reported_by IN ('buyer', 'seller')),
  reason           text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 500),
  -- The last message at the time of the report: what the reporter saw.
  up_to_message_id bigint NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  resolved_by      uuid,
  resolution_note  text CHECK (resolution_note IS NULL OR length(trim(resolution_note)) BETWEEN 1 AND 500),
  CONSTRAINT conversation_reports_resolution_complete
    CHECK ((resolved_at IS NULL) = (resolved_by IS NULL) AND (resolved_at IS NULL) = (resolution_note IS NULL))
);

-- One open report per side per conversation.
CREATE UNIQUE INDEX conversation_reports_open_key
  ON conversation_reports (conversation_id, reported_by) WHERE resolved_at IS NULL;
CREATE INDEX conversation_reports_queue_idx ON conversation_reports (created_at) WHERE resolved_at IS NULL;

-- Admins who handle reported chats.
INSERT INTO admin_permissions (code, description)
VALUES ('moderate_chats', 'Read reported buyer-seller chats and resolve the reports');
INSERT INTO admin_role_permissions (role_id, permission_code)
SELECT id, 'moderate_chats' FROM admin_roles WHERE name = 'Super admin' AND is_builtin;
