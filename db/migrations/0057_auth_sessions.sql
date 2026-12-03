-- Signed-in sessions, one per device a buyer, seller or admin signs in on.
-- The refresh cookie holds "<session id>.<secret>"; only a SHA-256 hash of
-- the secret is stored. Each refresh replaces the secret (rotation).
--  - A secret replaced less than 30 seconds ago is still accepted (tabs
--    refreshing together, a response lost on the way) and rotates again.
--  - A secret replaced longer ago means the cookie was copied: the session
--    is ended for everyone holding it (reuse detection).
--  - A secret this session never issued is simply refused, so knowing a
--    session's id is not enough to sign it out.
-- Access tokens carry the session id, and every request checks the session
-- is still active, so signing out takes effect at once.
CREATE TABLE auth_sessions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role                 text NOT NULL CHECK (role IN ('user', 'seller', 'admin')),
  -- users.id, sellers.id or admins.id, depending on role.
  account_id           uuid NOT NULL,
  token_hash           text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  -- The last few replaced secrets: [{"h": "<hash>", "at": "<when replaced>"}], newest first.
  retired_hashes       jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(retired_hashes) = 'array' AND jsonb_array_length(retired_hashes) <= 10),
  -- A short description of the browser and system ("Chrome on Windows").
  device               text NOT NULL CHECK (length(device) BETWEEN 1 AND 120),
  created_at           timestamptz NOT NULL DEFAULT now(),
  -- Updated on refresh, and at most every five minutes while in use.
  last_used_at         timestamptz NOT NULL DEFAULT now(),
  -- Ends after a week without use, and never later than max_expires_at.
  expires_at           timestamptz NOT NULL,
  max_expires_at       timestamptz NOT NULL,
  revoked_at           timestamptz,
  revoked_reason       text CHECK (revoked_reason IN ('signed_out', 'signed_out_elsewhere', 'password_changed', 'reuse_detected')),
  CONSTRAINT auth_sessions_revoked CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CONSTRAINT auth_sessions_expiry CHECK (expires_at <= max_expires_at)
);

CREATE INDEX auth_sessions_account_idx ON auth_sessions (role, account_id) WHERE revoked_at IS NULL;
-- For the daily clean-up of old sessions.
CREATE INDEX auth_sessions_expires_idx ON auth_sessions (expires_at);
CREATE INDEX auth_sessions_revoked_idx ON auth_sessions (revoked_at) WHERE revoked_at IS NOT NULL;
