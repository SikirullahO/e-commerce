#!/bin/sh
# Backs up the production database to backups/ebuy-<UTC time>.dump (custom
# format, compressed) and keeps the last KEEP_DAYS days. Run daily from the
# server's cron, from the repository folder:
#
#   15 2 * * * cd /srv/ebuy && ./scripts/backup-db.sh >> backups/backup.log 2>&1
#
# Copy backups/ off the server too (another provider or bucket): a backup
# on the same disk does not survive losing the server.
#
# Restore with scripts/restore-db.sh.
set -eu

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
# Compose needs the settings file to read the compose file (MAIN_DOMAIN, ...).
ENV_FILE="${ENV_FILE:-.env.production}"
KEEP_DAYS="${KEEP_DAYS:-14}"
DIR="${BACKUP_DIR:-backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$DIR/ebuy-$STAMP.dump"

mkdir -p "$DIR"
# A failed run leaves nothing half-written behind.
trap 'rm -f "$FILE.partial"' EXIT
# Written under a temporary name first, so a failed dump never looks like a good backup.
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres pg_dump -U ebuy -d ebuy --format=custom --no-owner > "$FILE.partial"
# A dump that pg_restore cannot list is not a backup.
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres pg_restore --list < "$FILE.partial" > /dev/null
mv "$FILE.partial" "$FILE"

find "$DIR" -name 'ebuy-*.dump' -mtime +"$KEEP_DAYS" -delete
echo "$(date -u +%FT%TZ) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"
