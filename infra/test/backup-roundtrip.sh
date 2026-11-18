#!/usr/bin/env bash
# Round trip on the dev DB with a throwaway age key: backup -> restore-test -> failure paths.
# Needs: dev DB up (pnpm db:up, migrated), docker, and `age`/`age-keygen` on PATH.
# Works on a clean migrated DB: it seeds one throwaway core.firm row and removes it on exit.
# pg_dump/psql are taken from PATH, else run from the postgres:17.12 image.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$here/../.."
work="$(mktemp -d)"
seeded=""
cleanup() {
  if [ -n "$seeded" ]; then
    psql -X -q -v ON_ERROR_STOP=1 --dbname="$BACKUP_DATABASE_URL" \
      -c "DELETE FROM core.firm WHERE card_code = '$seeded'" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
command -v age >/dev/null && command -v age-keygen >/dev/null || fail "age and age-keygen must be on PATH"

mkdir "$work/bin"
for tool in pg_dump psql; do
  if ! command -v "$tool" >/dev/null; then
    printf '#!/usr/bin/env bash\nexec docker run --rm -i --network host -e PGPASSWORD postgres:17.12 %s "$@"\n' "$tool" > "$work/bin/$tool"
    chmod +x "$work/bin/$tool"
  fi
done
export PATH="$work/bin:$PATH"

set -a; . "$repo/infra/dev/.env"; set +a
# Split the password out of the dev URL: the script refuses URLs that embed one.
export PGPASSWORD="$(printf '%s' "$DATABASE_URL_ADMIN" | sed -E 's#^[a-z]+://[^:]+:([^@]*)@.*#\1#')"
export BACKUP_DATABASE_URL="$(printf '%s' "$DATABASE_URL_ADMIN" | sed -E 's#^([a-z]+://[^:]+):[^@]*@#\1@#')"

# The restore drill needs at least one core.firm row; seed a throwaway one (no real dealer data).
seeded="RT-$(date +%s)-$$"
psql -X -q -v ON_ERROR_STOP=1 --dbname="$BACKUP_DATABASE_URL" -c \
  "INSERT INTO core.firm (card_code, name, group_key) VALUES ('$seeded', 'Roundtrip Test', 'rt')" \
  || fail "could not seed core.firm (is the dev DB migrated?)"

age-keygen -o "$work/id.txt" 2>/dev/null
export BACKUP_AGE_PUBKEY="$(age-keygen -y "$work/id.txt")"

out="$("$here/../backup/pg-backup.sh" "$work/out")"
[[ "$out" =~ portal-[0-9]{8}-[0-9]{6}\.dump\.age$ ]] || fail "unexpected file name: $out"
[ -s "$out" ] || fail "backup file empty"
head -c 20 "$out" | grep -q 'age-encryption.org' || fail "output is not age-encrypted"

"$here/../backup/restore-test.sh" "$out" "$work/id.txt" | tee "$work/restore.log"
grep -q 'restore ok' "$work/restore.log" || fail "restore did not report ok"

# An URL that embeds a password is refused.
if BACKUP_DATABASE_URL='postgres://u:secret@127.0.0.1:1/x' "$here/../backup/pg-backup.sh" "$work/bad" >/dev/null 2>&1; then
  fail "URL with embedded password should be refused"
fi

# A failing dump must fail the script and leave no backup behind.
if BACKUP_DATABASE_URL='postgres://nobody@127.0.0.1:1/none' "$here/../backup/pg-backup.sh" "$work/bad" >/dev/null 2>&1; then
  fail "backup with a bad database URL should exit non-zero"
fi
[ -z "$(ls -A "$work/bad" 2>/dev/null)" ] || fail "failed backup left a file behind"

echo "backup-roundtrip.sh: PASS"
