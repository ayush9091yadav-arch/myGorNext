#!/usr/bin/env bash
# Monthly restore drill: decrypts the newest backup into a throw-away Postgres container (no network),
# restores it and runs the checks (infra/backup/restore-test.sh). Prints "restore ok" on success.
# Uses the NAS copy when the NAS is mounted, else the local folder. Needs the age identity
# ($AGE_IDENTITY); see docs/operations/backup-restore.md for where it lives. Record the run time.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
env_file="${BACKUP_ENV:-/srv/mygronext/config/backup.env}"
if [ -r "$env_file" ]; then set -a; . "$env_file"; set +a; fi
REPO_DIR="${REPO_DIR:-$(cd "$here/../../.." && pwd)}"
BACKUP_DIR="${BACKUP_DIR:-/srv/mygronext/backups}"
NAS_MOUNT="${NAS_MOUNT:-/mnt/nas-backups}"
NAS_DIR="${NAS_DIR:-$NAS_MOUNT/mygronext}"
AGE_IDENTITY="${AGE_IDENTITY:-/srv/mygronext/config/age-identity.txt}"
command -v age >/dev/null 2>&1 || export PATH="$here:$PATH"

dir="$BACKUP_DIR"
if mountpoint -q "$NAS_MOUNT" && [ -d "$NAS_DIR" ]; then dir="$NAS_DIR"; fi
[ -r "$AGE_IDENTITY" ] || { echo "ERROR: age identity not readable at $AGE_IDENTITY" >&2; exit 1; }
newest="$(find "$dir" -maxdepth 1 -type f -name 'portal-*.dump.age' -printf '%T@ %p\n' | sort -rn | head -1 | cut -d' ' -f2-)"
[ -n "$newest" ] || { echo "ERROR: no backup found in $dir" >&2; exit 1; }
echo "$(date '+%Y-%m-%d %H:%M:%S') drill on $newest"
started=$SECONDS
"$REPO_DIR/infra/backup/restore-test.sh" "$newest" "$AGE_IDENTITY"
echo "$(date '+%Y-%m-%d %H:%M:%S') drill took $((SECONDS - started)) seconds (record it as the RTO of the database step)"
