#!/usr/bin/env bash
# Nightly backup on the R440 (one host, no root at runtime). Run by mygronext-backup.timer as the
# deploy login (`shubham`, in the docker group).
#   1. pg_dump inside the Postgres container, encrypted with age -> $BACKUP_DIR/portal-*.dump.age
#      (infra/backup/pg-backup.sh: plain text never touches the disk)
#   2. copy it (and any earlier file the NAS missed) to the NAS folder
#   3. prune old copies in both places (older than KEEP_DAYS, always keeping the newest 7)
# Exit 1 with a clear message when the NAS is not mounted: the backup then exists on this host only.
# Settings: /srv/mygronext/config/backup.env (see backup.env.example); the environment wins.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
env_file="${BACKUP_ENV:-/srv/mygronext/config/backup.env}"
if [ -r "$env_file" ]; then set -a; . "$env_file"; set +a; fi

: "${BACKUP_AGE_PUBKEY:?set BACKUP_AGE_PUBKEY in $env_file}"
REPO_DIR="${REPO_DIR:-$(cd "$here/../../.." && pwd)}"
BACKUP_CONTAINER="${BACKUP_CONTAINER:-mygronext-postgres-1}"
BACKUP_DIR="${BACKUP_DIR:-/srv/mygronext/backups}"
NAS_MOUNT="${NAS_MOUNT:-/mnt/nas-backups}"
NAS_DIR="${NAS_DIR:-$NAS_MOUNT/mygronext}"
KEEP_DAYS="${KEEP_DAYS:-30}"
export BACKUP_AGE_PUBKEY BACKUP_CONTAINER

# No age on the host: use the docker shim beside this script.
command -v age >/dev/null 2>&1 || export PATH="$here:$PATH"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

log "backup start"
file="$("$REPO_DIR/infra/backup/pg-backup.sh" "$BACKUP_DIR")"
log "written $file ($(stat -c %s "$file") bytes)"
"$REPO_DIR/infra/backup/pg-backup-prune.sh" "$BACKUP_DIR" "$KEEP_DAYS"

if ! mountpoint -q "$NAS_MOUNT"; then
  log "ERROR: NAS not mounted at $NAS_MOUNT. The backup exists on this host only ($file). Mount the share (docs/operations/backup-restore.md) and run again." >&2
  exit 1
fi
mkdir -p "$NAS_DIR"
# Also catches up files an earlier run could not copy (NAS was down).
for f in "$BACKUP_DIR"/portal-*.dump.age; do
  [ -e "$f" ] || continue
  cp -n -- "$f" "$NAS_DIR/"
  cmp -s -- "$f" "$NAS_DIR/$(basename "$f")" || { log "ERROR: the NAS copy differs from $f" >&2; exit 1; }
done
log "copied to $NAS_DIR"
"$REPO_DIR/infra/backup/pg-backup-prune.sh" "$NAS_DIR" "$KEEP_DAYS"
log "backup done"
