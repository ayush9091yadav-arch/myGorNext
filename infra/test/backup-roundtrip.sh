#!/usr/bin/env bash
# Round trip on the dev DB with a throwaway age key: backup -> restore-test -> failure paths.
# Needs: dev DB up (pnpm db:up, migrated), docker, and `age`/`age-keygen` on PATH.
# pg_dump is taken from PATH, else run from the postgres:17 image.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$here/../.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
command -v age >/dev/null && command -v age-keygen >/dev/null || fail "age and age-keygen must be on PATH"

if ! command -v pg_dump >/dev/null; then
  mkdir "$work/bin"
  printf '#!/usr/bin/env bash\nexec docker run --rm -i --network host postgres:17 pg_dump "$@"\n' > "$work/bin/pg_dump"
  chmod +x "$work/bin/pg_dump"
  export PATH="$work/bin:$PATH"
fi

set -a; . "$repo/infra/dev/.env"; set +a
export BACKUP_DATABASE_URL="$DATABASE_URL_ADMIN"

age-keygen -o "$work/id.txt" 2>/dev/null
export BACKUP_AGE_PUBKEY="$(age-keygen -y "$work/id.txt")"

out="$("$here/../backup/pg-backup.sh" "$work/out")"
[[ "$out" =~ portal-[0-9]{8}-[0-9]{4}\.dump\.age$ ]] || fail "unexpected file name: $out"
[ -s "$out" ] || fail "backup file empty"
head -c 20 "$out" | grep -q 'age-encryption.org' || fail "output is not age-encrypted"

"$here/../backup/restore-test.sh" "$out" "$work/id.txt" | tee "$work/restore.log"
grep -q 'restore ok' "$work/restore.log" || fail "restore did not report ok"

# A failing dump must fail the script and leave no backup behind.
if BACKUP_DATABASE_URL='postgres://nobody@127.0.0.1:1/none' "$here/../backup/pg-backup.sh" "$work/bad" >/dev/null 2>&1; then
  fail "backup with a bad database URL should exit non-zero"
fi
[ -z "$(ls -A "$work/bad" 2>/dev/null)" ] || fail "failed backup left a file behind"

echo "backup-roundtrip.sh: PASS"
