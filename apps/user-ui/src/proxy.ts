import { NextRequest, NextResponse } from "next/server";
import { hostName, isMainHost, mainHosts } from "./utils/main-hosts";

/**
 * Shops' own domains. A request to Ebuy's own hosts passes through. A
 * request to any other host is looked up as a shop's verified domain:
 *  - "/" shows that shop's storefront, and the shop's own product pages are
 *    shown as they are;
 *  - everything else (sign in, cart, checkout, account, other shops and
 *    their products) goes to the main Ebuy site, so sign-in cookies only
 *    ever live on Ebuy's domain;
 *  - a host no shop uses gets a plain "not found".
 */

// Read when the server starts (MAIN_HOSTS), so one build serves any deployment.
const MAIN_HOSTS = mainHosts(process.env.MAIN_HOSTS || process.env.NEXT_PUBLIC_MAIN_HOSTS, process.env.NEXT_PUBLIC_MAIN_SITE_URL);
const MAIN_SITE = (process.env.NEXT_PUBLIC_MAIN_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
const API = (process.env.NEXT_PUBLIC_SERVER_URI || "http://localhost:8081").replace(/\/$/, "");

const PRODUCT_PATH = /^\/product\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;

interface Resolved {
  shopId: string | null;
  productInShop?: boolean;
}

// Answers remembered for a minute (the API caches as long), so every page view is not a lookup.
const cache = new Map<string, { value: Resolved; until: number }>();

const resolve = async (host: string, product: string | null): Promise<Resolved | null> => {
  const key = product ? `${host} ${product}` : host;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  let value: Resolved;
  try {
    const params = new URLSearchParams({ host, ...(product ? { product } : {}) });
    const response = await fetch(`${API}/product/api/domains/resolve?${params}`, { signal: AbortSignal.timeout(3_000) });
    if (response.status === 404) value = { shopId: null };
    else if (response.ok) {
      const body = (await response.json()) as { shopId?: string; productInShop?: boolean };
      value = { shopId: body.shopId ?? null, productInShop: body.productInShop };
    } else return null; // Server trouble: not an answer, so not remembered.
  } catch {
    return null;
  }
  if (cache.size > 5_000) cache.clear();
  cache.set(key, { value, until: Date.now() + 60_000 });
  return value;
};

const text = (body: string, status: number) => new NextResponse(body, { status, headers: { "content-type": "text/plain" } });

export async function proxy(request: NextRequest) {
  const host = hostName(request.headers.get("host") ?? "");
  if (isMainHost(host, MAIN_HOSTS)) return NextResponse.next();

  const { pathname, search } = request.nextUrl;
  const toMainSite = () => NextResponse.redirect(`${MAIN_SITE}${pathname}${search}`);
  const product = PRODUCT_PATH.exec(pathname)?.[1] ?? null;
  if (pathname !== "/" && !product) return toMainSite();

  const resolved = await resolve(host, product);
  if (!resolved) return text("This shop is unavailable right now. Please try again shortly.", 503);
  if (!resolved.shopId) return text("This shop could not be found.", 404);
  if (pathname === "/") return NextResponse.rewrite(new URL(`/shop/${resolved.shopId}${search}`, request.url));
  // Another shop's product is shown on Ebuy, never under this shop's domain.
  return resolved.productInShop ? NextResponse.next() : toMainSite();
}

export const config = {
  // Pages only: not Next.js files, images or other static assets.
  matcher: ["/((?!_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
