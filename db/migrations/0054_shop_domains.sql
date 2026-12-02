-- A shop's own domain (e.g. shop.adafabrics.ng) showing its storefront.
-- The seller proves they control the domain with a DNS TXT record holding
-- the verification token; only verified ("active") domains are served, and
-- they are checked again every day.
CREATE TABLE shop_domains (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- One domain per shop.
  shop_id            uuid NOT NULL UNIQUE REFERENCES shops (id) ON DELETE CASCADE,
  -- Lower-case ASCII hostname (international names in their xn-- form).
  domain             text NOT NULL CHECK (domain ~ '^[a-z0-9.-]{4,253}$' AND domain = lower(domain)),
  verification_token text NOT NULL CHECK (verification_token ~ '^[a-f0-9]{32}$'),
  -- pending: not verified yet; active: verified and served; failing: the proof
  -- disappeared on several daily checks, so it is no longer served.
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'failing')),
  verified_at        timestamptz,
  last_checked_at    timestamptz,
  last_check_error   text CHECK (last_check_error IS NULL OR length(last_check_error) <= 300),
  failed_checks      integer NOT NULL DEFAULT 0 CHECK (failed_checks >= 0),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shop_domains_verified CHECK (status = 'pending' OR verified_at IS NOT NULL)
);

-- A domain belongs to one shop at most.
CREATE UNIQUE INDEX shop_domains_domain_key ON shop_domains (domain);
CREATE INDEX shop_domains_recheck_idx ON shop_domains (last_checked_at) WHERE status IN ('active', 'failing');
