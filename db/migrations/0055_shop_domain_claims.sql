-- Shop domains: an unverified claim no longer blocks a domain. Several shops
-- may claim the same domain, each with its own token; the one that proves
-- control with DNS gets it, and any other claim on it is removed. Only one
-- shop can hold a verified (active or failing) domain.
DROP INDEX shop_domains_domain_key;
CREATE UNIQUE INDEX shop_domains_verified_domain_key ON shop_domains (domain) WHERE status <> 'pending';
CREATE INDEX shop_domains_domain_idx ON shop_domains (domain);

-- When the TXT proof was last found (stale claims are removed after a while),
-- and when the daily job last checked it (a seller's own checks never
-- postpone the daily one).
ALTER TABLE shop_domains ADD COLUMN last_ok_at timestamptz, ADD COLUMN rechecked_at timestamptz;
UPDATE shop_domains SET last_ok_at = verified_at, rechecked_at = last_checked_at WHERE status <> 'pending';

DROP INDEX shop_domains_recheck_idx;
CREATE INDEX shop_domains_recheck_idx ON shop_domains (rechecked_at) WHERE status IN ('active', 'failing');
