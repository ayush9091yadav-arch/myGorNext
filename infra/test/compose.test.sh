#!/usr/bin/env bash
# Static checks on the compose files plus the non-root check on the built images.
# Images must already be built (see infra/README.md). Usage: infra/test/compose.test.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

fail() { echo "FAIL: $*" >&2; exit 1; }

# Dummy values only, so `compose config` can interpolate the required variables.
export PORTAL_ORIGINS=https://example.test DATABASE_URL_API=postgres://x DATABASE_URL_AUTH=postgres://x \
  REDIS_PASSWORD=x CORE_VM_ADDR=127.0.0.1 POSTGRES_PASSWORD=x DATABASE_URL_SYNC=postgres://x \
  REDIS_URL=redis://x SAP_SQL_HOST=x SAP_SQL_DB=x SAP_SQL_USER=x SAP_SQL_PASSWORD=x

docker compose -f infra/compose/dmz.yml config -q || fail "dmz.yml invalid"
docker compose -f infra/compose/core.yml config -q || fail "core.yml invalid"

if grep -nE 'SAP_|XCELERATE' infra/compose/dmz.yml; then fail "dmz.yml mentions SAP_/XCELERATE"; fi
grep -q 'replicas: 4' infra/compose/dmz.yml || fail "api must run 4 replicas"

for img in mygronext-api mygronext-sync-worker; do
  user=$(docker image inspect "$img:latest" --format '{{.Config.User}}')
  [ "$user" = "node" ] || fail "$img runs as '$user', expected node"
done

echo "compose.test.sh: PASS"
