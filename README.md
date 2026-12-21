# Ebuy

A multi-vendor marketplace for Nigeria: buyers shop from many independent
sellers in one cart, pay online with Paystack or on delivery, and follow each
shop's part of the order to their door. Sellers run their own shop, and an
admin team oversees orders, payouts and disputes. Two AI assistants help
buyers shop and help sellers run their business.

> **Demo video:** _link coming soon_ · **Live demo:** _being deployed_
> (payments run in Paystack test mode; no real money moves)

## Features

**Buyers (storefront)**
- Search and browse products and shops, wishlist, cart across many shops
- Checkout with delivery prices per shop, discount codes, and Paystack or pay on delivery
- Order tracking per shop, cancellations, returns and disputes, messages with sellers
- A shopping assistant that searches the catalogue and fills the cart, asking before it acts

**Sellers (Seller Centre)**
- Create and edit products with images, sizes, colours and stock; drafts; discount codes
- Orders to pack and ship, payouts after a 5% commission, delivery prices by state
- Returns and disputes, buyer messages, reviews, low-stock alerts, custom shop domains
- A business assistant that reports on sales and stock and proposes changes for approval

**Admins**
- All orders and sellers; decide disputes with a full or partial refund, or payment to the seller

**Under the hood**
- Payments are only marked paid after Paystack confirms them (verified webhook, never the browser)
- Money as integer kobo, stock and payouts changed in database transactions with row locks
- Sign-in sessions with rotation and per-device sign-out; rate limits; sanitised rich text
- Published Terms, Privacy Policy (NDPA 2023), Returns and Seller Terms built from the live settings

## Tech

TypeScript throughout · Next.js and React (three sites) · Node.js and Express
services behind an API gateway · PostgreSQL with parameterised SQL and
ordered migrations · Redis · Paystack · ImageKit · OpenAI (assistants) ·
Docker Compose and Caddy for production · Jest, and Playwright browser tests
against the built stack · GitHub Actions CI

**Tests:** about 650 automated tests (unit, database and browser) run on every push.

## Architecture

The repository is an npm workspace. The sites call the gateway only
(`NEXT_PUBLIC_SERVER_URI`), and the gateway forwards to the services.

| Path | What it is | Port |
| --- | --- | --- |
| `apps/api-gateway` | Express gateway: rate limiting, CORS, routes each request to its service | 8081 |
| `apps/auth-service` | Buyer and seller accounts: email codes, sign-in sessions, password reset, shops | 6001 |
| `apps/product-service` | Products, categories, discount codes, images, search, reviews | 6002 |
| `apps/order-service` | Cart, checkout, Paystack payments and webhooks, orders, payouts, returns and disputes | 6003 |
| `apps/agent-service` | The shopping and business assistants | 6004 |
| `apps/kafka-service` | Optional analytics consumer (not needed to run the marketplace) | – |
| `apps/user-ui` | Storefront (Next.js) | 3000 |
| `apps/seller-ui` | Seller Centre (Next.js) | 3001 |
| `apps/admin-ui` | Admin dashboard (Next.js) | 3002 |
| `apps/web-e2e` | Playwright browser tests with fake Paystack, ImageKit and AI model | – |
| `packages/` | Shared code: database repositories, payments, agents, auth middleware, components | – |
| `db/migrations/` | PostgreSQL schema as ordered SQL migrations | – |
| `docs/` | Deployment guide, roadmap, assistant specification | – |

## Requirements

- Node.js 22.12 or newer
- npm 11 (the lockfile is maintained with npm 11; `npm install -g npm@11`)
- Docker, for the local PostgreSQL, Redis and Mailpit in `docker-compose.yml`
- An ImageKit account and Paystack test keys (see `.env.example`); Kafka is optional

## Getting started

```sh
npm install
cp .env.example .env                 # fill in real values
cp apps/user-ui/.env.example apps/user-ui/.env
cp apps/seller-ui/.env.example apps/seller-ui/.env
cp apps/admin-ui/.env.example apps/admin-ui/.env
docker compose up -d                 # PostgreSQL 55432, Redis 56379, Mailpit 51025
npm run db:migrate                   # creates the schema
npm run dev                          # all services and the three sites
```

To start only one side, use `npm run dev:services` or `npm run dev:ui`. To start
a single app, use `npm run dev -w apps/<name>`. Services rebuild and restart when their
source changes.

Emails sent in development (sign-up codes, password resets) are caught by Mailpit
and can be read at http://localhost:58025; nothing reaches real inboxes.

Never commit `.env` files; only the `.env.example` templates are tracked.

### Demo catalogue

`SEED_DEMO_PASSWORD=... npm run db:seed-demo` fills an empty store with two
verified shops and 24 products, each with a matching photo copied into your
ImageKit library. Sign in to the seller site as `yaba.style@example.com` or
`mama.home@example.com` with that password. Running it again makes the demo
visible again without touching prices, stock or seller edits. The photos are
from [Unsplash](https://unsplash.com) under the
[Unsplash License](https://unsplash.com/license).

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run every service and app in watch mode |
| `npm run build` | Build all services (esbuild, `apps/<service>/dist`) and apps (`next build`) |
| `npm run typecheck` | Type-check every workspace, including tests |
| `npm test` | Unit tests for the services |
| `npm run test:db` | Data layer and Redis integration tests (recreates a disposable `ebuy_test` database) |
| `npm run e2e` | Auth service smoke tests (start the auth service first) |
| `npm run e2e:web` | Browser tests (Playwright) against the built stack and all three sites, with its own `ebuy_e2e` database, a fake AI model and a fake Paystack: shopping assistant, checkout (online, cancelled, pay on delivery), seller orders, admin orders and sellers. Run `npm run build` first, stop `npm run dev` (same ports); once: `npx playwright install chromium` |
| `npm run db:migrate` | Apply pending SQL migrations from `db/migrations` |
| `npm run db:status` | List applied and pending migrations |
| `npm run db:seed-demo` | Add the demo shops and products with photos (needs `SEED_DEMO_PASSWORD` and ImageKit) |
| `npm run start -w apps/<name>` | Run a built service or app |

## Data layer

All data lives in PostgreSQL and is accessed with parameterized SQL through
the repositories in `packages/db/repositories`. Money is stored as integer
minor units with a currency code, timestamps as `timestamptz` (UTC), and ids
as UUIDs. Schema changes are new files in `db/migrations`; never edit a
migration that has been applied (the runner checks their checksums).

## Docker

Each Node service is built with the same Dockerfile:

```sh
docker build -f docker/service.Dockerfile --build-arg SERVICE=auth-service -t ebuy-auth .
docker run --env-file .env -p 6001:6001 ebuy-auth
```

`SERVICE` is one of `api-gateway`, `auth-service`, `product-service`,
`order-service`, `agent-service` or `kafka-service`. For a full production
deployment with HTTPS, see `docs/deployment.md`. Migrations can be run from any of the images:

```sh
docker run --env-file .env ebuy-auth node scripts/migrate.mjs
```

## Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) installs dependencies,
type-checks, lints, runs the unit tests and the data layer tests against
PostgreSQL and Redis, builds everything, then runs the browser tests and the
auth service end-to-end tests against the built services, on pushes to `main`
and `refactor/**` branches and on pull requests. A failed browser test uploads
its report (screenshots and traces) as an artifact.
