#!/usr/bin/env bash
# Smoke check of a restored database (Ruling 166), run inside a Postgres container as postgres.
# Usage: restore-check.sh <container> <db> [--min-migrations N] [--allow-empty]
# Checks: the migrations table is there with at least N rows; every dealer.* table has RLS enabled
# and forced; the four portal roles own/read what they should; core.firm has rows (unless
# --allow-empty); a policy-scoped read as portal_api sees nothing without a firm set.
set -euo pipefail
container="${1:?usage: restore-check.sh <container> <db> [--min-migrations N] [--allow-empty]}"
db="${2:?usage: restore-check.sh <container> <db>}"
shift 2
min=1
allow_empty=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --min-migrations) min="${2:?}"; shift 2 ;;
    --allow-empty) allow_empty=1; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
q() { docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d "$db" -Atc "$1"; }
fail() { echo "restore check FAILED: $*" >&2; exit 1; }

n=$(q 'select count(*) from public.schema_migrations')
[ "$n" -ge "$min" ] || fail "schema_migrations has $n rows, expected at least $min"

no_rls=$(q "select string_agg(c.relname, ',') from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where s.nspname = 'dealer' and c.relkind = 'r' and not (c.relrowsecurity and c.relforcerowsecurity)")
[ -z "$no_rls" ] || fail "dealer tables without forced RLS: $no_rls"

owner=$(q "select count(*) from pg_tables where schemaname in ('core','dealer','auth') and tableowner <> 'portal_owner'")
[ "$owner" = "0" ] || fail "$owner core/dealer/auth tables are not owned by portal_owner"

for check in \
  "has_table_privilege('portal_api', 'dealer.ledger_line', 'SELECT')" \
  "has_table_privilege('portal_sync', 'dealer.ledger_line', 'INSERT')" \
  "has_table_privilege('portal_auth', 'auth.person', 'SELECT')" \
  "not has_table_privilege('portal_api', 'dealer.ledger_line', 'INSERT')" \
  "not has_table_privilege('portal_api', 'audit.event', 'SELECT')" \
  "not has_schema_privilege('portal_api', 'otp', 'USAGE')"; do
  [ "$(q "select $check")" = "t" ] || fail "grant check: $check"
done

firms=$(q 'select count(*) from core.firm')
[ -n "$allow_empty" ] || [ "$firms" -gt 0 ] || fail "core.firm is empty"

# Under RLS, portal_api with no firm in the session sees no dealer rows.
leak=$(q "set role portal_api; select count(*) from dealer.ledger_line" | tail -n 1)
[ "$leak" = "0" ] || fail "portal_api read $leak ledger rows with no firm set"

echo "restore check ok: migrations=$n firms=$firms rls=forced grants=ok"
