#!/usr/bin/env bash
# ONE-OFF, needs root (the only root steps besides the data volume): keeps the API (app network) and
# Traefik/nginx (edge network) from opening NEW connections to LAN ranges, so only the sync worker
# (egress network) can reach SAP, Sales Connect and the NAS-side services. The public internet stays
# open (Turnstile, ACME).
#
# One exception, placed ABOVE the drops: Traefik (pinned to TRAEFIK_IP) may open new connections to
# the Xcelerate host (XCELERATE_IP) on ports 80 and 443, because Traefik forwards
# xcelerate.gronext.in and prism.gronext.in there. Without it the drops cut those two sites off.
#
# Prints the rules; applies them only with --apply; --persist adds a boot unit; --print-unit prints
# that unit and exits.
#   sudo ./firewall-r440.sh [--apply] [--persist]
# Settings (environment, defaults match compose.r440.yml): APP_SUBNET, EDGE_SUBNET, TRAEFIK_IP,
# XCELERATE_IP, TRAEFIK_CONTAINER, EDGE_NETWORK.
set -euo pipefail

APP="${APP_SUBNET:-172.30.1.0/24}"
EDGE="${EDGE_SUBNET:-172.30.2.0/24}"
TRAEFIK_IP="${TRAEFIK_IP:-172.30.2.10}"
XCELERATE_IP="${XCELERATE_IP:-10.0.0.2}"
TRAEFIK_CONTAINER="${TRAEFIK_CONTAINER:-mygronext-traefik-1}"
EDGE_NETWORK="${EDGE_NETWORK:-mygronext_edge}"

# Same-bridge traffic (nginx to api) can pass DOCKER-USER when br_netfilter is on, so 172.16.0.0/12
# is deliberately NOT dropped: only these three LAN ranges are.
drops=()
for src in "$APP" "$EDGE"; do
  for dst in 10.0.0.0/8 192.168.0.0/16 169.254.0.0/16; do
    drops+=("-s $src -d $dst -m conntrack --ctstate NEW -j DROP")
  done
done
accept="-s $TRAEFIK_IP/32 -d $XCELERATE_IP/32 -p tcp -m multiport --dports 80,443 -m conntrack --ctstate NEW -j ACCEPT"

apply=0; persist=0; print_unit=0
for a in "$@"; do
  case "$a" in
    --apply) apply=1 ;;
    --persist) persist=1 ;;
    --print-unit) print_unit=1 ;;
    *) echo "unknown $a" >&2; exit 2 ;;
  esac
done

unit_text() {
  local me="${1:-/srv/mygronext/deploy/firewall-r440.sh}"
  cat <<UNIT
[Unit]
Description=myGroNext: API and edge may not open new connections to the LAN
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
Environment=APP_SUBNET=$APP EDGE_SUBNET=$EDGE TRAEFIK_IP=$TRAEFIK_IP XCELERATE_IP=$XCELERATE_IP
ExecStart=$me --apply
[Install]
WantedBy=multi-user.target
UNIT
}

if [ "$print_unit" -eq 1 ]; then unit_text "$(readlink -f "$0")"; exit 0; fi

echo "DOCKER-USER, top to bottom, when applied (the ACCEPT must stay above the DROPs):"
echo "  1. iptables -I DOCKER-USER $accept"
n=2
for r in "${drops[@]}"; do echo "  $n. iptables -I DOCKER-USER $r"; n=$((n + 1)); done
echo "(--apply inserts the drops first and the accept last, so the accept ends up on top; each rule only if missing.)"
[ "$apply" -eq 1 ] || { echo "(dry run; add --apply as root)"; exit 0; }
[ "$(id -u)" -eq 0 ] || { echo "needs root" >&2; exit 1; }

# Refuse if Traefik's real address is not the one the accept rule names: the drops would then cut
# off xcelerate.gronext.in and prism.gronext.in. At boot Traefik may not be up yet: only a
# container that exists with another address is refused.
if command -v docker >/dev/null 2>&1; then
  real="$(docker inspect -f "{{(index .NetworkSettings.Networks \"$EDGE_NETWORK\").IPAddress}}" "$TRAEFIK_CONTAINER" 2>/dev/null || true)"
  if [ -z "$real" ]; then
    echo "warning: $TRAEFIK_CONTAINER not found on $EDGE_NETWORK; cannot check its address (pin it to $TRAEFIK_IP in compose.r440.yml)" >&2
  elif [ "$real" != "$TRAEFIK_IP" ]; then
    echo "refusing: Traefik is at $real but TRAEFIK_IP is $TRAEFIK_IP. Pin Traefik in compose.r440.yml first (infra/r440/README.md), recreate it, then run again." >&2
    exit 1
  fi
else
  echo "warning: docker not found; Traefik's address was not checked" >&2
fi

for ((i = ${#drops[@]} - 1; i >= 0; i--)); do
  # shellcheck disable=SC2086
  iptables -C DOCKER-USER ${drops[$i]} 2>/dev/null || iptables -I DOCKER-USER ${drops[$i]}
done
# shellcheck disable=SC2086
iptables -C DOCKER-USER $accept 2>/dev/null || iptables -I DOCKER-USER $accept
echo "applied."

if [ "$persist" -eq 1 ]; then
  unit_text "$(readlink -f "$0")" > /etc/systemd/system/mygronext-firewall.service
  systemctl daemon-reload && systemctl enable mygronext-firewall.service
  echo "persisted as mygronext-firewall.service"
fi
