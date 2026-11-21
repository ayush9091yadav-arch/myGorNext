#!/usr/bin/env bash
# Private CA + Postgres server certificate for the core VM (plan 5a, Ruling 153).
# Usage: infra/tls/make-certs.sh <out-dir> <name-or-ip> [<name-or-ip> ...]
#   e.g. infra/tls/make-certs.sh /root/mygronext-tls core.gronext.lan 10.0.2.10
# Always adds "postgres" (the compose service name the sync worker connects to).
# Writes: ca.crt (copy to both VMs), ca.key (keep OFF the VMs, offline), server.crt, server.key.
# Refuses to overwrite an existing CA. Keys are created mode 0600. Validity: CA 10 years, server
# 825 days (renew with the same CA: rerun with --renew, which keeps ca.key/ca.crt).
set -euo pipefail

renew=""
if [ "${1:-}" = "--renew" ]; then renew=1; shift; fi
out="${1:?usage: make-certs.sh [--renew] <out-dir> <name-or-ip>...}"
shift
[ "$#" -ge 1 ] || { echo "give at least one host name or IP for the server certificate" >&2; exit 2; }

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
  [ -s "$out/ca.key" ] && [ -s "$out/ca.crt" ] || { echo "--renew needs $out/ca.key and ca.crt" >&2; exit 1; }
fi

san="DNS:postgres"
for h in "$@"; do
  if [[ "$h" =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then san="$san,IP:$h"; else san="$san,DNS:$h"; fi
done

openssl req -new -nodes -newkey rsa:2048 -sha256 -subj "/O=GroNext/CN=$1" \
  -keyout "$out/server.key" -out "$out/server.csr" 2>/dev/null
openssl x509 -req -in "$out/server.csr" -CA "$out/ca.crt" -CAkey "$out/ca.key" -CAcreateserial \
  -days 825 -sha256 -out "$out/server.crt" \
  -extfile <(printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature,keyEncipherment\nbasicConstraints=critical,CA:FALSE\n' "$san") 2>/dev/null
rm -f "$out/server.csr" "$out/ca.srl"
chmod 600 "$out/server.key" "$out/ca.key"
chmod 644 "$out/ca.crt" "$out/server.crt"
openssl verify -CAfile "$out/ca.crt" "$out/server.crt" >/dev/null
echo "server certificate for: $san"
echo "next: copy server.crt + server.key to infra/compose/tls/ on the core VM (chown 999:999 server.key),"
echo "      ca.crt to infra/compose/tls/ on BOTH VMs, and keep ca.key offline (not on either VM)."
