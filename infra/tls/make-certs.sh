#!/usr/bin/env bash
# Private CA + Postgres server certificate for the core VM (plan 5a, Ruling 153).
# Usage: infra/tls/make-certs.sh <out-dir> <name-or-ip> [<name-or-ip> ...]
#   e.g. infra/tls/make-certs.sh /root/mygronext-tls core.gronext.lan 10.0.2.10
# Always adds "postgres" (the compose service name the sync worker connects to).
# Writes: ca.crt (copy to both VMs), ca.key (keep OFF the VMs, offline), server.crt, server.key.
# Refuses to overwrite an existing CA. Keys are created mode 0600. Validity: CA 10 years, server
# 825 days (renew with the same CA: rerun with --renew, which keeps ca.key/ca.crt).
#
# PgBouncer (docs/connection-pooler.md): `make-certs.sh --pgbouncer <out-dir> <name-or-ip>...`
# issues pgbouncer.crt + pgbouncer.key from the existing CA in <out-dir> (needs ca.key), with
# "pgbouncer" (the compose service name the API connects to) always in the SAN. Postgres's own
# server.crt/server.key are left as they are. chown 70:70 pgbouncer.key (the image's user).
set -euo pipefail

renew=""
leaf=server
base_san="DNS:postgres"
if [ "${1:-}" = "--renew" ]; then renew=1; shift; fi
if [ "${1:-}" = "--pgbouncer" ]; then renew=1; leaf=pgbouncer; base_san="DNS:pgbouncer"; shift; fi
out="${1:?usage: make-certs.sh [--renew|--pgbouncer] <out-dir> <name-or-ip>...}"
shift
[ "$#" -ge 1 ] || [ "$leaf" = pgbouncer ] || { echo "give at least one host name or IP for the server certificate" >&2; exit 2; }

umask 077
mkdir -p "$out"
if [ -z "$renew" ]; then
  [ ! -e "$out/ca.key" ] || { echo "refusing: $out/ca.key exists (use --renew for a new server cert)" >&2; exit 1; }
  openssl req -x509 -new -nodes -newkey rsa:4096 -sha256 -days 3650 \
    -subj "/O=GroNext/CN=myGroNext private CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -keyout "$out/ca.key" -out "$out/ca.crt" 2>/dev/null
else
  [ -s "$out/ca.key" ] && [ -s "$out/ca.crt" ] || { echo "--renew/--pgbouncer need $out/ca.key and ca.crt" >&2; exit 1; }
fi

san="$base_san"
for h in "$@"; do
  if [[ "$h" =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then san="$san,IP:$h"; else san="$san,DNS:$h"; fi
done

openssl req -new -nodes -newkey rsa:2048 -sha256 -subj "/O=GroNext/CN=${1:-$leaf}" \
  -keyout "$out/$leaf.key" -out "$out/$leaf.csr" 2>/dev/null
openssl x509 -req -in "$out/$leaf.csr" -CA "$out/ca.crt" -CAkey "$out/ca.key" -CAcreateserial \
  -days 825 -sha256 -out "$out/$leaf.crt" \
  -extfile <(printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature,keyEncipherment\nbasicConstraints=critical,CA:FALSE\n' "$san") 2>/dev/null
rm -f "$out/$leaf.csr" "$out/ca.srl"
chmod 600 "$out/$leaf.key" "$out/ca.key"
chmod 644 "$out/ca.crt" "$out/$leaf.crt"
openssl verify -CAfile "$out/ca.crt" "$out/$leaf.crt" >/dev/null
echo "$leaf certificate for: $san"
if [ "$leaf" = pgbouncer ]; then
  echo "next: copy pgbouncer.crt + pgbouncer.key next to server.crt on the core host (chown 70:70"
  echo "      pgbouncer.key, mode 0600); keep ca.key offline."
  exit 0
fi
echo "next: copy server.crt + server.key to infra/compose/tls/ on the core VM (chown 999:999 server.key),"
echo "      ca.crt to infra/compose/tls/ on BOTH VMs, and keep ca.key offline (not on either VM)."
