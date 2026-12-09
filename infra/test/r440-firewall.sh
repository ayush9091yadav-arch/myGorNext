#!/usr/bin/env bash
# Dry-run checks on infra/r440/firewall-r440.sh (never touches iptables, needs no root, no Docker).
# Usage: infra/test/r440-firewall.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
fail() { echo "FAIL: $*" >&2; exit 1; }
script=infra/r440/firewall-r440.sh

out="$($script)"
echo "$out" | grep -q 'dry run' || fail "default is not a dry run"
accept_line="$(echo "$out" | grep -n -- '-s 172.30.2.10/32 -d 10.0.0.2/32 -p tcp -m multiport --dports 80,443 -m conntrack --ctstate NEW -j ACCEPT' | head -1 | cut -d: -f1)"
[ -n "$accept_line" ] || fail "no ACCEPT for Traefik -> 10.0.0.2 on 80,443"
drops="$(echo "$out" | grep -c -- '-j DROP')"
[ "$drops" -eq 6 ] || fail "expected 6 drops, got $drops"
first_drop="$(echo "$out" | grep -n -- '-j DROP' | head -1 | cut -d: -f1)"
[ "$accept_line" -lt "$first_drop" ] || fail "the ACCEPT is not printed above the drops"
for src in 172.30.1.0/24 172.30.2.0/24; do
  for dst in 10.0.0.0/8 192.168.0.0/16 169.254.0.0/16; do
    echo "$out" | grep -q -- "-s $src -d $dst -m conntrack --ctstate NEW -j DROP" || fail "missing drop $src -> $dst"
  done
done
if echo "$out" | grep -q '172.16.0.0/12'; then fail "172.16.0.0/12 must not be dropped (same-bridge traffic)"; fi

# Overrides reach the rules and the boot unit.
out2="$(TRAEFIK_IP=172.30.2.77 XCELERATE_IP=10.9.9.9 $script)"
echo "$out2" | grep -q -- '-s 172.30.2.77/32 -d 10.9.9.9/32' || fail "TRAEFIK_IP / XCELERATE_IP ignored"
unit="$($script --print-unit)"
echo "$unit" | grep -q '^Environment=.*TRAEFIK_IP=172.30.2.10.*XCELERATE_IP=10.0.0.2' || fail "unit lacks TRAEFIK_IP / XCELERATE_IP"
echo "$unit" | grep -q 'ExecStart=.*firewall-r440.sh --apply' || fail "unit ExecStart"

# --apply as a normal user refuses (skipped when the test itself runs as root).
if [ "$(id -u)" -ne 0 ]; then
  if $script --apply >/dev/null 2>&1; then fail "--apply as non-root succeeded"; fi
  msg="$($script --apply 2>&1 || true)"
  grep -q 'needs root' <<<"$msg" || fail "--apply as non-root: no 'needs root' message"
fi
if $script --bogus >/dev/null 2>&1; then fail "unknown option accepted"; fi
echo "r440-firewall ok"
