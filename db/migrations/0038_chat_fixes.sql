-- Fixes to buyer-seller chat (0037).

-- Messages stay unchanged, but the database may still clear a message's link
-- to a product or order that is removed (ON DELETE SET NULL), e.g. when
-- deleted products are purged. Deleting messages one by one is refused;
-- deleting a whole conversation (or the account that owns it) still removes
-- its messages through the cascade.
CREATE OR REPLACE FUNCTION prevent_message_changes() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.id = OLD.id AND NEW.conversation_id = OLD.conversation_id
     AND NEW.sender = OLD.sender AND NEW.body = OLD.body AND NEW.created_at = OLD.created_at
     AND (NEW.product_id IS NULL OR NEW.product_id = OLD.product_id)
     AND (NEW.order_id IS NULL OR NEW.order_id = OLD.order_id) THEN
    RETURN NEW;
  END IF;
  -- A cascade from a deleted conversation runs inside the foreign key's own trigger.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'chat messages cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER conversation_messages_no_delete
  BEFORE DELETE ON conversation_messages
  FOR EACH ROW EXECUTE FUNCTION prevent_message_changes();

-- Who opened the conversation: the buyer's daily limit on new chats only
-- counts chats the buyer started, not ones sellers opened about orders.
ALTER TABLE conversations
  ADD COLUMN started_by text NOT NULL DEFAULT 'buyer' CHECK (started_by IN ('buyer', 'seller'));
CREATE INDEX conversations_buyer_started_idx ON conversations (user_id, created_at) WHERE started_by = 'buyer';
