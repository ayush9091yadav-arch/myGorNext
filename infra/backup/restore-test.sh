#!/usr/bin/env bash
# Restore drill: decrypt a backup into a throwaway postgres:17 container and prove it restores.
# Usage: restore-test.sh <file.dump.age> <age-identity-file>
set -euo pipefail

file="${1:?usage: restore-test.sh <file> <age-identity-file>}"
identity="${2:?usage: restore-test.sh <file> <age-identity-file>}"
name="mygronext-restore-test-$$"
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$name" -e POSTGRES_PASSWORD=restore_test_pw -e POSTGRES_DB=restore postgres:17 >/dev/null
for _ in $(seq 1 60); do
  docker exec "$name" pg_isready -U postgres -d restore >/dev/null 2>&1 && break
  sleep 1
done
# The server restarts once after init; wait until a real query works.
for _ in $(seq 1 60); do
  docker exec "$name" psql -U postgres -d restore -Atc 'select 1' >/dev/null 2>&1 && break
  sleep 1
done

# Policies and grants name the four portal roles; they must exist for pg_restore.
for r in portal_owner portal_api portal_auth portal_sync; do
  docker exec "$name" psql -U postgres -d restore -qc "create role $r nologin"
done

age -d -i "$identity" "$file" | docker exec -i "$name" pg_restore -U postgres -d restore --no-owner --exit-on-error

count=$(docker exec "$name" psql -U postgres -d restore -Atc 'select count(*) from core.firm')
echo "restore ok: core.firm rows = $count"
