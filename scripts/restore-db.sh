#!/bin/sh
# Restores a backup made by scripts/backup-db.sh into a database.
#
#   ./scripts/restore-db.sh backups/ebuy-20261203T021500Z.dump ebuy_restore_check
#
# The target database is created fresh and must not exist yet, so a restore
# can never overwrite the live database by accident. Check the copy, then
# switch to it deliberately (see docs/deployment.md, "Restoring").
set -eu

DUMP="${1:?usage: restore-db.sh <backup file> <new database name>}"
TARGET="${2:?usage: restore-db.sh <backup file> <new database name>}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
# Compose needs the settings file to read the compose file (MAIN_DOMAIN, ...).
ENV_FILE="${ENV_FILE:-.env.production}"

case "$TARGET" in
  ebuy) echo "Refusing to restore over the live database 'ebuy'. Choose a new name." >&2; exit 1 ;;
  *[!a-z0-9_]*) echo "Database names may use a-z, 0-9 and _ only." >&2; exit 1 ;;
esac

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres createdb -U ebuy "$TARGET"
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres pg_restore -U ebuy -d "$TARGET" --no-owner --exit-on-error < "$DUMP"
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres psql -U ebuy -d "$TARGET" -tAc \
  "SELECT 'restored ' || count(*) || ' migrations, ' || (SELECT count(*) FROM orders) || ' orders' FROM schema_migrations"
