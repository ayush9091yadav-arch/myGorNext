#!/usr/bin/env bash
# End-to-end backup and restore on the dev DB with a throwaway age key (Rulings 165-166):
#   1. URL mode backup -> restore drill in a throwaway container (owners, RLS, grants checked)
#   2. container mode backup (docker exec, as the pilot runs it) -> pg-restore.sh into a NEW
#      scratch database on the dev container -> restore-check -> per-table row counts equal the
#      source -> scratch database dropped
#   3. failure paths: an URL with a password, a bad URL, a restore over an existing database or
#      over mygronext, a missing role; prune keeps the newest files.
# Needs: dev DB up (pnpm db:up, migrated), docker, and `age`/`age-keygen` on PATH.
# Seeds one throwaway core.firm row and removes it on exit. pg_dump/psql come from PATH, else the
# postgres:17.12 image (also when the PATH copy is older than 17). DEV_PG_CONTAINER (default mygronext-dev-postgres-1) is the dev container.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$here/../.."
work="$(mktemp -d)"
container="${DEV_PG_CONTAINER:-mygronext-dev-postgres-1}"
scratch="mygronext_rt_restore_$$"
seeded=""
cleanup() {
  if [ -n "$seeded" ]; then
    psql -X -q -v ON_ERROR_STOP=1 --dbname="$BACKUP_DATABASE_URL" \
      -c "DELETE FROM core.firm WHERE card_code = '$seeded'" >/dev/null 2>&1 || true
  fi
  docker exec "$container" psql -U postgres -d postgres -qc "drop database if exists $scratch" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
command -v age >/dev/null && command -v age-keygen >/dev/null || fail "age and age-keygen must be on PATH"

mkdir "$work/bin"
# A client older than the server (e.g. the runner's pg_dump 16 against Postgres 17) refuses to dump,
# so anything below major 17 also goes through the image.
pg_major() { "$1" --version 2>/dev/null | sed -nE 's/.* ([0-9]+)(\.[0-9]+)*( .*)?$/\1/p' | head -1; }
for tool in pg_dump psql; do
  if ! command -v "$tool" >/dev/null || [ "$(pg_major "$tool")" -lt 17 ] 2>/dev/null || [ -z "$(pg_major "$tool")" ]; then
    printf '#!/usr/bin/env bash\nexec docker run --rm -i --network host -e PGPASSWORD postgres:17.12 %s "$@"\n' "$tool" > "$work/bin/$tool"
    chmod +x "$work/bin/$tool"
  fi
done
export PATH="$work/bin:$PATH"

set -a; . "$repo/infra/dev/.env"; set +a
# Split the password out of the dev URL: the script refuses URLs that embed one.
export PGPASSWORD="$(printf '%s' "$DATABASE_URL_ADMIN" | sed -E 's#^[a-z]+://[^:]+:([^@]*)@.*#\1#')"
export BACKUP_DATABASE_URL="$(printf '%s' "$DATABASE_URL_ADMIN" | sed -E 's#^([a-z]+://[^:]+):[^@]*@#\1@#')"
srcdb="$(printf '%s' "$DATABASE_URL_ADMIN" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')"

# The restore drill needs at least one core.firm row; seed a throwaway one (no real dealer data).
seeded="RT-$(date +%s)-$$"
psql -X -q -v ON_ERROR_STOP=1 --dbname="$BACKUP_DATABASE_URL" -c \
  "INSERT INTO core.firm (card_code, name, group_key) VALUES ('$seeded', 'Roundtrip Test', 'rt')" \
  || fail "could not seed core.firm (is the dev DB migrated?)"

age-keygen -o "$work/id.txt" 2>/dev/null
export BACKUP_AGE_PUBKEY="$(age-keygen -y "$work/id.txt")"

# 1. URL mode -> throwaway restore drill.
out="$("$here/../backup/pg-backup.sh" "$work/out")"
[[ "$out" =~ portal-[0-9]{8}-[0-9]{6}\.dump\.age$ ]] || fail "unexpected file name: $out"
[ -s "$out" ] || fail "backup file empty"
head -c 20 "$out" | grep -q 'age-encryption.org' || fail "output is not age-encrypted"
[ "$(stat -c %a "$out")" = "600" ] || fail "backup file is not mode 600"
"$here/../backup/restore-test.sh" "$out" "$work/id.txt" | tee "$work/restore.log"
grep -q 'restore ok' "$work/restore.log" || fail "restore drill did not report ok"
grep -q 'restore check ok' "$work/restore.log" || fail "restore drill did not run the check"

# 2. Container mode (the pilot's way) -> pg-restore.sh into a new scratch database.
sleep 1 # a distinct file name
out2="$(BACKUP_CONTAINER="$container" BACKUP_DB="$srcdb" BACKUP_DATABASE_URL= "$here/../backup/pg-backup.sh" "$work/out")"
[ "$out2" != "$out" ] && [ -s "$out2" ] || fail "container-mode backup missing"
"$here/../backup/pg-restore.sh" "$out2" "$work/id.txt" "$container" "$scratch" | tee "$work/restore2.log"
grep -q "restored into $scratch" "$work/restore2.log" || fail "pg-restore did not finish"
counts() {
  docker exec "$container" psql -X -U postgres -d "$1" -Atc "
    select string_agg(format('%s.%s=%s', schemaname, relname, n), ' ' order by schemaname, relname)
      from (select schemaname, relname,
                   (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', schemaname, relname), false, true, '')))[1]::text::int as n
              from pg_stat_user_tables) t"
}
[ "$(counts "$srcdb")" = "$(counts "$scratch")" ] || fail "restored row counts differ from the source"
echo "row counts: equal in $(counts "$scratch" | wc -w) tables"

# 3. Failure paths.
if "$here/../backup/pg-restore.sh" "$out2" "$work/id.txt" "$container" "$scratch" >/dev/null 2>&1; then
  fail "restore over an existing database must be refused"
fi
if "$here/../backup/pg-restore.sh" "$out2" "$work/id.txt" "$container" mygronext >/dev/null 2>&1; then
  fail "restore over mygronext must be refused"
fi
if BACKUP_DATABASE_URL='postgres://u:secret@127.0.0.1:1/x' "$here/../backup/pg-backup.sh" "$work/bad" >/dev/null 2>&1; then
  fail "URL with embedded password should be refused"
fi
if BACKUP_DATABASE_URL='postgres://nobody@127.0.0.1:1/none' "$here/../backup/pg-backup.sh" "$work/bad" >/dev/null 2>&1; then
  fail "backup with a bad database URL should exit non-zero"
fi
if BACKUP_CONTAINER=no-such-container-$$ "$here/../backup/pg-backup.sh" "$work/bad" >/dev/null 2>&1; then
  fail "backup from a missing container should exit non-zero"
fi
[ -z "$(ls -A "$work/bad" 2>/dev/null)" ] || fail "failed backup left a file behind"

# Prune: old files go, the newest <keep> stay whatever their age.
mkdir "$work/prune"
for d in 1 2 3 40 41 42; do
  f="$work/prune/portal-$(printf '%08d' "$d")-000000.dump.age"
  : > "$f"; touch -d "$d days ago" "$f"
done
"$here/../backup/pg-backup-prune.sh" "$work/prune" 30 2 >/dev/null
[ "$(ls "$work/prune" | wc -l)" = "3" ] || fail "prune should keep the 3 files under 30 days"
"$here/../backup/pg-backup-prune.sh" "$work/prune" 1 2 >/dev/null
[ "$(ls "$work/prune" | wc -l)" = "2" ] || fail "prune must keep the newest 2 whatever their age"

echo "backup-roundtrip.sh: PASS"
