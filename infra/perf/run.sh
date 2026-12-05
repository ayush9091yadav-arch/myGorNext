#!/usr/bin/env bash
# The repeatable performance check (docs/performance.md): throwaway Postgres + Redis, migrate,
# seed 5,000 fake stores, EXPLAIN the API's real queries, drive the real API with virtual users,
# print p50/p95/p99 per endpoint and the top statements of pg_stat_statements.
#
#   infra/perf/run.sh [all|up|seed|explain|load|sync|down]      (default: all)
#   env: PERF_FIRMS=5000 PERF_ITEMS=1500 PERF_YEARS=5 PERF_VUS=1000 PERF_SECONDS=60 (see the doc)
#
# Everything runs on 127.0.0.1:5460 / :6460; the dev database on 5432 is never touched. Needs
# Node 26, pnpm and docker. Seeding 5,000 stores takes ~5 minutes and ~8 GB of disk.
set -euo pipefail
cd "$(dirname "$0")/../.."

export NODE_ENV=test
export POSTGRES_USER=postgres POSTGRES_PASSWORD=perf_admin_pw POSTGRES_DB=mygronext
export PORTAL_OWNER_PASSWORD=perf_owner_pw PORTAL_API_PASSWORD=perf_api_pw
export PORTAL_AUTH_PASSWORD=perf_auth_pw PORTAL_SYNC_PASSWORD=perf_sync_pw
export DATABASE_URL_ADMIN=postgres://postgres:perf_admin_pw@127.0.0.1:5460/mygronext
export DATABASE_URL_OWNER=postgres://portal_owner:perf_owner_pw@127.0.0.1:5460/mygronext
export DATABASE_URL_API=postgres://portal_api:perf_api_pw@127.0.0.1:5460/mygronext
export DATABASE_URL_AUTH=postgres://portal_auth:perf_auth_pw@127.0.0.1:5460/mygronext
export DATABASE_URL_SYNC=postgres://portal_sync:perf_sync_pw@127.0.0.1:5460/mygronext
export REDIS_URL=redis://127.0.0.1:6460

compose() { docker compose -p mygronext-perf -f infra/perf/compose.yml "$@"; }
psql_admin() { compose exec -T postgres psql -q -U postgres mygronext "$@"; }

up() {
  compose up -d --wait
  pnpm --filter @mygronext/db migrate
  psql_admin -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements'
}
seed() {
  psql_admin -c 'DROP SCHEMA IF EXISTS perf_seed CASCADE' \
    -c 'TRUNCATE core.firm, auth.person, catalogue.brand, catalogue.item_group, catalogue.offer, catalogue.sync_state, catalogue.sales_state, catalogue.offer_sync_state, catalogue.item_sales, catalogue.bestseller, catalogue.item_presence, analytics.event CASCADE'
  node packages/db/scripts/perf-seed.mjs
}
build() { pnpm exec turbo run build --filter=@mygronext/api... --filter=@mygronext/sync-worker... >/dev/null; }
explain() { build; node apps/api/scripts/perf-explain.mjs "$@"; }
load() { build; node apps/api/scripts/perf-load.mjs; }
sync() { build; (cd apps/sync-worker && node scripts/perf-sync.ts); }

case "${1:-all}" in
  up) up ;;
  seed) seed ;;
  explain) shift; explain "$@" ;;
  load) load ;;
  sync) sync ;;
  down) compose down -v ;;
  all) up; seed; explain; load ;;
  *) echo "usage: $0 [all|up|seed|explain|load|sync|down]" >&2; exit 2 ;;
esac
