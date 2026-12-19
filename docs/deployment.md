# Deploying Ebuy

Ebuy runs on one Linux server with Docker. Caddy answers on ports 80 and 443,
gets HTTPS certificates automatically, and passes requests on; everything
else (services, Postgres, Redis) is only reachable inside the server.

```
                 ┌────────────────────────── one server ───────────────────────────┐
 ebuy.ng ───────►│ Caddy ─► user-ui :3000        api-gateway :8081 ─► auth    :6001 │
 seller.ebuy.ng ►│   │   ─► seller-ui :3001             │          ─► product :6002 │
 admin.ebuy.ng ─►│   │   ─► admin-ui :3002              │          ─► order   :6003 │
 api.ebuy.ng ───►│   └──────────────────────────────────┘          ─► agent   :6004 │
 shop domains ──►│   (asks product-service before each new certificate)            │
                 │                       Postgres 17 · Redis 7 (private)            │
                 └──────────────────────────────────────────────────────────────────┘
```

## 1. Before the first deploy

- **Server:** 4 GB RAM, 2 CPUs, 40 GB disk is a sensible start (Ubuntu 24.04,
  Docker Engine with the Compose plugin). Open ports 80 and 443 only, plus SSH.
- **DNS:** point `ebuy.ng`, `www`, `seller`, `admin`, `api` and `shops` at the
  server (A/AAAA records).
- **Accounts and keys:** Paystack live secret key, an SMTP account for email,
  the ImageKit private key, and (for the assistants) an OpenAI key.
- **Legal pages:** the storefront publishes Terms of Service, a Privacy Policy,
  Returns and Refunds, and Seller Terms. Set `COMPANY_NAME`, `COMPANY_ADDRESS`
  and `SUPPORT_EMAIL`, have a lawyer review the text
  (`apps/user-ui/src/app/(routes)/{terms,privacy,returns,seller-terms}`), and
  The policies state your commission, delivery fee, return window and other
  settings, taken from `.env.production` when the storefront is built.
- **Settings:** copy `.env.production.example` to `.env.production` on the
  server and fill it in. Generate secrets with `openssl rand -hex 32`. The file
  is never committed. Each service checks its settings when it starts and
  refuses to run with a missing or unsafe one, naming it in the log.

## 2. First deploy

```sh
git clone <repository> /srv/ebuy && cd /srv/ebuy
cp .env.production.example .env.production   # then fill it in
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.production -f docker-compose.prod.yml ps   # every service "healthy"
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm migrate node scripts/create-admin.mjs
```

The `migrate` container applies database migrations before the services
start, on every deploy.

**Paystack:** in the Paystack dashboard set the webhook URL to
`https://api.<MAIN_DOMAIN>/order/api/webhooks/paystack`. Orders are only
marked paid from verified webhooks and server-side verification, never from
what the browser says.

**A staging server** can run on a Paystack test key: set
`ALLOW_TEST_PAYMENTS=true` (the services log a warning that no real money is
taken).

## 3. Updating

```sh
cd /srv/ebuy && git pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Compare `.env.production` with `.env.production.example` after pulling: a new
required setting stops the build or the service that needs it, naming it. (The
storefront's policies, added 2026-12-19, need `COMPANY_NAME`, `COMPANY_ADDRESS`,
`SUPPORT_EMAIL`, `PLATFORM_COMMISSION_BPS` and `SHIPPING_FLAT_FEE_PER_SHOP`.)

Migrations run first; then each service restarts. Changing a `NEXT_PUBLIC_*`
value or `MAIN_DOMAIN` needs this rebuild, because those are built into the
browser code.

## 4. Backups

`scripts/backup-db.sh` writes `backups/ebuy-<time>.dump`, checks that the dump
can be read back, and keeps 14 days. Run it daily from the server's crontab:

```
15 2 * * * cd /srv/ebuy && ./scripts/backup-db.sh >> backups/backup.log 2>&1
```

Also copy `backups/` off the server every day (another provider or a storage
bucket): a backup on the same disk is lost with the server.

### Restoring

```sh
./scripts/restore-db.sh backups/ebuy-<time>.dump ebuy_restored   # never over the live database
```

Check the copy (`restored N migrations, M orders` is printed), then switch
deliberately: stop the services, connect to the maintenance database
(`docker compose --env-file .env.production -f docker-compose.prod.yml exec postgres psql -U ebuy -d postgres`;
a database cannot be renamed while you are connected to it), run
`ALTER DATABASE ebuy RENAME TO ebuy_old; ALTER DATABASE ebuy_restored RENAME TO ebuy;`
and start the services again. Practise this on a spare server before you need it.

## 5. Watching it

- **Health:** every service answers `GET /health` (database and Redis) inside
  the server, and `docker compose ps` shows it as healthy or unhealthy. Docker
  restarts a service that crashes, but not one that is merely unhealthy, so
  point an uptime monitor (which alerts you) at `https://<MAIN_DOMAIN>/` and
  `https://api.<MAIN_DOMAIN>/gateway-health`.
- **Logs:** `docker compose --env-file .env.production -f docker-compose.prod.yml logs -f --since 1h <service>`.
  Errors are JSON lines with `"level":"error"`.
- **Scheduled jobs** (order expiry, clean-ups, domain checks, AI workflows) run
  once per period across all copies of a service. Their last run and error:
  `SELECT name, last_started_at, last_finished_at, last_error FROM scheduled_job_runs;`
- **The assistants:** the admin dashboard's AI monitoring page shows runs,
  costs and security alerts. Their message limits live in Redis: while Redis
  is down they answer "not available right now" rather than run without
  limits (`"event":"agent_limits_unavailable"` in the agent-service log).

## 6. Housekeeping

- A week after sign-in sessions went live, remove `REFRESH_TOKEN_SECRET` from
  `.env.production` and redeploy (old sign-in cookies are gone by then).
- Rotating `ACCESS_TOKEN_SECRET` signs everyone out once; do it if it may have
  leaked.
- Running a second copy of a service (`--scale order-service=2`) is safe: jobs
  run once, and rate limits (the gateway's and the assistants') are shared
  through Redis.
