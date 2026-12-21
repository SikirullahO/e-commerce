-- Buyer shipping addresses. At most one default per buyer, enforced by a
-- partial unique index so concurrent updates cannot create two defaults.
CREATE TABLE user_addresses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label         text NOT NULL DEFAULT 'Home' CHECK (length(trim(label)) > 0),
  full_name     text NOT NULL CHECK (length(trim(full_name)) > 0),
  phone_number  text NOT NULL CHECK (length(trim(phone_number)) > 0),
  line1         text NOT NULL CHECK (length(trim(line1)) > 0),
  line2         text,
  city          text NOT NULL CHECK (length(trim(city)) > 0),
  state         text NOT NULL CHECK (length(trim(state)) > 0),
  country       char(2) NOT NULL DEFAULT 'NG' CHECK (country = upper(country)),
  postal_code   text,
  is_default    boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX user_addresses_user_id_idx ON user_addresses (user_id, created_at);
CREATE UNIQUE INDEX user_addresses_one_default_idx
  ON user_addresses (user_id) WHERE is_default;

CREATE TRIGGER user_addresses_set_updated_at
  BEFORE UPDATE ON user_addresses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
