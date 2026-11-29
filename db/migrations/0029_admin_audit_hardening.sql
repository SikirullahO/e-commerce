-- The audit log cannot be emptied in one go either: TRUNCATE skips the row
-- triggers, so block it with a statement trigger.
CREATE TRIGGER admin_audit_events_no_truncate
  BEFORE TRUNCATE ON admin_audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_changes();

-- Role names are unique regardless of letter case ("Support" and "support"
-- would look the same in the role picker).
CREATE UNIQUE INDEX admin_roles_name_lower_key ON admin_roles (lower(name));
