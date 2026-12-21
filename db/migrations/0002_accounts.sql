-- Buyer accounts. password_hash is NULL for accounts created through social
-- login. Emails are stored lowercased so uniqueness is case-insensitive.
CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (length(trim(name)) > 0),
  email          text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash  text,
  avatar_url     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Seller accounts. A seller owns at most one shop (see shops.seller_id).
CREATE TABLE sellers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text NOT NULL CHECK (length(trim(name)) > 0),
  email              text NOT NULL UNIQUE CHECK (email = lower(email)),
  phone_number       text NOT NULL,
  country            text NOT NULL,
  password_hash      text NOT NULL,
  stripe_account_id  text UNIQUE,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER sellers_set_updated_at
  BEFORE UPDATE ON sellers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
