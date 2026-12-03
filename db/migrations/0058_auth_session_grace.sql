-- Refresh tokens replaced moments ago (two tabs refreshing together, or a
-- response that never reached the browser) get the session's current token
-- back, instead of yet another new one: whichever answer the browser keeps,
-- its cookie is then the current token. To hand it back, the current secret
-- is kept encrypted (AES-256-GCM, key derived from ACCESS_TOKEN_SECRET).
-- The grace period is measured from when each token was replaced (the "at"
-- of its retired_hashes entry), always on the database's clock.
ALTER TABLE auth_sessions ADD COLUMN current_secret_enc text;

-- Sessions ended because an admin deactivated the admin or suspended the seller.
ALTER TABLE auth_sessions DROP CONSTRAINT auth_sessions_revoked_reason_check;
ALTER TABLE auth_sessions ADD CONSTRAINT auth_sessions_revoked_reason_check
  CHECK (revoked_reason IN ('signed_out', 'signed_out_elsewhere', 'password_changed', 'reuse_detected', 'account_disabled'));
