#!/usr/bin/env bash
# Restore drill: decrypt a backup into a throwaway postgres:17.12 container, restore it with its
# owners and grants (the four portal roles created empty, NOLOGIN), then run restore-check.sh
# (migrations, forced RLS, grants, a no-firm read as portal_api). Ruling 166.
# Usage: restore-test.sh <file.dump.age> <age-identity-file> [restore-check options]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
file="${1:?usage: restore-test.sh <file> <age-identity-file>}"
identity="${2:?usage: restore-test.sh <file> <age-identity-file>}"
shift 2
image="postgres:17.12@sha256:0d938e975177bef9f1f61f3f9dbcf2e0aa0a139568f66d3415ed8892eb97f6ac"
name="mygronext-restore-test-$$"
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$name" -e POSTGRES_PASSWORD="$(head -c 18 /dev/urandom | base64 | tr -dc a-zA-Z0-9)" \
  -e POSTGRES_DB=restore --network none "$image" >/dev/null
for _ in $(seq 1 60); do
  docker exec "$name" pg_isready -U postgres -d restore >/dev/null 2>&1 && break
  sleep 1
done
# The server restarts once after init; wait until a real query works.
for _ in $(seq 1 60); do
  docker exec "$name" psql -U postgres -d restore -Atc 'select 1' >/dev/null 2>&1 && break
  sleep 1
done

# Owners, policies and grants name the four portal roles; they must exist for pg_restore.
for r in portal_owner portal_api portal_auth portal_sync; do
  docker exec "$name" psql -U postgres -d restore -qc "create role $r nologin"
done
docker exec "$name" psql -U postgres -d restore -qc "alter role portal_sync bypassrls"

age -d -i "$identity" "$file" | docker exec -i "$name" pg_restore -U postgres -d restore --exit-on-error

"$here/restore-check.sh" "$name" restore "$@"
echo "restore ok"
