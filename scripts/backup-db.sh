#!/usr/bin/env bash
# Postgres backup via pg_dump (custom format). Requires DATABASE_URL and pg_dump on PATH.
# Usage: DATABASE_URL=... scripts/backup-db.sh [output_dir]
set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  echo "error: DATABASE_URL is not set" >&2
  exit 1
fi

OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$OUT_DIR/nyx-$STAMP.dump"

# Never echo DATABASE_URL; pg_dump reads it from the environment.
pg_dump --format=custom --no-owner --no-privileges --file="$OUT_FILE" "$DATABASE_URL"
chmod 600 "$OUT_FILE"
echo "backup written: $OUT_FILE"
echo "restore with: pg_restore --clean --no-owner --dbname=<target-url> $OUT_FILE"
