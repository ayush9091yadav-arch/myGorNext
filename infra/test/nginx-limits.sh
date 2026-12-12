#!/usr/bin/env bash
# Per-IP request limits (docs/deploy/nginx-ip-limits.md), tested on the pinned nginx image the web
# image is built from, with a stub "api" behind it. Needs docker and curl. No image build needed.
# Checks, for the template as shipped (Cloudflare/DMZ: client in CF-Connecting-IP) and for the
# single-host rewrite make-nginx-template.sh makes (client in X-Forwarded-For from Traefik):
#   nginx -t passes; sign-in from one IP is refused with the API's 429 shape and Retry-After while a
#   second IP still passes; normal API traffic of one IP passes; health is never limited; signed-in
#   requests (bearer or __Host-sid) are limited per session, not per IP, and the per-IP flood
#   guard stops made-up tokens; no token reaches the access log.
# Usage: infra/test/nginx-limits.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

fail() { echo "FAIL: $*" >&2; cleanup; exit 1; }
image="$(grep -E '^FROM nginxinc/nginx-unprivileged' apps/web/Dockerfile | head -1 | awk '{print $2}')"
[ -n "$image" ] || { echo "FAIL: no nginx base image in apps/web/Dockerfile" >&2; exit 1; }
net="mgn-limits-test-$$"
subnet="172.29.$((RANDOM % 200 + 20)).0/24"
work="$(mktemp -d "$PWD/.nginx-limits-XXXXXX")"
cleanup() {
  docker ps -aq --filter "label=mgn-limits-test=$$" | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

docker network create --subnet "$subnet" "$net" >/dev/null

# The stub API: answers every path with 200 JSON.
cat > "$work/stub.conf" <<'CONF'
server {
    listen 3000;
    default_type application/json;
    location / { return 200 '{"ok":true}'; }
}
CONF
docker run -d --label "mgn-limits-test=$$" --name "mgn-stub-api-$$" --network "$net" --network-alias api \
  -v "$work/stub.conf:/etc/nginx/conf.d/default.conf:ro" "$image" >/dev/null

# The single-host rewrite, as /srv/mygronext/deploy/make-nginx-template.sh does it (same awk).
edge_subnet="$subnet"
awk -v edge="$edge_subnet" '
  /^server \{/ && !done { print; print "    set_real_ip_from " edge ";"; print "    real_ip_header X-Forwarded-For;"; print "    real_ip_recursive off;"; done=1; next }
  /Strict-Transport-Security/ { next }
  /proxy_set_header cf-connecting-ip/ {
    print "        proxy_set_header x-client-ip $remote_addr;"
    print "        proxy_set_header x-client-country \"IN\";"
    print "        proxy_set_header X-Forwarded-For \"\";"
    next }
  { print }
' infra/nginx/portal.conf.template > "$work/single-host.template"
grep -q 'set_real_ip_from' "$work/single-host.template" && grep -q 'x-client-ip' "$work/single-host.template" ||
  fail "single-host rewrite: template shape changed"
if grep -v '^[[:space:]]*#' "$work/single-host.template" | grep -q 'cf-connecting-ip'; then
  fail "single-host rewrite: cf-connecting-ip left"
fi

start_web() { # name template
  docker run -d --label "mgn-limits-test=$$" --name "$1" --network "$net" --tmpfs /tmp \
    --tmpfs '/etc/nginx/conf.d:uid=101,gid=101,mode=0755' --cap-drop ALL \
    -v "$2:/etc/nginx/templates/default.conf.template:ro" \
    -e SLIDES_CDN_ORIGIN= -e NGINX_ENVSUBST_FILTER='^SLIDES_CDN_ORIGIN$' "$image" >/dev/null
  local ip="" i
  for i in $(seq 1 30); do
    ip="$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "$1")"
    [ -n "$ip" ] && curl -fs -o /dev/null "http://$ip:8080/nginx-health" && { echo "$ip"; return; }
    sleep 0.5
  done
  docker logs "$1" >&2
  fail "$1 did not start"
}

code() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$@"; }
# A well-formed 43-character session token, the same for the same letter.
tok() { printf '%s' "$(printf "$1%.0s" $(seq 1 22))$(printf 'x%.0s' $(seq 1 21))"; }

check_layout() { # label template header-name
  local label="$1" tpl="$2" hdr="$3" ip a b c d
  ip="$(start_web "mgn-web-$label-$$" "$tpl")"
  docker exec "mgn-web-$label-$$" nginx -t >/dev/null 2>&1 || fail "$label: nginx -t"
  local login="http://$ip:8080/v1/auth/otp/request"
  ok=0; limited=0
  for _ in $(seq 1 40); do
    c="$(code -X POST -H "$hdr: 203.0.113.10" "$login")"
    case "$c" in 200) ok=$((ok + 1)) ;; 429) limited=$((limited + 1)) ;; *) fail "$label: sign-in answered $c" ;; esac
  done
  [ "$ok" -ge 20 ] && [ "$ok" -le 24 ] || fail "$label: expected about 20 sign-in requests through, got $ok"
  [ "$limited" -ge 16 ] || fail "$label: a flood of sign-in from one IP was not refused ($limited refused)"
  curl -s -i -X POST -H "$hdr: 203.0.113.10" "$login" > "$work/429.txt"
  grep -q '^HTTP/1.1 429' "$work/429.txt" || fail "$label: not a 429"
  grep -qi '^retry-after: 60' "$work/429.txt" || fail "$label: no Retry-After 60"
  grep -qi '^content-type: application/json' "$work/429.txt" || fail "$label: 429 is not JSON"
  grep -Eq '"error":\{"code":"rate_limited","message":"Too many requests","requestId":"[0-9a-f]{32}","details":\{"retryAfterSeconds":60\}\}' "$work/429.txt" ||
    fail "$label: 429 body is not the API error shape"
  # A second IP is untouched, on sign-in and on everything else.
  [ "$(code -X POST -H "$hdr: 203.0.113.11" "$login")" = 200 ] || fail "$label: a second IP was refused"
  # The same IP is refused on verify too (one zone), but its normal API use passes.
  for i in $(seq 1 150); do
    c="$(code -H "$hdr: 203.0.113.12" "http://$ip:8080/v1/catalogue/items?page=$i")"
    [ "$c" = 200 ] || fail "$label: normal API use refused at request $i ($c)"
  done
  # Public endpoints: 60 a minute and a burst of 30.
  ok=0
  for _ in $(seq 1 120); do
    c="$(code -H "$hdr: 203.0.113.13" "http://$ip:8080/v1/public/contact")"
    [ "$c" = 200 ] && ok=$((ok + 1))
  done
  [ "$ok" -ge 30 ] && [ "$ok" -le 36 ] || fail "$label: public limit let $ok of 120 through"
  # A webhook path stays under the general limit.
  for i in $(seq 1 60); do
    [ "$(code -H "$hdr: 203.0.113.14" "http://$ip:8080/v1/public/whatsapp")" = 200 ] || fail "$label: webhook limited"
  done
  # App-update downloads (resilience L7) are under the public zone: 60 a minute, burst 120.
  asset="http://$ip:8080/v1/public/app-updates/assets/$(printf 'A%.0s' $(seq 1 43))"
  ok=0
  for _ in $(seq 1 200); do
    c="$(code -H "$hdr: 203.0.113.16" "$asset")"
    [ "$c" = 200 ] && ok=$((ok + 1))
  done
  [ "$ok" -ge 120 ] && [ "$ok" -le 126 ] || fail "$label: update downloads let $ok of 200 through"
  curl -s -i -H "$hdr: 203.0.113.16" "$asset" | grep -qi '^retry-after: 30' || fail "$label: update download refusal is not the public 429"
  # Downloads: 2 a second and a burst of 10.
  ok=0
  for _ in $(seq 1 30); do
    c="$(code -H "$hdr: 203.0.113.15" "http://$ip:8080/v1/documents/0a1b2c3d-0000-0000-0000-000000000000/pdf")"
    [ "$c" = 200 ] && ok=$((ok + 1))
  done
  [ "$ok" -ge 10 ] && [ "$ok" -le 14 ] || fail "$label: download limit let $ok of 30 through"
  # Signed-in requests (owner 12-12-2026) are limited per session, not per address. Downloads:
  # 5 a second and a burst of 30 per session; a second session, and a request without one, from
  # the same address each have their own bucket.
  pdf="http://$ip:8080/v1/documents/0a1b2c3d-0000-0000-0000-000000000000/pdf"
  ok=0
  for _ in $(seq 1 60); do
    c="$(code -H "$hdr: 203.0.113.20" -H "Cookie: theme=x; __Host-sid=$(tok k)" "$pdf")"
    [ "$c" = 200 ] && ok=$((ok + 1))
  done
  [ "$ok" -ge 30 ] && [ "$ok" -le 42 ] || fail "$label: per-session download limit let $ok of 60 through"
  [ "$(code -H "$hdr: 203.0.113.20" -H "Authorization: Bearer $(tok m)" "$pdf")" = 200 ] ||
    fail "$label: a second session on the same address was refused"
  [ "$(code -H "$hdr: 203.0.113.20" "$pdf")" = 200 ] || fail "$label: a request without a session was refused"
  # The key is the token prefix: a token differing only after character 22 shares the (now spent)
  # bucket, so a quick run of 10 is refused at least once; its own bucket (burst 30) would pass all
  # 10. Not a single request: under load the bucket leaks a slot (5 a second) before it arrives.
  local twin refused=0
  twin="$(tok k | cut -c1-22)$(printf 'Z%.0s' $(seq 1 21))"
  for _ in $(seq 1 10); do
    [ "$(code -H "$hdr: 203.0.113.21" -H "Cookie: __Host-sid=$twin" "$pdf")" = 429 ] && refused=$((refused + 1))
  done
  [ "$refused" -ge 1 ] || fail "$label: the session key is not the token prefix"
  # A malformed token counts as no session: per address, 2 a second and a burst of 10.
  ok=0
  for _ in $(seq 1 30); do
    c="$(code -H "$hdr: 203.0.113.22" -H "Authorization: Bearer short" "$pdf")"
    [ "$c" = 200 ] && ok=$((ok + 1))
  done
  [ "$ok" -ge 10 ] && [ "$ok" -le 14 ] || fail "$label: malformed-token downloads let $ok of 30 through"
  # API: 20 a second and a burst of 100 per session.
  ok=0
  for i in $(seq 1 160); do
    c="$(code -H "$hdr: 203.0.113.23" -H "Authorization: Bearer $(tok n)" "http://$ip:8080/v1/home?i=$i")"
    [ "$c" = 200 ] && ok=$((ok + 1))
  done
  [ "$ok" -ge 100 ] && [ "$ok" -lt 160 ] || fail "$label: per-session API limit let $ok of 160 through"
  got=""
  for _ in $(seq 1 40); do
    curl -s -i -H "$hdr: 203.0.113.23" -H "Authorization: Bearer $(tok n)" "http://$ip:8080/v1/home" > "$work/s429.txt"
    grep -q '^HTTP/1.1 429' "$work/s429.txt" && { got=1; break; }
  done
  [ -n "$got" ] && grep -qi '^retry-after: 5' "$work/s429.txt" || fail "$label: per-session refusal is not the API 429"
  # The flood guard: many made-up tokens from one address hit the per-address ceiling
  # (300 a second, burst 1000). 3000 requests, 50 at a time, each with its own token.
  : > "$work/flood.cfg"
  for i in $(seq 1 3000); do
    printf 'url = "http://%s:8080/v1/home"\nheader = "%s: 203.0.113.24"\nheader = "Authorization: Bearer %s"\noutput = "/dev/null"\nwrite-out = "%%{http_code}\\n"\nnext\n' \
      "$ip" "$hdr" "$(printf '%022dFFFFFFFFFFFFFFFFFFFFF' "$i")" >> "$work/flood.cfg"
  done
  sed -i '$d' "$work/flood.cfg" # no "next" after the last request
  limited="$(curl -s --parallel --parallel-max 50 -K "$work/flood.cfg" | grep -c '^429$' || true)"
  echo "  $label: the flood guard refused $limited of 3000"
  [ "$limited" -ge 1 ] || fail "$label: 3000 made-up tokens from one address were never refused"
  [ "$limited" -le 2000 ] || fail "$label: the flood guard refused within its burst of 1000 ($limited of 3000)"
  [ "$(code -H "$hdr: 203.0.113.25" -H "Authorization: Bearer $(tok p)" "http://$ip:8080/v1/home")" = 200 ] ||
    fail "$label: the flood guard refused another address"
  # No token, cookie or Authorization value reaches the access log.
  docker logs "mgn-web-$label-$$" > "$work/web.log" 2>&1
  if grep -q "$(tok k | cut -c1-22)" "$work/web.log"; then
    grep "$(tok k | cut -c1-22)" "$work/web.log" | head -3 >&2
    fail "$label: a session token reached the access log"
  fi
  # Health is never limited and /v1/ready stays hidden.
  for _ in $(seq 1 150); do [ "$(code "http://$ip:8080/nginx-health")" = 200 ] || fail "$label: health limited"; done
  [ "$(code "http://$ip:8080/v1/ready")" = 404 ] || fail "$label: /v1/ready exposed"
  # The security header the web sends on every page.
  curl -sI "http://$ip:8080/" | grep -i '^content-security-policy:' | grep -q 'upgrade-insecure-requests' ||
    fail "$label: the web CSP lacks upgrade-insecure-requests"
  # Privacy: the access log has the path and no query string (search words must not be logged).
  [ "$(code -H "$hdr: 203.0.113.17" "http://$ip:8080/v1/catalogue/products?q=zzsecretwordzz&brand=x")" = 200 ] ||
    fail "$label: search request failed"
  docker logs "mgn-web-$label-$$" > "$work/web.log" 2>&1
  grep -q 'GET /v1/catalogue/products" 200' "$work/web.log" || { tail -3 "$work/web.log" >&2; fail "$label: access log line missing or not in the privacy format"; }
  ! grep -q 'zzsecretwordzz' "$work/web.log" || fail "$label: a search word reached the access log"
  # The refusal is logged at warn level.
  docker logs "mgn-web-$label-$$" > "$work/web.log" 2>&1
  grep -q '\[warn\].*limiting requests' "$work/web.log" || { grep -i limit "$work/web.log" | head -3 >&2; fail "$label: no warn log line for a refusal"; }
  echo "ok: $label"
}

check_layout dmz "$PWD/infra/nginx/portal.conf.template" CF-Connecting-IP
check_layout single-host "$work/single-host.template" X-Forwarded-For

# On the single host a forged CF-Connecting-IP must not pick the bucket: the key is the real client.
ip="$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "mgn-web-single-host-$$")"
limited=0
for i in $(seq 1 40); do
  c="$(code -X POST -H 'X-Forwarded-For: 203.0.113.99' -H "CF-Connecting-IP: 198.51.100.$i" "http://$ip:8080/v1/auth/otp/verify")"
  [ "$c" = 429 ] && limited=$((limited + 1))
done
[ "$limited" -ge 10 ] || fail "single-host: a forged CF-Connecting-IP escaped the limit ($limited refused of 40)"
echo "nginx-limits.sh: PASS"
