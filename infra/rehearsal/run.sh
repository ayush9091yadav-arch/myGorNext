#!/usr/bin/env bash
# Local prod-like rehearsal of the pilot deploy (Ruling 167). LOCAL ONLY: never on a VM.
#   Phase A: the production compose files, images and settings (NODE_ENV=production, TLS-only
#            Postgres with a local CA, pg_hba, synthetic secrets): fresh-install bootstrap and
#            migrations, every container healthy, config checks, TLS and pg_hba refusals, edge
#            headers, hardening, unsafe settings refused.
#   Phase B: the same stack with api + worker switched to development mode (fake WhatsApp sender,
#            fake Turnstile, fake issue receiver; dev-mode.*.yml) and synthetic data: smoke.mjs
#            (sign in, Home, Shop, PDFs, reports, Report a problem), then a backup and a restore
#            drill of the rehearsal database, and no statement text in the Postgres log.
#            Both phases: the document PDF source against a MinIO stand-in over TLS (Ruling 292):
#            phase A reads it from the production-mode worker; phase B uploads the synthetic PDFs
#            with the put-only writer key, publishes them through S3PdfSource with the reader key
#            and opens one through nginx and the API.
#   Phase C: rollback drill: the stack moved to the "previous" image tag and back, healthy.
# Usage: MYGRONEXT_TAG=p5a-rehearsal infra/rehearsal/run.sh <work-dir OUTSIDE git> [--keep]
# Needs the three images built with that tag (web: WEB_BUILD=check), the worker built locally
# (`pnpm --filter @mygronext/sync-worker... build`, for the seed scripts), age/age-keygen on PATH.
# Everything it starts is removed at the end unless --keep.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
dir="${1:?usage: run.sh <work-dir> [--keep]}"
keep="${2:-}"
tag="${MYGRONEXT_TAG:-p5a-rehearsal}"
export MYGRONEXT_TAG="$tag"
log="$dir/rehearsal.log"
mobile=9876500091
pg_image="postgres:17.12@sha256:0d938e975177bef9f1f61f3f9dbcf2e0aa0a139568f66d3415ed8892eb97f6ac"

"$here/gen-env.sh" "$dir" >/dev/null
: > "$log"
say() { echo "$*" | tee -a "$log"; }
pass() { say "PASS  $*"; }
fail() { say "FAIL  $*"; exit 1; }

C=(docker compose -p mygronext-rh-core -f "$repo/infra/compose/core.yml" -f "$here/core.override.yml" -f "$here/pdf-store.yml" --env-file "$dir/core.env")
D=(docker compose -p mygronext-rh-dmz -f "$repo/infra/compose/dmz.yml" -f "$here/dmz.override.yml" --env-file "$dir/dmz.env")
CB=("${C[@]}" -f "$here/dev-mode.core.yml")
DB=("${D[@]}" -f "$here/dev-mode.dmz.yml")
pgc=mygronext-rh-core-postgres-1
wkc=mygronext-rh-core-sync-worker-1
mc_image="cgr.dev/chainguard/minio-client@sha256:242581d345b69d17d2c43eed9b2eef0fe0a281489c13d7733281616bcb6cc192"

cleanup() {
  [ "$keep" = "--keep" ] && { echo "kept: stacks mygronext-rh-core / mygronext-rh-dmz, $dir"; return; }
  "${D[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  "${C[@]}" --profile tools down -v --remove-orphans >/dev/null 2>&1 || true
  docker network rm mygronext-rehearsal-lan >/dev/null 2>&1 || true
  # server.key was chowned to 999 for Postgres; give it back so the directory can be removed.
  docker run --rm -v "$dir/tls:/t" "$pg_image" chown "$(id -u):$(id -g)" /t/server.key >/dev/null 2>&1 || true
  docker run --rm -v "$dir/pdf-store:/t" "$pg_image" chown "$(id -u):$(id -g)" /t/private.key >/dev/null 2>&1 || true
}
trap cleanup EXIT

set -a; . "$dir/core.env"; set +a
for img in mygronext-api mygronext-sync-worker mygronext-web; do
  docker image inspect "$img:$tag" >/dev/null 2>&1 || fail "image $img:$tag is not built"
done
[ "$(docker image inspect "mygronext-web:$tag" --format '{{index .Config.Labels "in.gronext.web-build"}}')" = "check" ] &&
  say "note  mygronext-web:$tag is a WEB_BUILD=check image (test Turnstile key): rehearsal only"

docker network inspect mygronext-rehearsal-lan >/dev/null 2>&1 ||
  docker network create --subnet "$LAN_SUBNET" mygronext-rehearsal-lan >/dev/null
docker run --rm -v "$dir/tls:/t" "$pg_image" chown 999:999 /t/server.key
docker run --rm -v "$dir/pdf-store:/t" "$pg_image" chown 65532:65532 /t/private.key

say "== Phase A: production mode ($(date -u +%FT%TZ), tag $tag)"
"${C[@]}" up -d --wait postgres redis >/dev/null 2>&1 || fail "core postgres/redis did not become healthy"
pass "core Postgres (TLS, pg_hba, uid 999, cap_drop ALL) and Redis healthy"
"${C[@]}" up -d --wait pdf-store >/dev/null 2>&1 || fail "the MinIO stand-in did not start"
"${C[@]}" --profile tools run --rm pdf-store-init >>"$log" 2>&1 || fail "pdf-store-init (bucket, writer, reader)"
pass "MinIO stand-in for the PDF bucket over TLS (rehearsal CA): bucket, put-only writer, get+list reader"
# Ruling 287: what each key may do, checked on the store itself (an object nobody publishes).
mcx() {
  docker run --rm --network mygronext-rh-core_core --read-only --tmpfs /tmp --cap-drop ALL \
    -v "$dir/tls/ca.crt:/ca.crt:ro" -e SSL_CERT_FILE=/ca.crt -e MC_CONFIG_DIR=/tmp/mc \
    -e "MC_HOST_w=https://$PDF_STORE_WRITER_KEY:$PDF_STORE_WRITER_SECRET@pdf-store.rehearsal.test:9000" \
    -e "MC_HOST_r=https://$PDF_S3_ACCESS_KEY_ID:$PDF_S3_SECRET_ACCESS_KEY@pdf-store.rehearsal.test:9000" \
    --entrypoint /bin/sh "$mc_image" -c "$1" >/dev/null 2>&1
}
probe="$PDF_S3_BUCKET/invoices/0000-00/write-probe.pdf"
mcx "echo probe | mc pipe w/$probe" || fail "the writer key cannot put"
mcx "mc cat w/$probe" && fail "the writer key can read"
mcx "mc cat r/$probe" || fail "the reader key cannot read"
mcx "echo x | mc pipe r/$PDF_S3_BUCKET/invoices/0000-00/reader-put.pdf" && fail "the reader key can put"
mcx "mc rm r/$probe" && fail "the reader key can delete"
pass "PDF store keys: the writer only puts (no read), the reader only reads (no put, no delete)"
"${C[@]}" --profile tools run --rm migrate >>"$log" 2>&1 || fail "fresh-install bootstrap + migrations"
pass "fresh-install bootstrap + migrations (migrate service, superuser over TLS from the core bridge)"
"${C[@]}" --profile tools run --rm migrate all >>"$log" 2>&1 || fail "second migrate run"
pass "migrate is idempotent (second run)"
status="$("${C[@]}" --profile tools run --rm migrate status 2>&1)" || fail "migrate status: $status"
pass "migrate status: $(grep -o 'migrations: .*' <<<"$status")"
"${C[@]}" up -d --wait sync-worker >/dev/null 2>&1 || { "${C[@]}" logs sync-worker | tail -20 >>"$log"; fail "sync-worker healthy"; }
pass "sync-worker healthy in production mode"
"${D[@]}" up -d --wait >/dev/null 2>&1 || { "${D[@]}" logs api | tail -20 >>"$log"; fail "dmz stack healthy"; }
pass "nginx (web image) + 4 api replicas + redis healthy in production mode"
[ "$("${D[@]}" ps -q api | wc -l)" = "4" ] || fail "4 api replicas"

for svc in "D api" "C sync-worker"; do
  set -- $svc
  if [ "$1" = D ]; then out="$("${D[@]}" exec -T "$2" node dist/check-config.js 2>&1)"; else out="$("${C[@]}" exec -T "$2" node dist/check-config.js 2>&1)"; fi
  [ "$out" = "config ok" ] || fail "check-config in $2: $out"
done
pass "check-config: api and sync-worker report 'config ok' with the production settings"
# Ruling 174: the check a later release or a settings change uses, beside the running services.
out="$("${C[@]}" --profile tools run --rm check-config 2>/dev/null)" || fail "check-config service: $out"
[ "$out" = "config ok" ] || fail "check-config service: $out"
out="$("${D[@]}" run --rm --no-deps api node dist/check-config.js 2>/dev/null)" || fail "check-config run of the api: $out"
[ "$out" = "config ok" ] || fail "check-config run of the api: $out"
pass "check-config beside the running stack: the core check-config service and a one-off api container"
out="$("${C[@]}" exec -T sync-worker node dist/cli/pdf-source.js check 2>&1)" || fail "pdf-source check (production mode): $out"
grep -q '^pdf source ok' <<<"$out" || fail "pdf-source check (production mode): $out"
pass "the production-mode worker reads the PDF store over TLS with the private CA and the reader key (PDF_SOURCE=s3)"

# Edge: headers, hidden readiness, no session.
hdr="$(curl -fsS -D - -o /dev/null http://127.0.0.1:80/ | tr -d '\r')"
grep -qi "^content-security-policy: default-src 'self'" <<<"$hdr" || fail "CSP header"
grep -qi '^strict-transport-security: max-age=31536000' <<<"$hdr" || fail "HSTS header"
grep -qi '^server: nginx$' <<<"$hdr" || fail "server_tokens off"
[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:80/v1/ready)" = "404" ] || fail "/v1/ready hidden"
[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:80/v1/health)" = "200" ] || fail "/v1/health"
[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:80/v1/me)" = "401" ] || fail "/v1/me without a session"
[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:80/v1/public/login-slides)" = "200" ] || fail "login slides"
[ "$(head -c 1100000 /dev/zero | curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' --data-binary @- http://127.0.0.1:80/v1/auth/otp/request)" = "413" ] || fail "1 MB body limit"
pass "edge: CSP, HSTS, server tokens off, /v1/ready 404, /v1/health 200, /v1/me 401, login slides 200, >1 MB body 413"

# Postgres TLS and pg_hba from the "LAN" (the DMZ's range in this rehearsal).
psql_lan() { docker run --rm --network mygronext-rehearsal-lan -v "$dir/tls/ca.crt:/ca.crt:ro" "$pg_image" psql -X -Atc "$2" "$1" 2>&1 || true; }
u() { printf 'postgresql://%s:%s@%s/mygronext?%s' "$1" "$2" "${4:-core-db.rehearsal.test}" "$3"; }
[ "$(psql_lan "$(u portal_api "$PORTAL_API_PASSWORD" 'sslmode=verify-full&sslrootcert=/ca.crt')" \
  'select ssl from pg_stat_ssl where pid = pg_backend_pid()')" = "t" ] || fail "portal_api over verify-full TLS"
psql_lan "$(u portal_api "$PORTAL_API_PASSWORD" sslmode=disable)" 'select 1' | grep -q 'no pg_hba.conf entry\|rejects connection' ||
  fail "plain TCP must be refused"
psql_lan "$(u portal_sync "$PORTAL_SYNC_PASSWORD" 'sslmode=verify-full&sslrootcert=/ca.crt')" 'select 1' | grep -q 'pg_hba.conf' ||
  fail "portal_sync from the DMZ range must be refused"
psql_lan "$(u postgres "$POSTGRES_PASSWORD" 'sslmode=verify-full&sslrootcert=/ca.crt')" 'select 1' | grep -q 'pg_hba.conf' ||
  fail "the superuser from the DMZ range must be refused"
pgip="$(docker inspect "$pgc" --format '{{(index .NetworkSettings.Networks "mygronext-rehearsal-lan").IPAddress}}')"
psql_lan "$(u portal_api "$PORTAL_API_PASSWORD" 'sslmode=verify-full&sslrootcert=/ca.crt' "$pgip")" 'select 1' | grep -qi 'certificate\|does not match' ||
  fail "verify-full must refuse a host name not in the certificate"
pass "Postgres: TLS verify-full works; plain TCP, portal_sync/postgres from the DMZ range and a wrong host name are refused"

# Hardening of what runs.
for c in $("${D[@]}" ps -q) $("${C[@]}" ps -q); do
  name="$(docker inspect "$c" --format '{{.Name}}')"
  [ "$(docker inspect "$c" --format '{{json .HostConfig.CapDrop}}')" = '["ALL"]' ] || fail "$name: cap_drop ALL"
  user="$(docker inspect "$c" --format '{{.Config.User}}')"
  case "$name:$user" in *:node | *:101 | *:999:999 | *pdf-store*:65532) ;; *) fail "$name runs as '$user'" ;; esac
  case "$name" in *postgres*) ;; *) [ "$(docker inspect "$c" --format '{{.HostConfig.ReadonlyRootfs}}')" = true ] || fail "$name: read-only" ;; esac
done
pass "every container: non-root, cap_drop ALL; all but Postgres read-only (the MinIO stand-in too, uid 65532)"

# The provisioning receiver answers only signed calls.
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.2:4102/provisioning/v1/events)"
[[ "$code" =~ ^40[13]$ ]] || fail "unsigned provisioning call answered $code"
pass "provisioning receiver on the core address refuses an unsigned call ($code)"

# Unsafe production settings are refused by the images themselves (check-config exit 1).
api_env() {
  cat <<ENV
NODE_ENV=production
PORTAL_ORIGINS=https://my.gronext.in
DATABASE_URL_API=$(u portal_api "$PORTAL_API_PASSWORD" 'sslmode=verify-full&sslrootcert=/etc/mygronext/tls/ca.crt')
DATABASE_URL_AUTH=$(u portal_auth "$PORTAL_AUTH_PASSWORD" 'sslmode=verify-full&sslrootcert=/etc/mygronext/tls/ca.crt')
REDIS_URL=redis://:$REDIS_PASSWORD@redis:6379
TRUST_PROXY_HEADER=cf-connecting-ip
COUNTRY_HEADER=cf-ipcountry
TURNSTILE_SECRET=0x$(openssl rand -hex 16)
TURNSTILE_HOSTNAMES=my.gronext.in
TEAM_DESK_IT_PHONE=+917900000101
TEAM_DESK_CE_SDA_PHONE=+917900000102
ENV
}
refused() { # <image> <expected message> <env lines...>
  local img="$1" want="$2"; shift 2
  local out
  out="$(docker run --rm --network none -v "$dir/tls/ca.crt:/etc/mygronext/tls/ca.crt:ro" --env-file <(printf '%s\n' "$@") "$img" node dist/check-config.js 2>&1)" &&
    fail "$img accepted: $want"
  grep -qF "$want" <<<"$out" || fail "$img refused, but not with '$want': $out"
  say "      refused: $want"
}
mapfile -t good < <(api_env)
out="$(docker run --rm --network none -v "$dir/tls/ca.crt:/etc/mygronext/tls/ca.crt:ro" --env-file <(printf '%s\n' "${good[@]}") "mygronext-api:$tag" node dist/check-config.js 2>&1)"
[ "$out" = "config ok" ] || fail "baseline api env: $out"
with() { local k="${1%%=*}"; printf '%s\n' "${good[@]}" | grep -v "^$k=" ; printf '%s\n' "$1"; }
without() { printf '%s\n' "${good[@]}" | grep -v "^$1="; }
mapfile -t e < <(with "TURNSTILE_SECRET=1x0000000000000000000000000000000AA"); refused "mygronext-api:$tag" "Cloudflare's test secrets" "${e[@]}"
mapfile -t e < <(with "DATABASE_URL_API=postgres://portal_api:$PORTAL_API_PASSWORD@db/mygronext?sslmode=require"); refused "mygronext-api:$tag" "sslmode=verify-full is required" "${e[@]}"
mapfile -t e < <(with "DATABASE_URL_AUTH=$(u portal_auth dev_auth_pw 'sslmode=verify-full&sslrootcert=/etc/mygronext/tls/ca.crt')"); refused "mygronext-api:$tag" "a development password" "${e[@]}"
mapfile -t e < <(with "DATABASE_URL_API=$(u portal_auth "$PORTAL_AUTH_PASSWORD" 'sslmode=verify-full&sslrootcert=/etc/mygronext/tls/ca.crt')"); refused "mygronext-api:$tag" "the user must be portal_api" "${e[@]}"
mapfile -t e < <(without TEAM_DESK_IT_PHONE); refused "mygronext-api:$tag" "TEAM_DESK_IT_PHONE is required in production" "${e[@]}"
mapfile -t e < <(with "TEAM_DESK_CE_SDA_PHONE=+910000000102"); refused "mygronext-api:$tag" "synthetic number" "${e[@]}"
mapfile -t e < <(printf '%s\n' "${good[@]}" | grep -v '^NODE_ENV='; echo NODE_ENV=staging; echo TURNSTILE_MODE=fake); refused "mygronext-api:$tag" "fake Turnstile verifier" "${e[@]}"
mapfile -t e < <(with "REDIS_URL=redis://redis:6379"); refused "mygronext-api:$tag" "REDIS_URL: the password is empty" "${e[@]}"
mapfile -t e < <(with "NOTIFY_MESSAGES_ENABLED=true"); refused "mygronext-api:$tag" "NOTIFY_MESSAGES_ENABLED is refused while PILOT_READ_ONLY is true" "${e[@]}"
mapfile -t e < <(with "ORDER_CONFIRM_ABOVE_INR=5000000"); refused "mygronext-api:$tag" "ORDER_CONFIRM_ABOVE_INR may not be above ORDER_MAX_VALUE_INR" "${e[@]}"

mapfile -t wgood < <("${C[@]}" config --format json | python3 -I -c '
import json, sys
env = json.load(sys.stdin)["services"]["sync-worker"]["environment"]
for k, v in env.items():
    print(f"{k}={v if v is not None else chr(0)}".replace(chr(0), ""))')
wwith() { local k="${1%%=*}"; printf '%s\n' "${wgood[@]}" | grep -v "^$k=" ; printf '%s\n' "$1"; }
dev_key='dev:bXlncm9uZXh0LWRldi1wcm92aXNpb25pbmcta2V5ISE='
prov="$(printf '%s\n' "${wgood[@]}" | sed -n 's/^PROVISIONING_KEYS=//p')"
mapfile -t e < <(wwith "PROVISIONING_KEYS=$dev_key"); refused "mygronext-sync-worker:$tag" "is the shipped dev key" "${e[@]}"
mapfile -t e < <(wwith "ISSUE_PUSH_KEYS=${prov/sc1/ip9}"); refused "mygronext-sync-worker:$tag" "is a provisioning or catalogue key" "${e[@]}"
issue_key="$(printf '%s\n' "${wgood[@]}" | sed -n 's/^ISSUE_PUSH_KEYS=//p')"
mapfile -t e < <(wwith "ORDER_KEYS=${issue_key/ip1/or9}"); refused "mygronext-sync-worker:$tag" "is a provisioning, catalogue, issue push or delivery feed key" "${e[@]}"
mapfile -t e < <(wwith "ORDER_PUSH=fake"); refused "mygronext-sync-worker:$tag" "the fake order receiver is allowed only in development or test" "${e[@]}"
mapfile -t e < <(wwith "OTP_SENDER=fake"); refused "mygronext-sync-worker:$tag" "fake WhatsApp sender" "${e[@]}"
mapfile -t e < <(wwith "SAP_SQL_HOST=sap-sql.example.invalid"); refused "mygronext-sync-worker:$tag" "SAP_SQL_HOST is a placeholder host" "${e[@]}"
mapfile -t e < <(wwith "ISSUE_PUSH=off"); refused "mygronext-sync-worker:$tag" "ISSUE_PUSH must be http in production" "${e[@]}"
mapfile -t e < <(wwith "NOTIFY_WHATSAPP=fake"); refused "mygronext-sync-worker:$tag" "fake notification sender" "${e[@]}"
mapfile -t e < <(wwith "NOTIFY_EMAIL=on"); refused "mygronext-sync-worker:$tag" "NOTIFY_EMAIL=on is refused while PILOT_READ_ONLY is true" "${e[@]}"
mapfile -t e < <(wwith "DATABASE_URL_SYNC=postgres://portal_sync:$PORTAL_SYNC_PASSWORD@postgres/mygronext"); refused "mygronext-sync-worker:$tag" "sslmode=verify-full is required" "${e[@]}"
mapfile -t e < <(wwith "PDF_S3_ENDPOINT=http://pdf-store.rehearsal.test:9000"); refused "mygronext-sync-worker:$tag" "PDF_S3_ENDPOINT must be https" "${e[@]}"
mapfile -t e < <(wwith "PDF_S3_ENDPOINT=https://169.254.169.254"); refused "mygronext-sync-worker:$tag" "a loopback, link-local or unspecified address" "${e[@]}"
mapfile -t e < <(wwith "PDF_S3_SECRET_ACCESS_KEY=dev_pdf_reader_secret"); refused "mygronext-sync-worker:$tag" "PDF_S3_SECRET_ACCESS_KEY: a development password" "${e[@]}"
mapfile -t e < <(wwith "PDF_SOURCE_DIR=/tmp/pdf"); refused "mygronext-sync-worker:$tag" "PDF_SOURCE_DIR is allowed only in development or test" "${e[@]}"
pass "the images refuse unsafe production settings (24 cases above)"

say "== Phase B: dev fakes on the same stack, synthetic data"
"${CB[@]}" up -d --wait sync-worker >/dev/null 2>&1 || fail "worker in development mode"
"${DB[@]}" up -d --wait api >/dev/null 2>&1 || fail "api in development mode"
pass "api + worker recreated in development mode (fake sender, Turnstile, issue receiver)"

# From the core bridge (172.30.0.1, inside CORE_DOCKER_SUBNET), like the worker; Postgres's fixed
# rehearsal address 172.30.0.5 is in its certificate (core.override.yml, gen-env.sh).
sync_url="$(u portal_sync "$PORTAL_SYNC_PASSWORD" "sslmode=verify-full&sslrootcert=$dir/tls/ca.crt" 172.30.0.5:5432)"
(
  cd "$repo/apps/sync-worker"
  export NODE_ENV=development DATABASE_URL_SYNC="$sync_url" PROVISIONING_HOST=127.0.0.2 PROVISIONING_PORT=4102 \
    PROVISIONING_KEYS="$dev_key"
  node scripts/dev-catalogue-fixtures.ts >/dev/null
  node scripts/dev-catalogue-sync.ts >/dev/null
  node scripts/dev-account-fixtures.ts >/dev/null
  # Ruling 292: the synthetic PDFs go through the S3 stand-in, as Inkwell's do: uploaded with the
  # put-only writer key, then published by S3PdfSource with the reader key (both over TLS).
  export PDF_S3_ENDPOINT=https://127.0.0.2:9000 PDF_S3_CA_FILE="$dir/tls/ca.crt"
  PDF_UPLOAD_ENDPOINT="$PDF_S3_ENDPOINT" PDF_UPLOAD_BUCKET="$PDF_S3_BUCKET" PDF_UPLOAD_CA_FILE="$PDF_S3_CA_FILE" \
    PDF_UPLOAD_ACCESS_KEY_ID="$PDF_STORE_WRITER_KEY" PDF_UPLOAD_SECRET_ACCESS_KEY="$PDF_STORE_WRITER_SECRET" \
    node scripts/pdf-upload.ts --dir "$repo/.dev-data/pdf"
  node scripts/dev-account-sync.ts --pdf s3 | tee "$dir/account-sync.out" >/dev/null
  node scripts/dev-seed.ts --mobile "$mobile" --role owner >/dev/null
) >>"$log" 2>&1 || fail "synthetic data and test partner (dev scripts over TLS)"
pass "synthetic catalogue, account data and an Owner seeded over TLS (dev-seed through the provisioning receiver)"
published="$(sed -nE 's/^dev-account-sync: ([0-9]+) document PDFs published \(s3\)$/\1/p' "$dir/account-sync.out")"
[ "${published:-0}" -gt 0 ] || fail "no document PDF published from the S3 stand-in"
pass "synthetic PDFs uploaded with the writer key and $published published through S3PdfSource (reader key, TLS, every in-file check)"

node "$here/smoke.mjs" http://127.0.0.1:80 "$wkc" "$mobile" | tee -a "$log" | grep -E '^(PASS|FAIL)' >/dev/null ||
  fail "smoke.mjs (see $log)"
grep -q '^FAIL' "$log" && fail "smoke.mjs"
pass "smoke.mjs: every step passed (sign in, Home, Shop, a product, Outstanding, ledger, ledger and document PDFs, Report a problem, sign out)"
grep -q '^PASS  Document PDF' "$log" || fail "smoke.mjs did not open a document PDF"
out="$("${CB[@]}" exec -T sync-worker node dist/cli/pdf-source.js check 2>&1)" || fail "pdf-source check after the upload: $out"
grep -q '^pdf source ok: one uploaded PDF read' <<<"$out" || fail "pdf-source check after the upload: $out"
pass "a document PDF from the S3 stand-in opened through nginx and the API; the worker image reads the uploaded PDFs too"

[ "$(docker logs "$pgc" 2>&1 | grep -ciE 'statement:|execute <|duration:|parameters:')" = "0" ] ||
  fail "the Postgres log holds statement text"
pass "the Postgres log holds no statement or parameter text after a login"

age-keygen -o "$dir/age-id.txt" 2>/dev/null
backup="$(BACKUP_CONTAINER="$pgc" BACKUP_AGE_PUBKEY="$(age-keygen -y "$dir/age-id.txt")" "$repo/infra/backup/pg-backup.sh" "$dir/backups")"
pass "encrypted backup from the core container: $(basename "$backup") ($(stat -c %s "$backup") bytes)"
"$repo/infra/backup/restore-test.sh" "$backup" "$dir/age-id.txt" >>"$log" 2>&1 || fail "restore drill"
pass "restore drill: $(grep -o 'restore check ok.*' "$log" | tail -1)"
"$repo/infra/backup/pg-restore.sh" "$backup" "$dir/age-id.txt" "$pgc" mygronext_restored >>"$log" 2>&1 || fail "pg-restore into a new database"
pass "pg-restore.sh into a new database on the core container, checked"

say "== Phase C: rollback drill"
for img in mygronext-api mygronext-sync-worker mygronext-web; do docker tag "$img:$tag" "$img:$tag-prev"; done
MYGRONEXT_TAG="$tag-prev" "${C[@]}" up -d --wait sync-worker >/dev/null 2>&1 || fail "rollback: worker on the previous tag"
MYGRONEXT_TAG="$tag-prev" "${D[@]}" up -d --wait >/dev/null 2>&1 || fail "rollback: dmz on the previous tag"
[ "$(docker inspect "$wkc" --format '{{.Config.Image}}')" = "mygronext-sync-worker:$tag-prev" ] || fail "rollback: worker image"
[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:80/v1/health)" = "200" ] || fail "rollback: health"
"${C[@]}" up -d --wait sync-worker >/dev/null 2>&1 && "${D[@]}" up -d --wait >/dev/null 2>&1 || fail "roll forward again"
for img in mygronext-api mygronext-sync-worker mygronext-web; do docker rmi "$img:$tag-prev" >/dev/null; done
pass "rollback to the previous image tag and forward again: healthy both ways, data kept"

say "== Rehearsal PASSED ($(grep -c '^PASS' "$log") checks)"
