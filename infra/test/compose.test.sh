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
grep -qE 'location = /v1/ready \{' infra/nginx/portal.conf.template || fail "nginx must hide /v1/ready"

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

# Task 12c: the rendered CSP allows the slides CDN, with the nginx container as hardened as in
# dmz.yml (read-only, conf.d on tmpfs for the rendered template).
csp_of() {
  docker rm -f mygronext-csp-check >/dev/null 2>&1 || true
  docker run -d --name mygronext-csp-check --read-only --tmpfs /tmp \
    --tmpfs '/etc/nginx/conf.d:uid=101,gid=101,mode=0755' --cap-drop ALL \
    -e SLIDES_CDN_ORIGIN="$1" -e NGINX_ENVSUBST_FILTER='^SLIDES_CDN_ORIGIN$' \
    -v "$PWD/infra/nginx/portal.conf.template:/etc/nginx/templates/default.conf.template:ro" \
    -v "$PWD/infra/nginx/15-check-slides-origin.sh:/docker-entrypoint.d/15-check-slides-origin.sh:ro" \
    nginxinc/nginx-unprivileged:1.27-alpine >/dev/null
  sleep 2
  docker exec mygronext-csp-check wget -qS -O /dev/null http://127.0.0.1:8080/nginx-health 2>&1 |
    grep -i 'content-security-policy' || true
  docker rm -f mygronext-csp-check >/dev/null
}
csp_of https://cdn.example.test | grep -q "img-src 'self' https://cdn.example.test;" ||
  fail "CSP img-src must allow SLIDES_CDN_ORIGIN"
csp_of '' | grep -q "img-src 'self' ;" || fail "CSP img-src without a CDN must be 'self' only"
# 12c review M3: a bad origin stops nginx before the template is rendered.
docker rm -f mygronext-csp-bad >/dev/null 2>&1 || true
if docker run --rm --name mygronext-csp-bad --read-only --tmpfs /tmp \
  --tmpfs '/etc/nginx/conf.d:uid=101,gid=101,mode=0755' --cap-drop ALL \
  -e "SLIDES_CDN_ORIGIN=https://cdn.example.test; script-src *" \
  -e NGINX_ENVSUBST_FILTER='^SLIDES_CDN_ORIGIN$' \
  -v "$PWD/infra/nginx/portal.conf.template:/etc/nginx/templates/default.conf.template:ro" \
  -v "$PWD/infra/nginx/15-check-slides-origin.sh:/docker-entrypoint.d/15-check-slides-origin.sh:ro" \
  nginxinc/nginx-unprivileged:1.27-alpine nginx -t >/dev/null 2>&1; then
  fail "nginx must refuse to start with a bad SLIDES_CDN_ORIGIN"
fi

for img in mygronext-api mygronext-sync-worker; do
  user=$(docker image inspect "$img:latest" --format '{{.Config.User}}')
  [ "$user" = "node" ] || fail "$img runs as '$user', expected node"
done

echo "compose.test.sh: PASS"
