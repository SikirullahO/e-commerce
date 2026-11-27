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
| `packages/` | Shared code imported as `@packages/*`: error classes, auth middleware, Prisma/Redis/ImageKit clients, Kafka helpers, form components | – |
| `prisma/` | Database schema (Prisma) | – |

The frontends call the gateway only (`NEXT_PUBLIC_SERVER_URI`).

## Requirements

- Node.js 22.12 or newer
- npm 11 (the lockfile is maintained with npm 11; `npm install -g npm@11`)
- Access to MongoDB, Redis, Kafka, SMTP, ImageKit and Stripe (see `.env.example`)

## Getting started

```sh
npm install
cp .env.example .env                 # fill in real values
cp apps/user-ui/.env.example apps/user-ui/.env
cp apps/seller-ui/.env.example apps/seller-ui/.env
npx prisma generate                  # generates the client into generated/prisma
npx prisma db push                   # creates collections and indexes
npm run dev                          # all services and both apps
```

To start only one side, use `npm run dev:services` or `npm run dev:ui`. To start
a single app, use `npm run dev -w apps/<name>`. Services rebuild and restart when their
source changes.

Never commit `.env` files; only the `.env.example` templates are tracked.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run every service and app in watch mode |
| `npm run build` | Build all services (esbuild, `apps/<service>/dist`) and apps (`next build`) |
| `npm run typecheck` | Type-check every workspace, including tests |
| `npm test` | Unit tests for the services |
| `npm run e2e` | Auth service smoke tests (start the auth service first) |
| `npm run start -w apps/<name>` | Run a built service or app |

## Docker

Each Node service is built with the same Dockerfile:

```sh
docker build -f docker/service.Dockerfile --build-arg SERVICE=auth-service -t ebuy-auth .
docker run --env-file .env -p 6001:6001 ebuy-auth
```

`SERVICE` is one of `api-gateway`, `auth-service`, `product-service` or
`kafka-service`.

## Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) installs dependencies, generates
the Prisma client, type-checks, runs the unit tests and builds everything on
pushes to `main` and `refactor/**` branches and on pull requests.
