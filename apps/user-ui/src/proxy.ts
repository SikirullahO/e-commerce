import { NextRequest, NextResponse } from "next/server";

/**
 * Shops' own domains. A request to Ebuy's own hosts passes through. A
 * request to any other host is looked up as a shop's verified domain:
 *  - "/" shows that shop's storefront, and product pages are shown as they are;
 *  - everything else (sign in, cart, checkout, account, other shops) goes to
 *    the main Ebuy site, so sign-in cookies only ever live on Ebuy's domain;
 *  - a host no shop uses gets a plain "not found".
 */

const MAIN_HOSTS = (process.env.NEXT_PUBLIC_MAIN_HOSTS || "localhost,127.0.0.1")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);
const MAIN_SITE = (process.env.NEXT_PUBLIC_MAIN_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
const API = (process.env.NEXT_PUBLIC_SERVER_URI || "http://localhost:8081").replace(/\/$/, "");

/** Paths a shop's domain serves itself: its storefront and product pages. */
const SHOP_PATHS = /^\/(?:product\/[a-z0-9-]+)?$/;

// Host → shop, remembered for a minute (the API caches as long), so every page view is not a lookup.
const cache = new Map<string, { shopId: string | null; until: number }>();

const shopFor = async (host: string): Promise<string | null> => {
  const hit = cache.get(host);
  if (hit && hit.until > Date.now()) return hit.shopId;
  let shopId: string | null = null;
  try {
    const response = await fetch(`${API}/product/api/domains/resolve?host=${encodeURIComponent(host)}`, {
      signal: AbortSignal.timeout(3_000),
    });
    if (response.ok) shopId = ((await response.json()) as { shopId?: string }).shopId ?? null;
  } catch {
    // The lookup failed: treat as unknown this time, and do not remember it.
    return null;
  }
  if (cache.size > 5_000) cache.clear();
  cache.set(host, { shopId, until: Date.now() + 60_000 });
  return shopId;
};

export async function proxy(request: NextRequest) {
  const host = (request.headers.get("host") ?? "").split(":")[0].toLowerCase();
  if (!host || MAIN_HOSTS.includes(host)) return NextResponse.next();

  const shopId = await shopFor(host);
  if (!shopId) return new NextResponse("This shop could not be found.", { status: 404, headers: { "content-type": "text/plain" } });

  const { pathname, search } = request.nextUrl;
  if (!SHOP_PATHS.test(pathname)) return NextResponse.redirect(`${MAIN_SITE}${pathname}${search}`);
  if (pathname === "/") return NextResponse.rewrite(new URL(`/shop/${shopId}${search}`, request.url));
  return NextResponse.next();
}

export const config = {
  // Pages only: not Next.js files, images or other static assets.
  matcher: ["/((?!_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
