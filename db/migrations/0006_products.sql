CREATE TABLE products (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id                uuid NOT NULL REFERENCES shops (id) ON DELETE CASCADE,
  title                  text NOT NULL CHECK (length(trim(title)) > 0),
  slug                   text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  category               text NOT NULL,
  sub_category           text NOT NULL,
  short_description      text NOT NULL,
  detailed_description   text NOT NULL DEFAULT '',
  video_url              text,
  brand                  text,
  warranty               text,
  tags                   text[] NOT NULL DEFAULT '{}',
  colors                 text[] NOT NULL DEFAULT '{}',
  sizes                  text[] NOT NULL DEFAULT '{}',
  custom_specifications  jsonb NOT NULL DEFAULT '[]'::jsonb
                         CHECK (jsonb_typeof(custom_specifications) = 'array'),
  custom_properties      jsonb NOT NULL DEFAULT '[]'::jsonb
                         CHECK (jsonb_typeof(custom_properties) = 'array'),
  -- Prices in integer minor units of `currency`.
  currency               char(3) NOT NULL DEFAULT 'NGN',
  regular_price_minor    bigint NOT NULL CHECK (regular_price_minor > 0),
  sale_price_minor       bigint NOT NULL CHECK (sale_price_minor > 0),
  stock                  integer NOT NULL CHECK (stock >= 0),
  cash_on_delivery       boolean NOT NULL DEFAULT true,
  status                 text NOT NULL DEFAULT 'Active'
                         CHECK (status IN ('Active', 'Pending', 'Draft')),
  -- Optional limited-time offer window.
  starting_date          timestamptz,
  ending_date            timestamptz,
  -- Average review rating; 0 until the product has reviews.
  rating                 numeric(3, 2) NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
  total_sales            integer NOT NULL DEFAULT 0 CHECK (total_sales >= 0),
  -- Soft deletion: hidden immediately, permanently removed after purge_after.
  deleted_at             timestamptz,
  purge_after            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_sale_not_above_regular CHECK (sale_price_minor <= regular_price_minor),
  CONSTRAINT products_offer_window CHECK (
    starting_date IS NULL OR ending_date IS NULL OR ending_date > starting_date
  ),
  CONSTRAINT products_deletion_consistent CHECK (
    (deleted_at IS NULL AND purge_after IS NULL)
    OR (deleted_at IS NOT NULL AND purge_after IS NOT NULL)
  )
);

CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Seller dashboard: a shop's products, newest first.
CREATE INDEX products_shop_id_created_idx ON products (shop_id, created_at DESC);
-- Storefront listings only ever show live products.
CREATE INDEX products_live_latest_idx ON products (created_at DESC)
  WHERE deleted_at IS NULL AND status = 'Active';
CREATE INDEX products_live_top_sales_idx ON products (total_sales DESC)
  WHERE deleted_at IS NULL AND status = 'Active';
-- Search by title fragment and by tag.
CREATE INDEX products_title_trgm_idx ON products USING gin (title gin_trgm_ops);
CREATE INDEX products_tags_idx ON products USING gin (tags);
-- Purge job.
CREATE INDEX products_purge_after_idx ON products (purge_after)
  WHERE deleted_at IS NOT NULL;

CREATE TABLE product_images (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  -- ImageKit file id, needed to delete the stored file.
  file_id     text NOT NULL UNIQUE,
  url         text NOT NULL,
  position    smallint NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX product_images_product_id_idx ON product_images (product_id, position);

-- Discount codes a seller has attached to a product.
CREATE TABLE product_discount_codes (
  product_id        uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  discount_code_id  uuid NOT NULL REFERENCES discount_codes (id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, discount_code_id)
);

CREATE INDEX product_discount_codes_code_idx ON product_discount_codes (discount_code_id);
