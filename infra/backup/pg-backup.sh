#!/usr/bin/env bash
# Encrypted Postgres backup: pg_dump -Fc | age -> <out-dir>/portal-YYYYMMDD-HHMMSS.dump.age
# Two ways to reach the database (Ruling 165):
#   BACKUP_CONTAINER=<postgres container>  pg_dump runs inside the core Postgres container as
#       `postgres` over its local socket (the pg_hba `local ... postgres trust` rule). Nothing
#       leaves the VM unencrypted; the pilot's backup identity. Database: BACKUP_DB (mygronext).
#   BACKUP_DATABASE_URL=postgres://user@host/db  pg_dump on this host; the URL must not embed a
#       password (use PGPASSFILE or PGPASSWORD) and the role must bypass RLS to read dealer.*.
# Always: BACKUP_AGE_PUBKEY=age1...  (the identity, the private key, is kept OFF the VM).
# Usage: pg-backup.sh <out-dir>
# Plaintext never touches disk. Any failure (dump, encrypt, write) exits non-zero and leaves no file.
set -euo pipefail

out_dir="${1:?usage: pg-backup.sh <out-dir>}"
: "${BACKUP_AGE_PUBKEY:?set BACKUP_AGE_PUBKEY}"
container="${BACKUP_CONTAINER:-}"
db="${BACKUP_DB:-mygronext}"

if [ -n "$container" ]; then
  [[ "$db" =~ ^[a-z0-9_]{1,63}$ ]] || { echo "BACKUP_DB must be a plain database name" >&2; exit 1; }
  dump() { docker exec "$container" pg_dump -U postgres -Fc --dbname="$db"; }
else
  : "${BACKUP_DATABASE_URL:?set BACKUP_CONTAINER or BACKUP_DATABASE_URL}"
  case "$BACKUP_DATABASE_URL" in
    *://*:*@*) echo "BACKUP_DATABASE_URL must not embed a password; use PGPASSFILE or PGPASSWORD" >&2; exit 1 ;;
  esac
  dump() { pg_dump -Fc --dbname="$BACKUP_DATABASE_URL"; }
fi

umask 077
mkdir -p "$out_dir"
final="$out_dir/portal-$(date +%Y%m%d-%H%M%S).dump.age"
tmp="$final.partial"
trap 'rm -f "$tmp"' EXIT

dump | age -r "$BACKUP_AGE_PUBKEY" -o "$tmp"

# pipefail made a failed pg_dump abort above; guard against an empty file too.
[ -s "$tmp" ] || { echo "backup is empty" >&2; exit 1; }
mv -n "$tmp" "$final"
[ ! -e "$tmp" ] || { echo "refusing to overwrite $final" >&2; exit 1; }
echo "$final"
