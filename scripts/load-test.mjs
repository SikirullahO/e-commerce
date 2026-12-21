#!/usr/bin/env node
/**
 * A small load test of the busiest read paths (product list, search, product
 * page, categories): many concurrent clients for a fixed time, reporting
 * requests per second, response-time percentiles and errors.
 *
 *   node scripts/load-test.mjs --base http://localhost:6002/api --clients 50 --seconds 30
 *
 * The gateway allows each address only so many requests (RATE_LIMIT_MAX), so
 * a test from one machine should target a service directly, or a staging
 * gateway with a raised limit. Never run it against production at busy times.
 */

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((pairs, value, index, all) => (value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []),
);
const base = (args.base ?? "http://localhost:6002/api").replace(/\/$/, "");
const clients = Number(args.clients ?? 50);
const seconds = Number(args.seconds ?? 30);

const get = async (path) => {
  const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};

// Real product slugs to open, from the first page of products.
const listing = await get("/get-all-products?page=1&limit=20");
const slugs = (listing.products ?? []).map((product) => product.slug).filter(Boolean);
if (slugs.length === 0) throw new Error("No products to request: add some products first.");

const paths = [
  () => "/get-all-products?page=1&limit=20",
  () => `/get-all-products?page=${1 + Math.floor(Math.random() * 3)}&limit=20`,
  () => `/search-products?q=${encodeURIComponent(["shirt", "phone", "bag", "shoe"][Math.floor(Math.random() * 4)])}`,
  () => `/get-product/${slugs[Math.floor(Math.random() * slugs.length)]}`,
  () => "/get-categories",
];

const times = [];
const errors = new Map();
const until = Date.now() + seconds * 1000;

const client = async () => {
  while (Date.now() < until) {
    const path = paths[Math.floor(Math.random() * paths.length)]();
    const started = performance.now();
    try {
      await get(path);
      times.push(performance.now() - started);
    } catch (error) {
      const key = `${path.split("?")[0].replace(/\/[^/]+$/, "/:x")} ${error instanceof Error ? error.message : "error"}`;
      errors.set(key, (errors.get(key) ?? 0) + 1);
    }
  }
};

console.log(`Load test: ${clients} clients for ${seconds}s against ${base}`);
await Promise.all(Array.from({ length: clients }, client));

times.sort((a, b) => a - b);
const pct = (p) => (times.length ? times[Math.min(times.length - 1, Math.floor((p / 100) * times.length))].toFixed(0) : "-");
const failed = [...errors.values()].reduce((sum, n) => sum + n, 0);
console.log(`Requests: ${times.length} ok, ${failed} failed (${((failed / Math.max(1, times.length + failed)) * 100).toFixed(2)}%)`);
console.log(`Throughput: ${(times.length / seconds).toFixed(1)} requests/s`);
console.log(`Response time ms: p50 ${pct(50)}, p95 ${pct(95)}, p99 ${pct(99)}, max ${times.at(-1)?.toFixed(0) ?? "-"}`);
for (const [key, count] of errors) console.log(`  ${count} × ${key}`);
process.exitCode = failed / Math.max(1, times.length + failed) > 0.01 ? 1 : 0;
