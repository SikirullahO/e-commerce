-- Seller-created discount codes. A percentage code stores percent_off; a flat
-- code stores amount_off_minor (integer minor units) and its currency.
CREATE TABLE discount_codes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id         uuid NOT NULL REFERENCES sellers (id) ON DELETE CASCADE,
  public_name       text NOT NULL CHECK (length(trim(public_name)) > 0),
  -- Codes are stored upper-case so they are matched case-insensitively.
  code              text NOT NULL UNIQUE CHECK (code = upper(code) AND length(code) > 0),
  discount_type     text NOT NULL CHECK (discount_type IN ('percentage', 'flat')),
  percent_off       numeric(5, 2),
  amount_off_minor  bigint,
  currency          char(3),
  starts_at         timestamptz,
  ends_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT discount_codes_value_matches_type CHECK (
    (discount_type = 'percentage'
      AND percent_off > 0 AND percent_off <= 100
      AND amount_off_minor IS NULL AND currency IS NULL)
    OR
    (discount_type = 'flat'
      AND amount_off_minor > 0 AND currency IS NOT NULL
      AND percent_off IS NULL)
  ),
  CONSTRAINT discount_codes_valid_window CHECK (
    starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at
  )
);

CREATE INDEX discount_codes_seller_id_idx ON discount_codes (seller_id, created_at DESC);

CREATE TRIGGER discount_codes_set_updated_at
  BEFORE UPDATE ON discount_codes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
