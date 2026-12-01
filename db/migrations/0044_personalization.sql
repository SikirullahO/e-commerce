-- Recommendations and buyer control over personalisation.
--
-- A buyer can turn personalisation off: their activity is then not kept
-- (user_actions, user_analytics) and recommendations fall back to what is
-- popular. Product counters stay, as they do not identify anyone.
ALTER TABLE users ADD COLUMN personalization_enabled boolean NOT NULL DEFAULT true;

-- "Customers who looked at this also looked at…": find other buyers of a product fast.
CREATE INDEX user_actions_product_user_idx ON user_actions (product_id, user_id);
