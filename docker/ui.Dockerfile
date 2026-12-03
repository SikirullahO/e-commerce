# Builds one Next.js app from this workspace as a small standalone server.
#
#   docker build -f docker/ui.Dockerfile --build-arg APP=user-ui \
#     --build-arg NEXT_PUBLIC_SERVER_URI=https://api.ebuy.ng ... -t ebuy-user-ui .
#
# APP is one of: user-ui (port 3000), seller-ui (3001), admin-ui (3002).
# NEXT_PUBLIC_* values are built into the browser code, so each deployment
# (staging, production) builds its own images.

FROM node:22-alpine AS base
RUN npm install -g npm@11.6.4

FROM base AS build
WORKDIR /app
ARG APP
ARG NEXT_PUBLIC_SERVER_URI
ARG NEXT_PUBLIC_USER_UI_LINK
ARG NEXT_PUBLIC_SELLER_UI_LINK
ARG NEXT_PUBLIC_MAIN_SITE_URL
ARG NEXT_PUBLIC_MAIN_HOSTS
ENV NEXT_TELEMETRY_DISABLED=1

COPY . .
RUN npm ci --ignore-scripts
RUN npm run build -w apps/${APP}

FROM node:22-alpine AS runtime
WORKDIR /app
ARG APP
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0

# The standalone output mirrors the workspace layout: server.js sits under apps/<APP>.
COPY --from=build --chown=node:node /app/apps/${APP}/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/${APP}/.next/static ./apps/${APP}/.next/static
COPY --from=build --chown=node:node /app/apps/${APP}/public ./apps/${APP}/public

ENV APP=${APP}
USER node
CMD ["sh", "-c", "exec node apps/${APP}/server.js"]
