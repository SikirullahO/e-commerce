-- Human approval for actions AI agents propose (specification §15, §16).
--
-- An agent never changes anything itself. A tool that would change something
-- creates an approval request describing the exact change; a person approves
-- it (the acting person themself, or an authorised admin, as the policy
-- says); the backend then re-checks everything and carries it out.

-- Which actions agents may propose, and who must approve them. Only admins
-- who can manage admins change these, never an agent.
CREATE TABLE ai_approval_policies (
  action              text PRIMARY KEY CHECK (action ~ '^[a-z][a-z0-9_]{1,63}$'),
  description         text NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  -- confirm: the person the agent acts for confirms it themself.
  -- review: an admin with review_permission approves it (never the requester).
  -- forbidden: agents may not propose it at all.
  mode                text NOT NULL CHECK (mode IN ('confirm', 'review', 'forbidden')),
  review_permission   text REFERENCES admin_permissions (code),
  -- In confirm mode, actions involving more than this (kobo) go to admin review.
  review_above_minor  bigint CHECK (review_above_minor IS NULL OR review_above_minor >= 0),
  expires_minutes     integer NOT NULL CHECK (expires_minutes BETWEEN 1 AND 10080),
  -- The admin who last changed it (also in the admin audit log). No foreign
  -- key, so removing an admin never touches the policies.
  updated_by          uuid,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_approval_policies_reviewer CHECK (
    (mode <> 'review' AND review_above_minor IS NULL) OR review_permission IS NOT NULL
  ),
  -- Money movements, payout destinations, admin rights and platform settings
  -- stay with people and the trusted services (§14): never agent actions.
  CONSTRAINT ai_approval_policies_never_by_agent CHECK (
    action NOT IN ('initiate_payment', 'change_payout_details', 'modify_admin_permissions', 'change_platform_settings')
    OR mode = 'forbidden'
  )
);

INSERT INTO ai_approval_policies (action, description, mode, review_permission, review_above_minor, expires_minutes) VALUES
  ('update_product_stock', 'Set the stock count of a product', 'confirm', NULL, NULL, 30),
  ('change_product_price', 'Change the price of a product', 'confirm', NULL, NULL, 30),
  ('publish_product', 'Publish a draft product', 'confirm', NULL, NULL, 30),
  ('place_order', 'Place an order from the cart (payment still happens on Paystack)', 'confirm', NULL, NULL, 15),
  ('issue_refund', 'Refund an order', 'review', 'manage_refunds', NULL, 1440),
  ('suspend_seller', 'Suspend a seller', 'review', 'manage_sellers', NULL, 1440),
  ('initiate_payment', 'Start a payment', 'forbidden', NULL, NULL, 15),
  ('change_payout_details', 'Change where a seller is paid', 'forbidden', NULL, NULL, 15),
  ('modify_admin_permissions', 'Change admin roles or permissions', 'forbidden', NULL, NULL, 15),
  ('change_platform_settings', 'Change platform-wide settings', 'forbidden', NULL, NULL, 15);

CREATE TABLE ai_approval_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent              text NOT NULL CHECK (agent IN ('customer', 'seller', 'admin')),
  actor_type         text NOT NULL CHECK (actor_type IN ('user', 'seller', 'admin')),
  actor_id           uuid NOT NULL,
  session_id         uuid REFERENCES ai_agent_sessions (id) ON DELETE SET NULL,
  task_id            uuid REFERENCES ai_agent_tasks (id) ON DELETE SET NULL,
  action             text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_]{1,63}$'),
  resource_type      text NOT NULL CHECK (length(resource_type) BETWEEN 1 AND 40),
  resource_id        text NOT NULL CHECK (length(resource_id) BETWEEN 1 AND 100),
  -- The exact, validated parameters that will be executed, and a hash
  -- binding them (with the action, actor, resource and expected state).
  params             jsonb NOT NULL CHECK (jsonb_typeof(params) = 'object'),
  params_hash        text NOT NULL CHECK (params_hash ~ '^[0-9a-f]{64}$'),
  -- The state the reviewer saw; execution stops if it has changed since.
  expected           jsonb NOT NULL CHECK (jsonb_typeof(expected) = 'object'),
  summary            text NOT NULL CHECK (length(summary) BETWEEN 1 AND 500),
  changes            jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'array'),
  -- Written by the person or the model: untrusted text, shown as such.
  reason             text CHECK (reason IS NULL OR length(reason) <= 500),
  policy_checks      jsonb NOT NULL CHECK (jsonb_typeof(policy_checks) = 'array'),
  risk               text NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  amount_minor       bigint CHECK (amount_minor IS NULL OR amount_minor >= 0),
  approver           text NOT NULL CHECK (approver IN ('actor', 'admin')),
  review_permission  text REFERENCES admin_permissions (code),
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN (
                       'pending', 'approved', 'rejected', 'expired', 'cancelled', 'executing', 'completed', 'failed')),
  expires_at         timestamptz NOT NULL,
  decided_by_type    text CHECK (decided_by_type IN ('user', 'seller', 'admin')),
  decided_by_id      uuid,
  decided_at         timestamptz,
  decision_note      text CHECK (decision_note IS NULL OR length(decision_note) <= 500),
  result             jsonb,
  error              text CHECK (error IS NULL OR length(error) <= 1000),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_approval_requests_reviewer CHECK ((approver = 'admin') = (review_permission IS NOT NULL)),
  CONSTRAINT ai_approval_requests_decided CHECK (
    (decided_by_type IS NULL) = (decided_by_id IS NULL) AND (decided_by_id IS NULL) = (decided_at IS NULL)
  ),
  CONSTRAINT ai_approval_requests_decision_needed CHECK (
    status IN ('pending', 'expired', 'cancelled') OR decided_by_id IS NOT NULL
  ),
  -- Only the requester can confirm their own request; in review mode the
  -- reviewer must be someone else.
  CONSTRAINT ai_approval_requests_four_eyes CHECK (
    approver = 'actor' OR decided_by_id IS NULL OR status = 'cancelled'
    OR NOT (decided_by_type = actor_type AND decided_by_id = actor_id)
  )
);

-- The same proposal twice (a retried request, a repeated tool call) reuses
-- the open request instead of creating another.
CREATE UNIQUE INDEX ai_approval_requests_one_open
  ON ai_approval_requests (actor_type, actor_id, params_hash) WHERE status = 'pending';
CREATE INDEX ai_approval_requests_actor_idx ON ai_approval_requests (actor_type, actor_id, created_at DESC);
CREATE INDEX ai_approval_requests_review_idx ON ai_approval_requests (status, created_at DESC) WHERE approver = 'admin';
CREATE INDEX ai_approval_requests_expiry_idx ON ai_approval_requests (expires_at) WHERE status IN ('pending', 'executing');

-- What was reviewed can never change: a different action needs a new request.
CREATE FUNCTION prevent_approval_rebinding() RETURNS trigger AS $$
BEGIN
  IF NEW.agent IS DISTINCT FROM OLD.agent
     OR NEW.actor_type IS DISTINCT FROM OLD.actor_type OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
     OR NEW.action IS DISTINCT FROM OLD.action
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
     OR NEW.params IS DISTINCT FROM OLD.params OR NEW.params_hash IS DISTINCT FROM OLD.params_hash
     OR NEW.expected IS DISTINCT FROM OLD.expected OR NEW.summary IS DISTINCT FROM OLD.summary
     OR NEW.changes IS DISTINCT FROM OLD.changes OR NEW.approver IS DISTINCT FROM OLD.approver
     OR NEW.review_permission IS DISTINCT FROM OLD.review_permission
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'an approval request cannot be changed after it is made';
  END IF;
  -- Finished requests stay as they are; others only move forward.
  IF OLD.status IN ('rejected', 'expired', 'cancelled', 'completed', 'failed') THEN
    RAISE EXCEPTION 'a finished approval request cannot be changed';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected', 'expired', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status IN ('executing', 'failed'))
    OR (OLD.status = 'executing' AND NEW.status IN ('completed', 'failed'))) THEN
    RAISE EXCEPTION 'an approval request cannot go from % to %', OLD.status, NEW.status;
  END IF;
  -- Who decided, and when, is set once.
  IF OLD.decided_by_id IS NOT NULL AND (NEW.decided_by_id IS DISTINCT FROM OLD.decided_by_id
     OR NEW.decided_by_type IS DISTINCT FROM OLD.decided_by_type OR NEW.decided_at IS DISTINCT FROM OLD.decided_at) THEN
    RAISE EXCEPTION 'an approval decision cannot be changed';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ai_approval_requests_bound
  BEFORE UPDATE ON ai_approval_requests
  FOR EACH ROW EXECUTE FUNCTION prevent_approval_rebinding();

-- Every status change, who made it and why. Append-only.
CREATE TABLE ai_approval_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id   uuid NOT NULL REFERENCES ai_approval_requests (id),
  from_status  text,
  to_status    text NOT NULL,
  by_type      text NOT NULL CHECK (by_type IN ('user', 'seller', 'admin', 'system')),
  by_id        uuid,
  details      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ai_approval_events_by CHECK ((by_type = 'system') = (by_id IS NULL))
);

CREATE INDEX ai_approval_events_request_idx ON ai_approval_events (request_id, id);

CREATE FUNCTION prevent_approval_event_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'approval events cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ai_approval_events_append_only
  BEFORE UPDATE OR DELETE ON ai_approval_events
  FOR EACH ROW EXECUTE FUNCTION prevent_approval_event_changes();
