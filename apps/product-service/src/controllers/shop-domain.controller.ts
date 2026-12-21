import { NextFunction, Request, Response } from "express";
import { AuthError, ConflictError, ForbiddenError, NotFoundError, RateLimitError, ValidationError } from "@packages/error-handler";
import {
  addShopDomain,
  claimManualCheck,
  findShopDomain,
  recordDomainCheck,
  removeShopDomain,
  resolveShopDomain,
  shopHasProduct,
  ShopDomain,
} from "@packages/db/repositories/shop-domains";
import { parseShopDomain, verificationRecord, verifyShopDomain } from "@packages/utils/domains";

/**
 * Shops' own domains. Sellers add one domain, prove they control it with a
 * DNS TXT record, and point it at Ebuy with a CNAME. The storefront asks
 * which shop a host shows, and the web server asks whether it may get a
 * certificate for it; both only answer for verified, active domains.
 */

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

/** Ebuy's own domains (they and their subdomains cannot be claimed). */
const PLATFORM_DOMAINS = (process.env.PLATFORM_DOMAINS || "ebuy.ng,localhost")
  .split(",")
  .map((d) => d.trim().toLowerCase())
  .filter(Boolean);
/** Where shop domains point (a CNAME), served by Ebuy's web server. */
export const TARGET = (process.env.SHOP_DOMAIN_TARGET || "shops.ebuy.ng").trim().toLowerCase();
/** A seller can ask for a check this often at most (DNS lookups are not free). */
const CHECK_INTERVAL_SECONDS = 30;

const ownShopId = (req: Request) => {
  if (!req.seller) throw new AuthError();
  if (!req.seller.shop) throw new ForbiddenError("Please create your shop first.");
  return req.seller.shop.id;
};

const view = (domain: ShopDomain) => {
  const txt = verificationRecord(domain.domain, domain.verificationToken);
  return {
    domain: domain.domain,
    status: domain.status,
    verifiedAt: domain.verifiedAt,
    lastCheckedAt: domain.lastCheckedAt,
    lastCheckError: domain.lastCheckError,
    records: [
      { type: "TXT", name: txt.name, value: txt.value, purpose: "Proves the domain is yours" },
      { type: "CNAME", name: domain.domain, value: TARGET, purpose: "Sends visitors to your Ebuy shop" },
    ],
  };
};

/** GET /seller/shop/domain */
export const getOwnDomain = wrap(async (req, res) => {
  const domain = await findShopDomain(ownShopId(req));
  res.status(200).json({ success: true, domain: domain ? view(domain) : null, target: TARGET });
});

/** PUT /seller/shop/domain { domain } */
export const putOwnDomain = wrap(async (req, res) => {
  const shopId = ownShopId(req);
  if (req.seller!.suspendedAt || req.seller!.shop!.closedAt) throw new ForbiddenError("Domains are not available while your shop is closed or suspended.");
  const parsed = parseShopDomain(req.body?.domain, PLATFORM_DOMAINS);
  if (!parsed.ok) throw new ValidationError(parsed.reason);
  const result = await addShopDomain(shopId, parsed.domain);
  if (result.status === "has_domain") throw new ConflictError("Your shop already has a domain. Remove it first to use another.");
  res.status(201).json({ success: true, domain: view(result.domain) });
});

/** POST /seller/shop/domain/verify: look the records up now. */
export const verifyOwnDomain = wrap(async (req, res) => {
  const shopId = ownShopId(req);
  // Claimed atomically, so two clicks at once make one DNS lookup.
  const domain = await claimManualCheck(shopId, CHECK_INTERVAL_SECONDS);
  if (!domain) {
    if (!(await findShopDomain(shopId))) throw new NotFoundError("Add a domain first.");
    throw new RateLimitError("It was just checked. DNS changes take a while to appear; try again in a minute.");
  }
  const result = await verifyShopDomain(domain.domain, domain.verificationToken, TARGET);
  const updated = await recordDomainCheck(domain.id, result.ok ? { ok: true } : { ok: false, error: result.error }, "manual");
  res.status(200).json({ success: true, domain: updated ? view(updated) : null, pointsToEbuy: result.pointsToEbuy });
});

/** DELETE /seller/shop/domain */
export const deleteOwnDomain = wrap(async (req, res) => {
  if (!(await removeShopDomain(ownShopId(req)))) throw new NotFoundError("Your shop has no domain.");
  res.status(200).json({ success: true });
});

const hostParam = (value: unknown) => {
  const parsed = parseShopDomain(value, []);
  return parsed.ok ? parsed.domain : null;
};

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * GET /domains/resolve?host=&product=: which shop a host shows (for the
 * storefront), and, with a product slug, whether that product is the shop's
 * (a shop's domain shows only its own products).
 */
export const resolveDomain = wrap(async (req, res) => {
  const host = hostParam(req.query.host);
  const shopId = host ? await resolveShopDomain(host) : null;
  if (!shopId) throw new NotFoundError("No shop uses this domain.");
  const slug = typeof req.query.product === "string" && req.query.product.length <= 200 && SLUG.test(req.query.product) ? req.query.product : null;
  const productInShop = slug ? await shopHasProduct(shopId, slug) : undefined;
  // Short caching: a removed domain stops working within a minute.
  res.setHeader("Cache-Control", "public, max-age=60");
  res.status(200).json({ success: true, shopId, ...(slug ? { productInShop } : {}) });
});

/**
 * GET /domains/tls-allowed?domain=: whether the web server may get a
 * certificate for this host (Caddy's on-demand TLS "ask"). Only verified,
 * active domains of open shops: nobody can make Ebuy request certificates
 * for domains they do not control.
 */
export const tlsAllowed = wrap(async (req, res) => {
  const host = hostParam(req.query.domain);
  if (!host || !(await resolveShopDomain(host))) {
    res.status(404).end();
    return;
  }
  res.status(200).end();
});
