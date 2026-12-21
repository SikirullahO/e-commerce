/**
 * Ebuy's own host names. Any other host reaching the storefront is a shop's
 * own domain. IP addresses (health checks, local testing) count as Ebuy's.
 */

const DEFAULT_HOSTS = "localhost,127.0.0.1,ebuy.ng,www.ebuy.ng";

export const mainHosts = (list: string | undefined, mainSiteUrl: string | undefined): string[] => {
  const hosts = (list || DEFAULT_HOSTS)
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  try {
    if (mainSiteUrl) hosts.push(new URL(mainSiteUrl).hostname.toLowerCase());
  } catch {
    // An invalid URL adds nothing.
  }
  return hosts;
};

/** `host` without its port, lower case. */
export const isMainHost = (host: string, hosts: readonly string[]) =>
  !host || hosts.includes(host) || /^[\d.]+$/.test(host) || host.startsWith("[");

/** The host part of a Host header ("[::1]:3000" stays an IPv6 address). */
export const hostName = (header: string) => {
  const value = header.trim().toLowerCase();
  return value.startsWith("[") ? value.slice(0, value.indexOf("]") + 1) : value.split(":")[0];
};
