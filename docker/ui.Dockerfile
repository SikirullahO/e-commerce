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
ARG NEXT_PUBLIC_COMPANY_NAME
ARG NEXT_PUBLIC_COMPANY_ADDRESS
ARG NEXT_PUBLIC_SUPPORT_EMAIL
ARG NEXT_PUBLIC_COMMISSION_BPS
ARG NEXT_PUBLIC_FLAT_DELIVERY_NAIRA
ARG NEXT_PUBLIC_RETURN_WINDOW_DAYS
ARG NEXT_PUBLIC_CASE_ANSWER_DAYS
ARG NEXT_PUBLIC_CASE_ESCALATION_DAYS
ARG NEXT_PUBLIC_ORDER_RESERVATION_MINUTES
ARG NEXT_PUBLIC_AGENT_SESSION_RETENTION_DAYS
ARG NEXT_PUBLIC_AGENT_MEMORY_RETENTION_DAYS
ENV NEXT_TELEMETRY_DISABLED=1

# The storefront's policies must name the business and a contact address,
# and state the commission and delivery fee the services really charge.
RUN if [ "$APP" = "user-ui" ] && { [ -z "$NEXT_PUBLIC_COMPANY_NAME" ] || \
      [ -z "$NEXT_PUBLIC_COMPANY_ADDRESS" ] || [ -z "$NEXT_PUBLIC_SUPPORT_EMAIL" ] || \
      [ -z "$NEXT_PUBLIC_COMMISSION_BPS" ] || [ -z "$NEXT_PUBLIC_FLAT_DELIVERY_NAIRA" ]; }; then \
      echo "Set COMPANY_NAME, COMPANY_ADDRESS, SUPPORT_EMAIL, PLATFORM_COMMISSION_BPS and SHIPPING_FLAT_FEE_PER_SHOP in .env.production: the storefront's policies need them." >&2; \
      exit 1; \
    fi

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
