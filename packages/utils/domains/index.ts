import { Resolver } from "node:dns/promises";

/**
 * Shops' own domains: checking a domain name, and proving the shop controls
 * it with a DNS TXT record. Only plain ASCII host names are accepted
 * (international names in their xn-- form), never IP addresses, and never
 * Ebuy's own domains.
 */

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

export type DomainCheck = { ok: true; domain: string } | { ok: false; reason: string };

/**
 * Normalises and checks a domain a seller typed. `platformDomains` are Ebuy's
 * own (e.g. ebuy.ng); neither they nor their subdomains can be claimed.
 */
export const parseShopDomain = (input: unknown, platformDomains: readonly string[]): DomainCheck => {
  if (typeof input !== "string") return { ok: false, reason: "Enter a domain, like shop.yourbrand.ng." };
  // Accept a pasted address: drop the scheme, path, port and trailing dot.
  const domain = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  if (domain.length < 4 || domain.length > 253) return { ok: false, reason: "That is not a valid domain." };
  if (/^[\d.]+$/.test(domain) || domain.includes(":")) return { ok: false, reason: "Use a domain name, not an IP address." };
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label)) || !TLD.test(labels.at(-1)!)) {
    return { ok: false, reason: "That is not a valid domain. Use letters, numbers and hyphens, like shop.yourbrand.ng." };
  }
  if (domain === "localhost" || domain.endsWith(".localhost") || domain.endsWith(".local") || domain.endsWith(".internal")) {
    return { ok: false, reason: "That domain cannot be used on the internet." };
  }
  if (platformDomains.some((own) => domain === own || domain.endsWith(`.${own}`))) {
    return { ok: false, reason: "That is one of Ebuy's own domains." };
  }
  return { ok: true, domain };
};

/** Where the seller adds the TXT record, and what it must say. */
export const verificationRecord = (domain: string, token: string) => ({
  name: `_ebuy-verify.${domain}`,
  value: `ebuy-verification=${token}`,
});

/** The part of DNS a check needs (the system resolver in production, a stub in tests). */
export interface TxtResolver {
  resolveTxt(name: string): Promise<string[][]>;
  resolveCname(name: string): Promise<string[]>;
  resolve4(name: string): Promise<string[]>;
}

export const systemResolver = (): TxtResolver => new Resolver({ timeout: 5_000, tries: 2 });

export type VerificationResult =
  | { ok: true; pointsToEbuy: boolean }
  | { ok: false; error: string; pointsToEbuy: boolean };

/**
 * Whether the domain sends visitors to `target`: a CNAME to it, or (for a
 * root domain, where DNS companies offer ALIAS/ANAME records that answer
 * with addresses) the same IPv4 addresses as the target.
 */
const pointsAt = async (domain: string, target: string, resolver: TxtResolver) => {
  const wanted = target.toLowerCase();
  const cname = await resolver.resolveCname(domain).catch(() => [] as string[]);
  if (cname.some((name) => name.replace(/\.$/, "").toLowerCase() === wanted)) return true;
  const [mine, theirs] = await Promise.all([
    resolver.resolve4(domain).catch(() => [] as string[]),
    resolver.resolve4(target).catch(() => [] as string[]),
  ]);
  return mine.length > 0 && mine.every((address) => theirs.includes(address));
};

/**
 * Looks up the TXT record proving control of the domain, and whether the
 * domain already points at Ebuy (see pointsAt). Only the TXT record
 * decides; the CNAME is reported so the seller knows traffic will arrive.
 */
export const verifyShopDomain = async (
  domain: string,
  token: string,
  target: string,
  resolver: TxtResolver = systemResolver(),
): Promise<VerificationResult> => {
  const record = verificationRecord(domain, token);
  const pointsToEbuy = await pointsAt(domain, target, resolver);
  try {
    // A TXT record may arrive split into chunks; join each record first.
    const values = (await resolver.resolveTxt(record.name)).map((chunks) => chunks.join(""));
    if (values.includes(record.value)) return { ok: true, pointsToEbuy };
    return {
      ok: false,
      pointsToEbuy,
      error: values.length ? "The TXT record was found but has a different value." : "No TXT record found yet.",
    };
  } catch (error) {
    const code = (error as { code?: string }).code;
    const reason =
      code === "ENOTFOUND" || code === "ENODATA"
        ? "No TXT record found yet. DNS changes can take up to an hour to appear."
        : code === "ETIMEOUT" || code === "ECONNREFUSED"
          ? "DNS did not answer in time. Try again in a few minutes."
          : "The DNS lookup failed. Try again in a few minutes.";
    return { ok: false, pointsToEbuy, error: reason };
  }
};
