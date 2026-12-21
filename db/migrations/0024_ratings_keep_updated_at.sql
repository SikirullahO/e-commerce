-- updated_at on products and shops means "last changed by the seller".
-- Recomputing the review rating (and count) after a buyer's review must not
-- move it, so the triggers skip updates that change only those columns.
DROP TRIGGER products_set_updated_at ON products;
CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON products
  FOR EACH ROW
  WHEN ((to_jsonb(OLD) - 'rating' - 'review_count' - 'updated_at')
        IS DISTINCT FROM (to_jsonb(NEW) - 'rating' - 'review_count' - 'updated_at'))
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER shops_set_updated_at ON shops;
CREATE TRIGGER shops_set_updated_at
  BEFORE UPDATE ON shops
  FOR EACH ROW
  WHEN ((to_jsonb(OLD) - 'rating' - 'updated_at')
        IS DISTINCT FROM (to_jsonb(NEW) - 'rating' - 'updated_at'))
  EXECUTE FUNCTION set_updated_at();
