# Builds one Node service from this workspace.
#
#   docker build -f docker/service.Dockerfile --build-arg SERVICE=auth-service -t ebuy-auth .
#   docker run --env-file .env -p 6001:6001 ebuy-auth
#
# SERVICE is one of: api-gateway, auth-service, product-service, kafka-service.

FROM node:22-alpine AS base
# The lockfile is maintained with npm 11 (see packageManager in package.json).
RUN npm install -g npm@11.6.4

FROM base AS build
WORKDIR /app
ARG SERVICE

# The lockfile covers every workspace, so install with all of them present.
COPY . .
RUN npm ci --ignore-scripts
# Generating the client does not connect to the database.
RUN DATABASE_URL=mongodb://placeholder/build npx prisma generate \
 && node scripts/build-service.mjs ${SERVICE}

FROM base AS runtime
WORKDIR /app
ARG SERVICE
ENV NODE_ENV=production

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/apps apps-manifests
# Only the workspace package.json files are needed to install production
# dependencies; the sources come from the build stage below.
RUN find apps-manifests -mindepth 2 -maxdepth 2 -name package.json       | while read -r manifest; do           dir="apps/$(basename "$(dirname "$manifest")")";           mkdir -p "$dir" && cp "$manifest" "$dir/package.json";         done  && rm -rf apps-manifests  && npm ci --omit=dev --ignore-scripts  && npm cache clean --force

# The bundle references the generated Prisma client (and its query engine)
# by its original location, so keep the same layout.
COPY --from=build /app/generated generated
COPY --from=build /app/apps/${SERVICE}/dist apps/${SERVICE}/dist
# Email templates are read at runtime (only the auth service has them).
COPY --from=build /app/apps/${SERVICE}/src apps/${SERVICE}/src

ENV SERVICE=${SERVICE}
USER node
CMD ["sh", "-c", "exec node --enable-source-maps apps/${SERVICE}/dist/main.js"]
