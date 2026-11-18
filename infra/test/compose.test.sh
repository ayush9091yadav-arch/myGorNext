#!/usr/bin/env bash
# Static checks on the compose files plus the non-root check on the built images.
# Images must already be built (see infra/README.md). Usage: infra/test/compose.test.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

fail() { echo "FAIL: $*" >&2; exit 1; }

# Dummy values only, so `compose config` can interpolate the required variables.
export PORTAL_ORIGINS=https://example.test DATABASE_URL_API=postgres://x DATABASE_URL_AUTH=postgres://x \
  REDIS_PASSWORD=x CORE_VM_ADDR=127.0.0.1 POSTGRES_PASSWORD=x DATABASE_URL_SYNC=postgres://x \
  SAP_SQL_HOST=x SAP_SQL_DB=x SAP_SQL_USER=x SAP_SQL_PASSWORD=x

docker compose -f infra/compose/dmz.yml config -q || fail "dmz.yml invalid"
docker compose -f infra/compose/core.yml config -q || fail "core.yml invalid"

if grep -nE 'SAP_|XCELERATE' infra/compose/dmz.yml; then fail "dmz.yml mentions SAP_/XCELERATE"; fi
grep -q 'replicas: 4' infra/compose/dmz.yml || fail "api must run 4 replicas"
grep -qE 'location = /v1/ready \{' infra/nginx/portal.conf || fail "nginx must hide /v1/ready"

# Hardening on every service of both files (postgres is exempt from read_only: it writes its data dir).
for f in dmz core; do
  docker compose -f "infra/compose/$f.yml" config --format json | python3 -I -c '
import json, sys
f = sys.argv[1]
bad = []
for name, s in json.load(sys.stdin)["services"].items():
    if "healthcheck" not in s: bad.append(name + ": healthcheck")
    if name == "postgres": continue
    if s.get("read_only") is not True: bad.append(name + ": read_only")
    if not any(t.get("target") == "/tmp" for t in s.get("volumes", []) if t.get("type") == "tmpfs") and "/tmp" not in s.get("tmpfs", []): bad.append(name + ": tmpfs /tmp")
    if s.get("cap_drop") != ["ALL"]: bad.append(name + ": cap_drop ALL")
if bad: print("FAIL " + f + ": " + ", ".join(bad), file=sys.stderr); sys.exit(1)
' "$f" || exit 1
done

for img in mygronext-api mygronext-sync-worker; do
  user=$(docker image inspect "$img:latest" --format '{{.Config.User}}')
  [ "$user" = "node" ] || fail "$img runs as '$user', expected node"
done

echo "compose.test.sh: PASS"
