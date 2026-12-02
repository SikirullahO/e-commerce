-- Each shop's own delivery prices, by how far a parcel travels from the
-- shop's state: same state, same region (geopolitical zone), or the rest of
-- Nigeria. A NULL price means the shop does not deliver there. Shops without
-- a row are charged the platform's flat fee (SHIPPING_FLAT_FEE_PER_SHOP).
-- Prices are in kobo (NGN minor units), at most ₦500,000.
CREATE TABLE shop_delivery_rates (
  shop_id             uuid PRIMARY KEY REFERENCES shops (id) ON DELETE CASCADE,
  origin_state        text NOT NULL CHECK (origin_state IN (
    'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta',
    'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi',
    'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
    'Taraba', 'Yobe', 'Zamfara')),
  same_state_minor    bigint NOT NULL CHECK (same_state_minor BETWEEN 0 AND 50000000),
  same_region_minor   bigint CHECK (same_region_minor BETWEEN 0 AND 50000000),
  elsewhere_minor     bigint CHECK (elsewhere_minor BETWEEN 0 AND 50000000),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER shop_delivery_rates_set_updated_at
  BEFORE UPDATE ON shop_delivery_rates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Which of the shop's prices an order was charged: NULL for the flat fee
-- (and for orders placed before shops set their own prices).
ALTER TABLE shop_orders ADD COLUMN delivery_zone text
  CHECK (delivery_zone IN ('same_state', 'same_region', 'elsewhere'));
