-- Follow-ups to order cases (0039).

-- Case messages get their own guard (the chat one checks chat-only columns).
CREATE FUNCTION prevent_case_message_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'case messages cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER order_case_messages_append_only ON order_case_messages;
CREATE TRIGGER order_case_messages_append_only
  BEFORE UPDATE OR DELETE ON order_case_messages
  FOR EACH ROW WHEN (pg_trigger_depth() < 1)
  EXECUTE FUNCTION prevent_case_message_changes();

-- A request the seller has not answered can be taken to Ebuy: it is closed as
-- "escalated" and a dispute continues from it.
ALTER TABLE order_cases DROP CONSTRAINT order_cases_status_check;
ALTER TABLE order_cases ADD CONSTRAINT order_cases_status_check CHECK (status IN (
  'requested', 'approved', 'open',
  'accepted', 'declined', 'completed', 'withdrawn', 'resolved', 'escalated'));
ALTER TABLE order_cases DROP CONSTRAINT order_cases_status_fits_kind;
ALTER TABLE order_cases ADD CONSTRAINT order_cases_status_fits_kind CHECK (
  (kind = 'cancellation' AND status IN ('requested', 'accepted', 'declined', 'withdrawn', 'escalated'))
  OR (kind = 'return' AND status IN ('requested', 'approved', 'completed', 'declined', 'withdrawn', 'escalated'))
  OR (kind = 'dispute' AND status IN ('open', 'resolved', 'withdrawn')));
