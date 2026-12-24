#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${DATA_DIR:-/var/lib/shashitech}"
DB_FILE="${DATA_DIR}/shashitech.sqlite"
BACKUP_DIR="${DATA_DIR}/backups"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
TARGET="${BACKUP_DIR}/shashitech-cron-${STAMP}.sqlite"

if [ -f "$DB_FILE" ]; then
  sqlite3 "$DB_FILE" ".backup '${TARGET}'"
  echo "[backup] Created ${TARGET}"
else
  echo "[backup] Database not found at ${DB_FILE}"
  exit 0
fi

find "$BACKUP_DIR" -name 'shashitech-cron-*.sqlite' -type f -mtime +"$KEEP_DAYS" -delete
