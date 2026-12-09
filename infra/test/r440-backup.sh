#!/usr/bin/env bash
# Runs infra/r440/backup/backup-run.sh against fake docker, age and mountpoint (no Docker, no real
# NAS, no root), and checks the systemd units name the right paths.
# Usage: infra/test/r440-backup.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
repo="$(pwd)"
fail() { echo "FAIL: $*" >&2; exit 1; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/backups" "$tmp/nas/mygronext"

# docker exec <c> pg_dump ... prints fake dump bytes. age -r KEY -o FILE copies stdin to FILE.
cat > "$tmp/bin/docker" <<'SH'
#!/bin/sh
[ "$1" = exec ] || { echo "unexpected docker $*" >&2; exit 1; }
echo "FAKE-PG-DUMP"
SH
cat > "$tmp/bin/age" <<'SH'
#!/bin/sh
out=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; esac; shift; done
{ printf 'age-encryption.org/v1\n'; cat; } > "$out"
SH
# mountpoint -q DIR succeeds only for the fake NAS mount when FAKE_NAS_MOUNTED=1.
cat > "$tmp/bin/mountpoint" <<'SH'
#!/bin/sh
[ "${FAKE_NAS_MOUNTED:-0}" = 1 ] && [ "$2" = "$FAKE_NAS" ]
SH
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH"
export BACKUP_ENV=/nonexistent REPO_DIR="$repo" BACKUP_AGE_PUBKEY=age1fake BACKUP_CONTAINER=fake-pg \
  BACKUP_DIR="$tmp/backups" NAS_MOUNT="$tmp/nas" NAS_DIR="$tmp/nas/mygronext" KEEP_DAYS=30 FAKE_NAS="$tmp/nas"
run="$repo/infra/r440/backup/backup-run.sh"

# NAS not mounted: non-zero, clear message, the local encrypted file still exists.
if FAKE_NAS_MOUNTED=0 "$run" >"$tmp/out1" 2>&1; then fail "exit 0 with the NAS not mounted"; fi
grep -q 'NAS not mounted' "$tmp/out1" || fail "no clear NAS message: $(cat "$tmp/out1")"
local1="$(find "$tmp/backups" -name 'portal-*.dump.age')"
[ -n "$local1" ] || fail "no local backup written when the NAS is missing"
[ -z "$(find "$tmp/nas/mygronext" -type f)" ] || fail "something copied without a NAS"
head -c 21 "$local1" | grep -q 'age-encryption.org/v1' || fail "backup is not the encrypted output"
if grep -q FAKE-PG-DUMP "$local1" && ! head -1 "$local1" | grep -q age-encryption; then fail "plain dump on disk"; fi

# NAS mounted: encrypted file written and copied; old files pruned, newest kept.
sleep 1
old="$tmp/backups/portal-20200101-000000.dump.age"
cp "$local1" "$old"; touch -d '2020-01-01' "$old"
oldnas="$tmp/nas/mygronext/portal-20200101-000000.dump.age"
cp "$local1" "$oldnas"; touch -d '2020-01-01' "$oldnas"
FAKE_NAS_MOUNTED=1 "$run" >"$tmp/out2" 2>&1 || fail "run with NAS failed: $(cat "$tmp/out2")"
n_local="$(find "$tmp/backups" -name 'portal-*.dump.age' | wc -l)"
n_nas="$(find "$tmp/nas/mygronext" -name 'portal-*.dump.age' | wc -l)"
[ "$n_nas" -ge 2 ] || fail "nothing copied to the NAS ($n_nas)"
# prune never empties a folder (keeps the newest 7), so the 2020 files stay with so few files
[ -f "$old" ] && [ -f "$oldnas" ] || fail "pruning removed files although fewer than 7 exist"
for f in "$tmp/backups"/portal-*.dump.age; do
  cmp -s "$f" "$tmp/nas/mygronext/$(basename "$f")" || fail "NAS copy of $f differs"
done
grep -q 'backup done' "$tmp/out2" || fail "no done line"
echo "local=$n_local nas=$n_nas"

# Units and scripts name the R440 paths, not the two-VM ones.
u=infra/r440/backup
grep -q '^User=shubham' $u/mygronext-backup.service || fail "backup unit User"
grep -q '^EnvironmentFile=/srv/mygronext/config/backup.env' $u/mygronext-backup.service || fail "backup unit EnvironmentFile"
grep -q '^ExecStart=/srv/mygronext/repo/infra/r440/backup/backup-run.sh' $u/mygronext-backup.service || fail "backup unit ExecStart"
grep -q 'ReadWritePaths=/srv/mygronext/backups' $u/mygronext-backup.service || fail "backup unit ReadWritePaths"
grep -q '^OnCalendar=\*-\*-\* 02:30:00 Asia/Kolkata' $u/mygronext-backup.timer || fail "backup timer time"
grep -q '^Persistent=true' $u/mygronext-backup.timer || fail "backup timer Persistent"
grep -q '^ExecStart=/srv/mygronext/repo/infra/r440/backup/restore-drill.sh' $u/mygronext-restore-drill.service || fail "drill unit ExecStart"
grep -q '^OnCalendar=\*-\*-01 04:00:00 Asia/Kolkata' $u/mygronext-restore-drill.timer || fail "drill timer time"
if grep -rn -E '/opt/mygronext|/etc/mygronext' $u; then fail "two-VM path in the R440 units"; fi
for f in infra/backup/systemd/*; do head -1 "$f" | grep -q 'TWO-VM LAYOUT ONLY' || fail "$f lacks the two-VM header"; done
echo "r440-backup ok"
