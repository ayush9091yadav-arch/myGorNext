#!/usr/bin/env bash
# The production PgBouncer config (infra/pgbouncer/pgbouncer.ini) end to end, with TLS on both
# hops and SCRAM through auth_query (docs/connection-pooler.md). Self-contained: a throwaway CA,
# Postgres 19 (ssl=on, the rendered pg_hba template) and PgBouncer on their own Docker network.
# Needs docker, openssl, envsubst and a built packages/db (bootstrap).
# Usage: infra/test/pgbouncer-tls.sh [work-dir]
set -euo pipefail
cd "$(dirname "$0")/../.."

fail() { echo "FAIL: $*" >&2; exit 1; }
PG_IMAGE=postgres:19.0@sha256:4ea94de574c17f0372722806c949757050fbb1cd7648410fe45d6bba275cc00e
PGB_IMAGE=$(sed -nE 's/^ +image: +(edoburu\/pgbouncer[^ ]+)$/\1/p' infra/compose/core.yml)
[ -n "$PGB_IMAGE" ] || fail "no pgbouncer image in core.yml"
work="${1:-$(mktemp -d)}"
mkdir -p "$work"
net=mygronext-pgbtls
subnet=172.31.250.0/24
pw_admin=tls_admin_pw_$RANDOM
export PORTAL_OWNER_PASSWORD=tls_owner_pw PORTAL_API_PASSWORD=tls_api_pw PORTAL_AUTH_PASSWORD=tls_auth_pw
export PORTAL_SYNC_PASSWORD=tls_sync_pw PORTAL_POOLER_PASSWORD=tls_pooler_pw

cleanup() {
  docker rm -f mygronext-pgbtls-postgres mygronext-pgbtls-pgbouncer >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

rm -rf "$work/tls"
infra/tls/make-certs.sh "$work/tls" localhost 127.0.0.1 >/dev/null
infra/tls/make-certs.sh --pgbouncer "$work/tls" >/dev/null
openssl x509 -in "$work/tls/pgbouncer.crt" -noout -ext subjectAltName | grep -q 'DNS:pgbouncer' ||
  fail "pgbouncer.crt lacks DNS:pgbouncer"
# Test copies only: the key readable by PgBouncer's uid 70 without chown (no sudo needed).
chmod 644 "$work/tls/pgbouncer.key"
DMZ_CIDR=10.255.255.0/24 CORE_DOCKER_SUBNET=$subnet envsubst '${DMZ_CIDR} ${CORE_DOCKER_SUBNET}' \
  < infra/postgres/pg_hba.conf.template > "$work/pg_hba.conf"

docker network create --subnet "$subnet" "$net" >/dev/null
# Postgres as in core.yml (ssl=on, the rendered pg_hba); the key is copied in as uid 999.
docker run -d --name mygronext-pgbtls-postgres --network "$net" --network-alias postgres \
  -p 127.0.0.1::5432 -e POSTGRES_PASSWORD="$pw_admin" -e POSTGRES_DB=mygronext \
  -v "$work/tls:/in:ro" -v "$work/pg_hba.conf:/etc/postgresql/pg_hba.conf:ro" \
  --entrypoint sh "$PG_IMAGE" -c '
    mkdir -p /tls && cp /in/server.crt /in/server.key /tls/ && chown 999:999 /tls/* && chmod 600 /tls/server.key
    exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tls/server.crt \
      -c ssl_key_file=/tls/server.key -c hba_file=/etc/postgresql/pg_hba.conf \
      -c password_encryption=scram-sha-256 -c listen_addresses="*"' >/dev/null
for _ in $(seq 60); do
  docker exec mygronext-pgbtls-postgres pg_isready -q -U postgres -d mygronext 2>/dev/null && break
  sleep 1
done
sleep 2 # the entrypoint restarts the server once after initdb
for _ in $(seq 30); do
  docker exec mygronext-pgbtls-postgres pg_isready -q -h 127.0.0.1 -U postgres -d mygronext 2>/dev/null && break
  sleep 1
done
port=$(docker port mygronext-pgbtls-postgres 5432/tcp | head -1 | sed 's/.*://')

# Bootstrap over TLS verify-full from the host (the gateway address is in the core subnet).
DATABASE_URL_ADMIN="postgres://postgres:$pw_admin@127.0.0.1:$port/mygronext?sslmode=verify-full&sslrootcert=$work/tls/ca.crt" \
  NODE_ENV=test node packages/db/dist/cli.js bootstrap >/dev/null || fail "bootstrap over TLS"

# PgBouncer exactly as core.yml runs it: read-only, uid 70, the production ini.
docker run -d --name mygronext-pgbtls-pgbouncer --network "$net" --network-alias pgbouncer \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true --user 70:70 \
  -e PORTAL_POOLER_PASSWORD \
  -v "$PWD/infra/pgbouncer/pgbouncer.ini:/etc/pgbouncer/pgbouncer.ini:ro" \
  -v "$work/tls/pgbouncer.crt:/tls/pgbouncer.crt:ro" -v "$work/tls/pgbouncer.key:/tls/pgbouncer.key:ro" \
  -v "$work/tls/ca.crt:/tls/ca.crt:ro" \
  --entrypoint sh "$PGB_IMAGE" -c \
  'umask 077; printf "\"portal_pooler\" \"%s\"\n" "$PORTAL_POOLER_PASSWORD" > /tmp/userlist.txt; exec pgbouncer /etc/pgbouncer/pgbouncer.ini' >/dev/null
for _ in $(seq 30); do
  docker exec mygronext-pgbtls-pgbouncer pg_isready -q -h 127.0.0.1 -p 6432 -d pgbouncer -U portal_pooler && break
  sleep 1
done

# psql from the PgBouncer image, on the same network, with the CA mounted.
q() { # <password> <conninfo> <sql>
  docker run --rm --network "$net" -v "$work/tls/ca.crt:/ca.crt:ro" -e PGPASSWORD="$1" \
    --entrypoint psql "$PGB_IMAGE" -XAtc "$3" "$2" 2>&1
}
via="host=pgbouncer port=6432 dbname=mygronext sslmode=verify-full sslrootcert=/ca.crt"

out=$(q "$PORTAL_API_PASSWORD" "$via user=portal_api" \
  "select current_user || ' ' || (select ssl from pg_stat_ssl where pid = pg_backend_pid())")
[ "$out" = "portal_api true" ] || fail "portal_api through PgBouncer with TLS on both hops: $out"
out=$(q "$PORTAL_AUTH_PASSWORD" "$via user=portal_auth" "select current_user")
[ "$out" = "portal_auth" ] || fail "portal_auth through PgBouncer: $out"
out=$(q "$PORTAL_POOLER_PASSWORD" "host=pgbouncer port=6432 dbname=pgbouncer user=portal_pooler sslmode=verify-full sslrootcert=/ca.crt" "show pools")
grep -q 'mygronext|portal_api|' <<<"$out" || fail "SHOW POOLS for the stats user: $out"

refused() { # <what> <password> <conninfo>
  if q "$2" "$3" 'select 1' | grep -qx 1; then fail "$1 was accepted"; fi
}
refused "plain TCP (no TLS) to PgBouncer" "$PORTAL_API_PASSWORD" \
  "host=pgbouncer port=6432 dbname=mygronext sslmode=disable user=portal_api"
refused "a wrong password" "not_the_password" "$via user=portal_api"
refused "portal_sync through PgBouncer" "$PORTAL_SYNC_PASSWORD" "$via user=portal_sync"
refused "portal_owner through PgBouncer" "$PORTAL_OWNER_PASSWORD" "$via user=portal_owner"
refused "postgres through PgBouncer" "$pw_admin" "$via user=postgres"
refused "another database" "$PORTAL_API_PASSWORD" \
  "host=pgbouncer port=6432 dbname=postgres sslmode=verify-full sslrootcert=/ca.crt user=portal_api"
refused "a host name not in the certificate" "$PORTAL_API_PASSWORD" \
  "host=mygronext-pgbtls-pgbouncer port=6432 dbname=mygronext sslmode=verify-full sslrootcert=/ca.crt user=portal_api"
refused "the admin console for an API role" "$PORTAL_API_PASSWORD" \
  "host=pgbouncer port=6432 dbname=pgbouncer sslmode=verify-full sslrootcert=/ca.crt user=portal_api"
# The lookup answers nothing about the superuser, even to the pooler's own login.
out=$(q "$PORTAL_POOLER_PASSWORD" "host=postgres port=5432 dbname=mygronext user=portal_pooler sslmode=verify-full sslrootcert=/ca.crt" \
  "select count(*) from pgbouncer.user_lookup('postgres')")
[ "$out" = "0" ] || fail "user_lookup('postgres') answered: $out"

echo "pgbouncer-tls.sh: PASS"
