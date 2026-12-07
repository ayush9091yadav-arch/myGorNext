#!/usr/bin/env bash
# Local prod-like rehearsal (Ruling 167): synthetic secrets, a local CA and pg_hba for one machine.
# Usage: infra/rehearsal/gen-env.sh <dir OUTSIDE git>
# Writes <dir>/dmz.env, <dir>/core.env (0600), <dir>/tls/{ca,server}.{crt,key}, <dir>/pg_hba.conf.
# Every value is random or synthetic (+9100 numbers are NOT used: production refuses them, and
# this is production mode). Nothing here is a real secret; never reuse these files on a VM.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$here/../.."
dir="${1:?usage: gen-env.sh <dir>}"
case "$(realpath -m "$dir")" in "$(realpath "$repo")"*) echo "refusing: <dir> must be outside the repo" >&2; exit 1 ;; esac
umask 077
mkdir -p "$dir/tls"
hex() { openssl rand -hex "${1:-24}"; }
key() { printf '%s:%s' "$1" "$(openssl rand -base64 32)"; }

# The rehearsal "LAN" (one docker network standing in for the VLANs) and the core bridge.
LAN_SUBNET=10.99.0.0/24
CORE_DOCKER_SUBNET=172.30.0.0/24
DB_HOST=core-db.rehearsal.test

[ -s "$dir/tls/ca.crt" ] || "$repo/infra/tls/make-certs.sh" "$dir/tls" "$DB_HOST" localhost 127.0.0.2 172.30.0.5 >/dev/null
# PgBouncer's certificate from the same CA; the DMZ API reaches it as core-pgbouncer.rehearsal.test.
[ -s "$dir/tls/pgbouncer.crt" ] ||
  "$repo/infra/tls/make-certs.sh" --pgbouncer "$dir/tls" core-pgbouncer.rehearsal.test >/dev/null
DMZ_CIDR="$LAN_SUBNET" CORE_DOCKER_SUBNET="$CORE_DOCKER_SUBNET" \
  envsubst '${DMZ_CIDR} ${CORE_DOCKER_SUBNET}' < "$repo/infra/postgres/pg_hba.conf.template" > "$dir/pg_hba.conf"
# One machine: PgBouncer also sits on the rehearsal LAN, so Postgres sees it from the LAN address
# (on the R440 it arrives from the core bridge). Allow portal_pooler from the LAN here only, above the rejects.
awk -v cidr="$LAN_SUBNET" '!done && /reject/ { print "hostssl   mygronext  portal_pooler " cidr "  scram-sha-256"; done=1 } { print }' \
  "$dir/pg_hba.conf" > "$dir/pg_hba.conf.new" && mv "$dir/pg_hba.conf.new" "$dir/pg_hba.conf"
# Ruling 292: the MinIO stand-in's server certificate, from the same rehearsal CA.
if [ ! -s "$dir/pdf-store/public.crt" ]; then
  mkdir -p "$dir/pdf-store"
  openssl req -new -nodes -newkey rsa:2048 -sha256 -subj "/O=GroNext/CN=pdf-store.rehearsal.test" \
    -keyout "$dir/pdf-store/private.key" -out "$dir/pdf-store/store.csr" 2>/dev/null
  openssl x509 -req -in "$dir/pdf-store/store.csr" -CA "$dir/tls/ca.crt" -CAkey "$dir/tls/ca.key" \
    -CAcreateserial -days 30 -sha256 -out "$dir/pdf-store/public.crt" \
    -extfile <(printf 'subjectAltName=DNS:pdf-store.rehearsal.test,IP:127.0.0.2\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature,keyEncipherment\nbasicConstraints=critical,CA:FALSE\n') 2>/dev/null
  rm -f "$dir/pdf-store/store.csr" "$dir/tls/ca.srl"
  chmod 644 "$dir/pdf-store/public.crt"
  chmod 600 "$dir/pdf-store/private.key"
fi
# Postgres (uid 999 in the container) must read its key and the rules; uid 101 nginx none of it.
chmod 644 "$dir/pg_hba.conf" "$dir/tls/server.crt" "$dir/tls/ca.crt"
chmod 600 "$dir/tls/server.key"
# Rehearsal copies only: PgBouncer (uid 70) reads its key without a chown (production: 70:70, 0600).
chmod 644 "$dir/tls/pgbouncer.crt" "$dir/tls/pgbouncer.key"

api_pw=$(hex); auth_pw=$(hex)
cat > "$dir/dmz.env" <<ENV
MYGRONEXT_TAG=${MYGRONEXT_TAG:-p5a-rehearsal}
PORTAL_ORIGINS=https://my.gronext.in
CORE_DB_HOST=$DB_HOST
PORTAL_API_PASSWORD=$api_pw
PORTAL_AUTH_PASSWORD=$auth_pw
REDIS_PASSWORD=$(hex)
TURNSTILE_SECRET=0x$(hex 16)
TURNSTILE_HOSTNAMES=my.gronext.in
CITY_HEADER=
SLIDES_CDN_ORIGIN=
PILOT_READ_ONLY=true
DELIVERIES_ENABLED=false
ORDERING_ENABLED=true
BUNDLES_ENABLED=false
REHEARSAL_DIR=$dir
LAN_SUBNET=$LAN_SUBNET
ENV
cat > "$dir/core.env" <<ENV
MYGRONEXT_TAG=${MYGRONEXT_TAG:-p5a-rehearsal}
CORE_VM_ADDR=127.0.0.2
CORE_DOCKER_SUBNET=$CORE_DOCKER_SUBNET
CORE_WORKER_IP=172.30.0.10
POSTGRES_PASSWORD=$(hex)
PORTAL_OWNER_PASSWORD=$(hex)
PORTAL_API_PASSWORD=$api_pw
PORTAL_AUTH_PASSWORD=$auth_pw
PORTAL_SYNC_PASSWORD=$(hex)
PORTAL_POOLER_PASSWORD=$(hex)
REDIS_PASSWORD=$(hex)
SAP_SQL_HOST=sap-sql.rehearsal.test
SAP_SQL_DB=REHEARSAL
SAP_SQL_USER=rehearsal_reader
SAP_SQL_PASSWORD=$(hex 12)
SAP_SQL_TRUST_SERVER_CERT=false
WA_PHONE_NUMBER_ID=100000000000001
WA_ACCESS_TOKEN=$(hex)
WA_API_VERSION=v21.0
WA_TEMPLATE_OTP=rehearsal_otp
WA_TEMPLATE_LOGIN_ALERT=rehearsal_login_alert
WA_TEMPLATE_PROVISIONING=rehearsal_provisioning
WA_TEMPLATE_SECURITY_ALERT=rehearsal_security_alert
WA_LANGUAGE=en
SMTP_URL=smtp://mail.rehearsal.test:25
MAIL_FROM=portal@rehearsal.test
ALERT_MOBILES=
ALERT_EMAILS=alerts@rehearsal.test
DIGEST_EMAILS=digest@rehearsal.test
BACKOFFICE_PHONE=+917900000103
PROVISIONING_ALLOWED_IPS=172.30.0.1
PROVISIONING_KEYS=$(key sc1)
ACCOUNT_SYNC_ENABLED=false
ACCOUNT_SYNC_MODE=incremental
DELIVERY_SOURCE=off
CATALOGUE_SOURCE=off
ISSUE_PUSH_URL=https://sc.rehearsal.test/api/method/partner_issue_receiver
ISSUE_PUSH_KEYS=$(key ip1)
ISSUE_RETENTION_DAYS=730
USAGE_RETENTION_MONTHS=24
ORDER_PUSH=http
ORDER_PUSH_URL=https://sc.rehearsal.test/api/method/portal_order_receiver
ORDER_STATUS_URL=https://sc.rehearsal.test/api/method/portal_order_status
ORDER_KEYS=$(key or1)
ORDER_ISSUE_PUSH_URL=https://sc.rehearsal.test/api/method/sales_connect.portal.order_issue_push
ORDER_ISSUE_STATUS_URL=https://sc.rehearsal.test/api/method/sales_connect.portal.order_issue_status
SLIDES_CDN_ORIGIN=
PILOT_READ_ONLY=true
PDF_SOURCE=s3
PDF_S3_BUCKET=mygronext-rehearsal-documents
PDF_S3_REGION=us-east-1
PDF_S3_ENDPOINT=https://pdf-store.rehearsal.test:9000
PDF_S3_PATH_STYLE=true
PDF_S3_ACCESS_KEY_ID=rhreader$(hex 6)
PDF_S3_SECRET_ACCESS_KEY=$(hex)
PDF_S3_CA_FILE=/etc/mygronext/tls/ca.crt
PDF_STORE_ROOT_USER=rhroot$(hex 6)
PDF_STORE_ROOT_PASSWORD=$(hex)
PDF_STORE_WRITER_KEY=rhwriter$(hex 6)
PDF_STORE_WRITER_SECRET=$(hex)
REHEARSAL_DIR=$dir
LAN_SUBNET=$LAN_SUBNET
ENV
chmod 600 "$dir/dmz.env" "$dir/core.env"
echo "rehearsal env in $dir"
