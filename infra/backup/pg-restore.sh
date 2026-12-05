#!/usr/bin/env bash
# Real restore (disaster recovery or a rehearsal copy), Ruling 166: decrypt a backup into a NEW
# database on the core Postgres container, keeping owners and grants, then run restore-check.sh.
# It never writes into an existing database; switching the portal to the restored copy is a
# separate, deliberate step (docs/deploy/rollback-runbook.md, "Restore from a backup").
# The portal roles (and portal_pooler, PgBouncer's lookup login) must exist (run the migrate service's `bootstrap` first on a new cluster).
# Usage: pg-restore.sh <file.dump.age> <age-identity-file> <postgres-container> <new-db-name> [restore-check options]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
file="${1:?usage: pg-restore.sh <file> <identity> <container> <new-db>}"
identity="${2:?usage: pg-restore.sh <file> <identity> <container> <new-db>}"
container="${3:?usage: pg-restore.sh <file> <identity> <container> <new-db>}"
target="${4:?usage: pg-restore.sh <file> <identity> <container> <new-db>}"
shift 4
[[ "$target" =~ ^[a-z][a-z0-9_]{0,62}$ ]] || { echo "the new database name must be plain lower case" >&2; exit 2; }
[ "$target" != "mygronext" ] || { echo "refusing: restore into a new database, never over mygronext" >&2; exit 1; }
q() { docker exec "$container" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres -Atc "$1"; }

[ -z "$(q "select 1 from pg_database where datname = '$target'")" ] ||
  { echo "refusing: database $target already exists" >&2; exit 1; }
for r in portal_owner portal_api portal_auth portal_sync portal_pooler; do
  [ "$(q "select count(*) from pg_roles where rolname = '$r'")" = "1" ] ||
    { echo "role $r is missing: run the migrate service's bootstrap first" >&2; exit 1; }
done

q "create database $target"
if ! age -d -i "$identity" "$file" | docker exec -i "$container" pg_restore -U postgres -d "$target" --exit-on-error; then
  echo "restore failed; the partial database $target is left for inspection (drop it when done)" >&2
  exit 1
fi
"$here/restore-check.sh" "$container" "$target" "$@"
echo "restored into $target"
