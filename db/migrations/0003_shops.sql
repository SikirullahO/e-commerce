-- One shop per seller (UNIQUE seller_id), removed with its seller.
CREATE TABLE shops (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id         uuid NOT NULL UNIQUE REFERENCES sellers (id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (length(trim(name)) > 0),
  bio               text,
  category          text NOT NULL,
  address           text NOT NULL,
  opening_hours     text,
  website           text,
  avatar_url        text,
  cover_banner_url  text,
  social_links      jsonb NOT NULL DEFAULT '[]'::jsonb
                    CHECK (jsonb_typeof(social_links) = 'array'),
  -- Average of shop_reviews.rating, maintained by the application.
  rating            numeric(3, 2) NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER shops_set_updated_at
  BEFORE UPDATE ON shops
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A buyer can review a shop once (and edit that review).
CREATE TABLE shop_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     uuid NOT NULL REFERENCES shops (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating      smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  review      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, user_id)
);

CREATE INDEX shop_reviews_user_id_idx ON shop_reviews (user_id);

CREATE TRIGGER shop_reviews_set_updated_at
  BEFORE UPDATE ON shop_reviews
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
