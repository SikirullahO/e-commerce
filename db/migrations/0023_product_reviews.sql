-- Buyers' product reviews. One review per buyer per product, which they can
-- edit. Only buyers with a delivered order containing the product may write
-- one (checked by the application when the review is saved).
CREATE TABLE product_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating      smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  review      text CHECK (review IS NULL OR length(review) <= 2000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, user_id)
);

-- A product's reviews, newest first; a buyer's own reviews.
CREATE INDEX product_reviews_product_idx ON product_reviews (product_id, created_at DESC);
CREATE INDEX product_reviews_user_idx ON product_reviews (user_id);

CREATE TRIGGER product_reviews_set_updated_at
  BEFORE UPDATE ON product_reviews
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Number of reviews behind products.rating, kept with it in one transaction.
ALTER TABLE products
  ADD COLUMN review_count integer NOT NULL DEFAULT 0 CHECK (review_count >= 0);

-- Same text limit for shop reviews; the shop's reviews, newest first.
ALTER TABLE shop_reviews
  ADD CONSTRAINT shop_reviews_review_length CHECK (review IS NULL OR length(review) <= 2000);
CREATE INDEX shop_reviews_shop_idx ON shop_reviews (shop_id, created_at DESC);
