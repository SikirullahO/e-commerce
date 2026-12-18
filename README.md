# Ebuy

Ebuy is a multi-vendor marketplace: buyers shop from many independent sellers,
each running their own shop.

The repository is an npm workspace with Node.js services behind an API gateway
and two Next.js frontends.

| Path | What it is | Port |
| --- | --- | --- |
| `apps/api-gateway` | Express gateway: rate limiting, CORS, proxies `/product/*` to the product service and everything else to the auth service | 8081 |
| `apps/auth-service` | Buyer and seller accounts: registration with email OTP, login, sessions, password reset, shop onboarding | 6001 |
| `apps/product-service` | Products, categories, discount codes, image uploads, search, analytics event intake | 6002 |
| `apps/kafka-service` | Kafka consumer that turns buyer events into user and product analytics | – |
| `apps/user-ui` | Storefront (Next.js) | 3000 |
| `apps/seller-ui` | Seller dashboard (Next.js) | 3001 |
| `apps/auth-service-e2e` | Smoke tests against a running auth service | – |
| `packages/` | Shared code imported as `@packages/*`: PostgreSQL access and repositories (`packages/db`), error classes, auth middleware, Redis/ImageKit clients, Kafka helpers, money and id utilities, form components | – |
| `db/migrations/` | PostgreSQL schema as ordered SQL migrations | – |

The frontends call the gateway only (`NEXT_PUBLIC_SERVER_URI`).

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
docker compose up -d                 # PostgreSQL 55432, Redis 56379, Mailpit 51025
npm run db:migrate                   # creates the schema
npm run dev                          # all services and both apps
```

To start only one side, use `npm run dev:services` or `npm run dev:ui`. To start
a single app, use `npm run dev -w apps/<name>`. Services rebuild and restart when their
source changes.

Emails sent in development (sign-up codes, password resets) are caught by Mailpit
and can be read at http://localhost:58025; nothing reaches real inboxes.

Never commit `.env` files; only the `.env.example` templates are tracked.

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

`SERVICE` is one of `api-gateway`, `auth-service`, `product-service` or
`kafka-service`. Migrations can be run from any of the images:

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
