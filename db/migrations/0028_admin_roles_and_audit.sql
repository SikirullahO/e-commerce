-- Granular administrator permissions, grouped into roles, and an audit log
-- of administrative actions.

-- The fixed catalogue of permissions. Codes are checked by the services;
-- new ones are added by migrations, never by admins.
CREATE TABLE admin_permissions (
  code         text PRIMARY KEY CHECK (code ~ '^[a-z]+(_[a-z]+)*$'),
  description  text NOT NULL
);

INSERT INTO admin_permissions (code, description) VALUES
  ('view_dashboard',     'See platform figures'),
  ('view_orders',        'See all orders'),
  ('manage_refunds',     'See owed refunds and record them as paid'),
  ('manage_sellers',     'Verify and suspend sellers'),
  ('moderate_products',  'Hide or restore products'),
  ('manage_categories',  'Edit product categories'),
  ('manage_payouts',     'Record manual payouts to sellers'),
  ('view_audit_log',     'See the record of administrative actions'),
  ('manage_admins',      'Add admins, change their roles and edit roles');

CREATE TABLE admin_roles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 60),
  description  text CHECK (description IS NULL OR length(description) <= 300),
  -- Built-in roles cannot be renamed, changed or deleted.
  is_builtin   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER admin_roles_set_updated_at
  BEFORE UPDATE ON admin_roles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE admin_role_permissions (
  role_id          uuid NOT NULL REFERENCES admin_roles (id) ON DELETE CASCADE,
  permission_code  text NOT NULL REFERENCES admin_permissions (code) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_code)
);

-- Built-in super admin with every permission; existing admins get it, so no
-- one loses access.
WITH super AS (
  INSERT INTO admin_roles (name, description, is_builtin)
  VALUES ('Super admin', 'Every permission, including managing other admins.', true)
  RETURNING id
)
INSERT INTO admin_role_permissions (role_id, permission_code)
SELECT super.id, p.code FROM super CROSS JOIN admin_permissions p;

ALTER TABLE admins ADD COLUMN role_id uuid REFERENCES admin_roles (id) ON DELETE RESTRICT;
UPDATE admins SET role_id = (SELECT id FROM admin_roles WHERE name = 'Super admin');
ALTER TABLE admins ALTER COLUMN role_id SET NOT NULL;
CREATE INDEX admins_role_id_idx ON admins (role_id);

-- What administrators did. Rows are only ever inserted.
CREATE TABLE admin_audit_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Not a foreign key: the log must outlive the admin, and it is never edited.
  admin_id     uuid NOT NULL,
  admin_email  text NOT NULL,
  action       text NOT NULL CHECK (action ~ '^[a-z]+(\.[a-z_]+)+$'),
  target_type  text NOT NULL CHECK (length(target_type) BETWEEN 1 AND 40),
  target_id    text,
  details      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX admin_audit_events_created_idx ON admin_audit_events (created_at DESC, id DESC);
CREATE INDEX admin_audit_events_admin_idx ON admin_audit_events (admin_id, created_at DESC);

-- The audit log cannot be edited or deleted through the application.
CREATE FUNCTION prevent_audit_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'admin audit events cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER admin_audit_events_append_only
  BEFORE UPDATE OR DELETE ON admin_audit_events
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_changes();
