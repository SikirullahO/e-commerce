# Builds one Node service from this workspace.
#
#   docker build -f docker/service.Dockerfile --build-arg SERVICE=auth-service -t ebuy-auth .
#   docker run --env-file .env -p 6001:6001 ebuy-auth
#
# SERVICE is one of: api-gateway, auth-service, product-service, order-service,
# agent-service, kafka-service.
#
# Database migrations can be run from any service image:
#   docker run --env-file .env ebuy-auth node scripts/migrate.mjs

FROM node:22-alpine AS base
# The lockfile is maintained with npm 11 (see packageManager in package.json).
RUN npm install -g npm@11.6.4

FROM base AS build
WORKDIR /app
ARG SERVICE

# The lockfile covers every workspace, so install with all of them present.
COPY . .
RUN npm ci --ignore-scripts
RUN node scripts/build-service.mjs ${SERVICE}

FROM base AS runtime
WORKDIR /app
ARG SERVICE
ENV NODE_ENV=production

# Production dependencies only need the root and workspace package.json
# files; the service code comes from the build stage below.
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/apps apps-manifests
RUN for manifest in apps-manifests/*/package.json; do \
      dir="apps/$(basename "$(dirname "$manifest")")"; \
      mkdir -p "$dir" && cp "$manifest" "$dir/package.json"; \
    done \
 && rm -rf apps-manifests \
 && npm ci --omit=dev --ignore-scripts \
 && npm cache clean --force

COPY --from=build /app/apps/${SERVICE}/dist apps/${SERVICE}/dist
# Email templates are read at runtime (only the auth service has them).
COPY --from=build /app/apps/${SERVICE}/src apps/${SERVICE}/src
COPY --from=build /app/scripts/migrate.mjs scripts/migrate.mjs
# Creates the first admin account (see docs/deployment.md).
COPY --from=build /app/scripts/create-admin.mjs scripts/create-admin.mjs
COPY --from=build /app/db db

ENV SERVICE=${SERVICE}
USER node
CMD ["sh", "-c", "exec node --enable-source-maps apps/${SERVICE}/dist/main.js"]
