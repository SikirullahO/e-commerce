-- Marketplace-wide settings. The boolean primary key restricts the table to
-- a single row.
CREATE TABLE site_config (
  id              boolean PRIMARY KEY DEFAULT true CHECK (id),
  categories      text[] NOT NULL DEFAULT '{}',
  -- Maps each category name to its list of subcategory names.
  sub_categories  jsonb NOT NULL DEFAULT '{}'::jsonb
                  CHECK (jsonb_typeof(sub_categories) = 'object'),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER site_config_set_updated_at
  BEFORE UPDATE ON site_config
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Default catalogue (previously seeded by the API gateway at startup).
INSERT INTO site_config (categories, sub_categories) VALUES (
  ARRAY['Electronics', 'Fashion', 'Home & Kitchen', 'Sports & Fitness'],
  '{
    "Electronics": ["Mobiles", "Laptops", "Accessories", "Gaming"],
    "Fashion": ["Men", "Women", "Kids", "Footwear"],
    "Home & Kitchen": ["Furniture", "Appliances", "Decor"],
    "Sports & Fitness": ["Gym Equipment", "Outdoor Sports", "Wearables"]
  }'::jsonb
);
