-- The administrator agent (specification §8C) prepares moderation actions;
-- another administrator with the permission reviews and approves them.
INSERT INTO ai_approval_policies (action, description, mode, review_permission, review_above_minor, expires_minutes)
VALUES ('take_down_product', 'Take a product down from the marketplace', 'review', 'moderate_products', NULL, 1440);
