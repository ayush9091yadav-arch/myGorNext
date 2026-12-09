#!/usr/bin/env bash
# Static checks on the compose files plus checks on the three built images.
# Usage: MYGRONEXT_TAG=<tag> infra/test/compose.test.sh   (images built as in infra/README.md)
set -euo pipefail
cd "$(dirname "$0")/../.."

fail() { echo "FAIL: $*" >&2; exit 1; }
: "${MYGRONEXT_TAG:?set MYGRONEXT_TAG to the tag of the built images}"
tag="$MYGRONEXT_TAG"

# Dummy values only, so `compose config` can interpolate the required variables.
# shellcheck disable=SC2046
export $(grep -hoE '^[A-Z0-9_]+=' infra/env/dmz.env.example infra/env/core.env.example | sort -u | sed 's/=$/=x/')
export MYGRONEXT_TAG="$tag" CORE_VM_ADDR=127.0.0.1 CORE_DOCKER_SUBNET=172.30.0.0/24 CORE_WORKER_IP=172.30.0.10

docker compose -f infra/compose/dmz.yml config -q || fail "dmz.yml invalid"
docker compose -f infra/compose/core.yml config -q || fail "core.yml invalid"
docker compose -f infra/compose/core.yml --profile tools config -q || fail "core.yml (tools) invalid"

if grep -nE 'SAP_|XCELERATE' infra/compose/dmz.yml; then fail "dmz.yml mentions SAP_/XCELERATE"; fi
# Ruling 282: no PDF store in production compose; MinIO is for development and the rehearsal.
if grep -nE '^ +image: .*minio|^  (minio|pdf-store)[a-z-]*:' infra/compose/dmz.yml infra/compose/core.yml; then fail "a PDF store in production compose"; fi
grep -q 'PDF_SOURCE: ${PDF_SOURCE:?' infra/compose/core.yml || fail "core.yml must require PDF_SOURCE"
grep -q 'replicas: 4' infra/compose/dmz.yml || fail "api must run 4 replicas"
grep -qE 'location = /v1/ready \{' infra/nginx/portal.conf.template || fail "nginx must hide /v1/ready"
grep -qE '^log_format mgn_main .*\$uri' infra/nginx/portal.conf.template || fail "nginx access log must use the query-free log_format"
grep -qE 'upgrade-insecure-requests' infra/nginx/portal.conf.template || fail "nginx CSP must upgrade insecure requests"

# Ruling 162: no floating tags. Third-party images are pinned by digest, ours by release tag.
for f in infra/compose/dmz.yml infra/compose/core.yml; do
  while read -r img; do
    case "$img" in
      mygronext-*:'${MYGRONEXT_TAG:?set MYGRONEXT_TAG}') ;;
      *@sha256:[0-9a-f]*) [ "${#img}" -gt 71 ] || fail "$f: short digest $img" ;;
      *) fail "$f: image not pinned: $img" ;;
    esac
  done < <(sed -nE 's/^ +image: +//p' "$f")
done
for f in apps/api/Dockerfile apps/sync-worker/Dockerfile apps/web/Dockerfile; do
  if grep -E '^FROM ' "$f" | grep -vqE '@sha256:[0-9a-f]{64}'; then fail "$f: base image not pinned by digest"; fi
done

# Hardening on every service of both files (postgres writes its data dir: no read_only, but it
# runs as uid 999 with every capability dropped, Ruling 160).
for f in dmz core; do
  docker compose -f "infra/compose/$f.yml" --profile tools config --format json | python3 -I -c '
import json, sys
f = sys.argv[1]
bad = []
for name, s in json.load(sys.stdin)["services"].items():
    if "healthcheck" not in s: bad.append(name + ": healthcheck")
    if s.get("cap_drop") != ["ALL"]: bad.append(name + ": cap_drop ALL")
    lg = s.get("logging", {})
    if name in ("api", "sync-worker", "nginx", "postgres"):
        # Push review 09-12: the host journal, so the logs outlive a new container (each release).
        if lg.get("driver") != "journald" or lg.get("options", {}).get("tag") != "mygronext-" + name:
            bad.append(name + ": journald log with tag mygronext-" + name)
    elif lg.get("options", {}).get("max-size") != "10m": bad.append(name + ": log rotation")
    if "no-new-privileges:true" not in s.get("security_opt", []): bad.append(name + ": no-new-privileges")
    if not s.get("mem_limit"): bad.append(name + ": mem_limit")
    if not s.get("pids_limit"): bad.append(name + ": pids_limit")
    if name == "redis":
        ep = " ".join(s.get("entrypoint", []))
        if "--maxmemory 256mb" not in ep or "--maxmemory-policy noeviction" not in ep: bad.append("redis: maxmemory + noeviction")
    if name == "postgres":
        if s.get("user") != "999:999": bad.append("postgres: user 999:999")
        cmd = " ".join(s.get("command", []))
        for flag in ["ssl=on", "log_statement=none", "log_min_duration_statement=-1",
                     "log_min_error_statement=panic", "log_parameter_max_length=0",
                     "log_parameter_max_length_on_error=0", "log_error_verbosity=terse"]:
            if flag not in cmd: bad.append("postgres: -c " + flag)
        if s.get("environment", {}).get("POSTGRES_DB") != "mygronext": bad.append("postgres: POSTGRES_DB")
        continue
    if s.get("read_only") is not True: bad.append(name + ": read_only")
    if not any(t.get("target") == "/tmp" for t in s.get("volumes", []) if t.get("type") == "tmpfs") and "/tmp" not in s.get("tmpfs", []): bad.append(name + ": tmpfs /tmp")
    for p in s.get("ports", []):
        if p.get("host_ip") in (None, "", "0.0.0.0", "::"): bad.append(name + ": port published on every address")
if bad: print("FAIL " + f + ": " + ", ".join(bad), file=sys.stderr); sys.exit(1)
' "$f" || exit 1
done

# The provisioning receiver is published on the core VM address only, bound to the fixed worker IP.
docker compose -f infra/compose/core.yml config --format json | python3 -I -c '
import json, sys
w = json.load(sys.stdin)["services"]["sync-worker"]
ports = [(p.get("host_ip"), p.get("published"), p.get("target")) for p in w.get("ports", [])]
assert ports == [("127.0.0.1", "4102", 4102)], ports
assert w["environment"]["PROVISIONING_HOST"] == "172.30.0.10", w["environment"]["PROVISIONING_HOST"]
assert w["networks"]["core"]["ipv4_address"] == "172.30.0.10"
' || fail "provisioning port or worker address wrong"

# PgBouncer (docs/connection-pooler.md): published on the core VM address only, TLS both ways,
# transaction pooling, one database; the API's request pools on it, its LISTEN direct.
docker compose -f infra/compose/core.yml config --format json | python3 -I -c '
import json, sys
s = json.load(sys.stdin)["services"]
b = s["pgbouncer"]
ports = [(p.get("host_ip"), p.get("published"), p.get("target")) for p in b.get("ports", [])]
assert ports == [("127.0.0.1", "6432", 6432)], ports
assert b.get("user") == "70:70", b.get("user")
assert list(b["networks"]) == ["core"], b["networks"]
' || fail "pgbouncer service wrong"
ini=infra/pgbouncer/pgbouncer.ini
for line in 'pool_mode = transaction' 'auth_type = scram-sha-256' 'auth_user = portal_pooler' \
  'client_tls_sslmode = require' 'server_tls_sslmode = verify-full' 'server_reset_query_always = 0' \
  'mygronext = host=postgres port=5432 dbname=mygronext'; do
  grep -qxF "$line" "$ini" || fail "pgbouncer.ini: missing '$line'"
done
if grep -qE '^\* *=' "$ini"; then fail "pgbouncer.ini: a wildcard database in production"; fi
if grep -qE '^admin_users' "$ini"; then fail "pgbouncer.ini: an admin user (stats_users only)"; fi
docker compose -f infra/compose/dmz.yml config --format json | python3 -I -c '
import json, sys
e = json.load(sys.stdin)["services"]["api"]["environment"]
for k in ("DATABASE_URL_API", "DATABASE_URL_AUTH"):
    assert ":6432/mygronext?sslmode=verify-full&" in e[k], k
assert ":5432/mygronext?sslmode=verify-full&" in e["DATABASE_URL_AUTH_DIRECT"]
' || fail "dmz.yml: the request pools must use PgBouncer and the LISTEN Postgres"

# pg_hba renders with both ranges and refuses plain TCP.
hba="$(DMZ_CIDR=10.0.1.0/24 CORE_DOCKER_SUBNET=172.30.0.0/24 envsubst '${DMZ_CIDR} ${CORE_DOCKER_SUBNET}' < infra/postgres/pg_hba.conf.template)"
grep -qE '^hostssl +mygronext +portal_api +10\.0\.1\.0/24 +scram-sha-256$' <<<"$hba" || fail "pg_hba: portal_api from DMZ"
grep -qE '^hostssl +mygronext +portal_sync +172\.30\.0\.0/24 +scram-sha-256$' <<<"$hba" || fail "pg_hba: portal_sync from core bridge"
grep -qE '^hostssl +mygronext +portal_pooler +172\.30\.0\.0/24 +scram-sha-256$' <<<"$hba" || fail "pg_hba: portal_pooler from core bridge"
if grep -E 'portal_pooler' <<<"$hba" | grep -vqE '172\.30\.0\.0/24'; then fail "pg_hba: portal_pooler from outside the core bridge"; fi
if grep -E '^host +' <<<"$hba" | grep -v reject; then fail "pg_hba: a non-TLS rule that is not reject"; fi
if grep -q '\${' <<<"$hba"; then fail "pg_hba: unrendered variable"; fi

# Task 12c: the rendered CSP allows the slides CDN, with the web container as hardened as in
# dmz.yml (read-only, conf.d on tmpfs for the rendered template).
web="mygronext-web:$MYGRONEXT_TAG"
csp_of() {
  docker rm -f mygronext-csp-check >/dev/null 2>&1 || true
  docker run -d --name mygronext-csp-check --read-only --tmpfs /tmp \
    --tmpfs '/etc/nginx/conf.d:uid=101,gid=101,mode=0755' --cap-drop ALL \
    --add-host api:127.0.0.1 \
    -e SLIDES_CDN_ORIGIN="$1" -e NGINX_ENVSUBST_FILTER='^SLIDES_CDN_ORIGIN$' "$web" >/dev/null
  sleep 2
  docker exec mygronext-csp-check wget -qS -O /dev/null http://127.0.0.1:8080/nginx-health 2>&1 |
    grep -i 'content-security-policy' || true
  docker rm -f mygronext-csp-check >/dev/null
}
csp_of https://cdn.example.test | grep -q "img-src 'self' blob: data: https://product-images.www8-hp.com https://ssl-product-images.www8-hp.com https://hp.widen.net https://cdn.example.test;" ||
  fail "CSP img-src must allow SLIDES_CDN_ORIGIN"
csp_of '' | grep -q "img-src 'self' blob: data: https://product-images.www8-hp.com https://ssl-product-images.www8-hp.com https://hp.widen.net ;" || fail "CSP img-src without a CDN must be the portal, blob: and the HP picture hosts only"
# 12c review M3: a bad origin stops nginx before the template is rendered.
if docker run --rm --read-only --tmpfs /tmp \
  --tmpfs '/etc/nginx/conf.d:uid=101,gid=101,mode=0755' --cap-drop ALL \
  -e "SLIDES_CDN_ORIGIN=https://cdn.example.test; script-src *" \
  -e NGINX_ENVSUBST_FILTER='^SLIDES_CDN_ORIGIN$' "$web" nginx -t >/dev/null 2>&1; then
  fail "nginx must refuse to start with a bad SLIDES_CDN_ORIGIN"
fi

# Per-IP limits: the template rendered inside the built web image passes nginx -t, with the zones.
docker run --rm --read-only --tmpfs /tmp --tmpfs '/etc/nginx/conf.d:uid=101,gid=101,mode=0755' --cap-drop ALL \
  -e SLIDES_CDN_ORIGIN= -e NGINX_ENVSUBST_FILTER='^SLIDES_CDN_ORIGIN$' "$web" nginx -t >/dev/null 2>&1 ||
  fail "the web image's nginx config fails nginx -t"
grep -q 'limit_req_zone \$binary_remote_addr zone=mgn_login' infra/nginx/portal.conf.template || fail "nginx: login limit zone missing"

for img in mygronext-api mygronext-sync-worker; do
  user=$(docker image inspect "$img:$MYGRONEXT_TAG" --format '{{.Config.User}}')
  [ "$user" = "node" ] || fail "$img runs as '$user', expected node"
  [ -n "$(docker image inspect "$img:$MYGRONEXT_TAG" --format '{{.Config.Healthcheck}}')" ] || fail "$img: no healthcheck"
done
[ "$(docker image inspect "$web" --format '{{.Config.User}}')" = "101" ] || fail "web image must run as 101"
docker run --rm --entrypoint sh "$web" -c 'test -s /usr/share/nginx/html/index.html' || fail "web image has no index.html"
docker run --rm --entrypoint sh "mygronext-sync-worker:$MYGRONEXT_TAG" -c \
  'test -s node_modules/@mygronext/db/dist/cli.js && ls node_modules/@mygronext/db/migrations/*.sql >/dev/null' ||
  fail "worker image lacks the migrations runner"
for img in mygronext-api mygronext-sync-worker; do
  docker run --rm --entrypoint sh "$img:$MYGRONEXT_TAG" -c 'test -s dist/check-config.js' || fail "$img lacks check-config"
done
docker run --rm --entrypoint sh "mygronext-sync-worker:$MYGRONEXT_TAG" -c \
  'test -s dist/cli/pdf-source.js && test -d node_modules/@aws-sdk/client-s3' ||
  fail "worker image lacks the PDF source check or the S3 client (Ruling 291)"

echo "compose.test.sh: PASS"
