-- Product categories managed by admins: top-level categories and their
-- subcategories (two levels). Products keep the names as text, so a rename
-- updates them in the same transaction; a category in use cannot be deleted.
CREATE TABLE product_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL for a top-level category.
  parent_id   uuid REFERENCES product_categories (id) ON DELETE RESTRICT,
  name        text NOT NULL CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 60),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER product_categories_set_updated_at
  BEFORE UPDATE ON product_categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Names are unique among siblings, ignoring letter case.
CREATE UNIQUE INDEX product_categories_top_name_key
  ON product_categories (lower(name)) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX product_categories_sub_name_key
  ON product_categories (parent_id, lower(name)) WHERE parent_id IS NOT NULL;

-- Exactly two levels, and a category never moves to another parent.
CREATE FUNCTION check_product_category_level() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.parent_id IS DISTINCT FROM OLD.parent_id THEN
    RAISE EXCEPTION 'a category cannot move to another parent';
  END IF;
  IF NEW.parent_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM product_categories WHERE id = NEW.parent_id AND parent_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'subcategories cannot have subcategories';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER product_categories_two_levels
  BEFORE INSERT OR UPDATE ON product_categories
  FOR EACH ROW EXECUTE FUNCTION check_product_category_level();

-- Carry over the list that site_config held.
INSERT INTO product_categories (name)
SELECT DISTINCT trim(name) FROM site_config, unnest(categories) AS name
WHERE trim(name) <> '';

INSERT INTO product_categories (parent_id, name)
SELECT DISTINCT top.id, trim(sub.name)
FROM site_config,
     jsonb_each(sub_categories) AS entry(category, subs),
     jsonb_array_elements_text(entry.subs) AS sub(name),
     product_categories top
WHERE top.parent_id IS NULL AND top.name = trim(entry.category)
  AND trim(sub.name) <> '';

DROP TABLE site_config;
