-- The seller agent (specification §8B, §19).

-- What a seller told their assistant about how they run their shop
-- (reporting, pricing, stock and listing preferences). Isolated by seller,
-- visible and deletable by them, removed with their account or after a year
-- unused. Their previously approved changes come from the approval records.
CREATE TABLE ai_seller_memory (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id     uuid NOT NULL REFERENCES sellers (id) ON DELETE CASCADE,
  topic         text NOT NULL CHECK (topic IN ('reporting', 'pricing', 'inventory', 'listing', 'other')),
  note          text NOT NULL CHECK (length(note) BETWEEN 1 AND 200),
  source        text NOT NULL DEFAULT 'stated' CHECK (source = 'stated'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX ai_seller_memory_unique_note ON ai_seller_memory (seller_id, topic, lower(note));
CREATE INDEX ai_seller_memory_seller_idx ON ai_seller_memory (seller_id, created_at);
CREATE INDEX ai_seller_memory_unused_idx ON ai_seller_memory (last_used_at);

-- Rewriting a product's short description is proposed by the assistant and confirmed by the seller.
INSERT INTO ai_approval_policies (action, description, mode, review_permission, review_above_minor, expires_minutes)
VALUES ('update_product_description', 'Change a product''s short description', 'confirm', NULL, NULL, 60);
