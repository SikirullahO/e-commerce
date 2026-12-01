-- The customer agent (specification §8A, §18).

-- What a customer told the shopping assistant about their preferences, so it
-- can help them next time. Only things they said themselves (preferences
-- guessed from browsing stay in the recommendation data and are labelled as
-- guesses). Scoped to one customer, visible and deletable by them, removed
-- with their account, when they turn personalisation off, or after a year
-- unused.
CREATE TABLE ai_customer_memory (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  topic         text NOT NULL CHECK (topic IN ('category', 'budget', 'size', 'brand', 'style', 'other')),
  note          text NOT NULL CHECK (length(note) BETWEEN 1 AND 200),
  source        text NOT NULL DEFAULT 'stated' CHECK (source = 'stated'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX ai_customer_memory_unique_note ON ai_customer_memory (user_id, topic, lower(note));
CREATE INDEX ai_customer_memory_user_idx ON ai_customer_memory (user_id, created_at);
CREATE INDEX ai_customer_memory_unused_idx ON ai_customer_memory (last_used_at);

-- Adding to the cart is proposed by the assistant and confirmed by the customer.
INSERT INTO ai_approval_policies (action, description, mode, review_permission, review_above_minor, expires_minutes)
VALUES ('add_to_cart', 'Add a product to the cart', 'confirm', NULL, NULL, 30);
