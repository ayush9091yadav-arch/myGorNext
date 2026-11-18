#!/usr/bin/env bash
# Encrypted Postgres backup: pg_dump -Fc | age -> <out-dir>/portal-YYYYMMDD-HHMMSS.dump.age
# Usage: BACKUP_DATABASE_URL=postgres://user@host/db BACKUP_AGE_PUBKEY=age1... pg-backup.sh <out-dir>
# The URL must not contain a password: use PGPASSFILE (preferred) or PGPASSWORD in the environment.
# Plaintext never touches disk. Any failure (dump, encrypt, write) exits non-zero and leaves no file.
set -euo pipefail

out_dir="${1:?usage: pg-backup.sh <out-dir>}"
: "${BACKUP_DATABASE_URL:?set BACKUP_DATABASE_URL}"
: "${BACKUP_AGE_PUBKEY:?set BACKUP_AGE_PUBKEY}"

case "$BACKUP_DATABASE_URL" in
  *://*:*@*) echo "BACKUP_DATABASE_URL must not embed a password; use PGPASSFILE or PGPASSWORD" >&2; exit 1 ;;
esac

mkdir -p "$out_dir"
final="$out_dir/portal-$(date +%Y%m%d-%H%M%S).dump.age"
tmp="$final.partial"
trap 'rm -f "$tmp"' EXIT

pg_dump -Fc --dbname="$BACKUP_DATABASE_URL" | age -r "$BACKUP_AGE_PUBKEY" -o "$tmp"

# pipefail made a failed pg_dump abort above; guard against an empty file too.
[ -s "$tmp" ] || { echo "backup is empty" >&2; exit 1; }
mv -n "$tmp" "$final"
[ ! -e "$tmp" ] || { echo "refusing to overwrite $final" >&2; exit 1; }
echo "$final"
