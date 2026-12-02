#!/usr/bin/env bash
# Delete encrypted backups older than <days> in <dir>, but always keep the newest <keep> (default 7),
# so a stopped backup job never empties the folder (Ruling 165).
# Usage: pg-backup-prune.sh <dir> <days> [keep]
set -euo pipefail
dir="${1:?usage: pg-backup-prune.sh <dir> <days> [keep]}"
days="${2:?usage: pg-backup-prune.sh <dir> <days> [keep]}"
keep="${3:-7}"
[[ "$days" =~ ^[0-9]+$ && "$keep" =~ ^[0-9]+$ ]] || { echo "days and keep must be whole numbers" >&2; exit 2; }
[ "$days" -ge 1 ] || { echo "days must be at least 1" >&2; exit 2; }

mapfile -t all < <(find "$dir" -maxdepth 1 -type f -name 'portal-*.dump.age' -printf '%T@ %p\n' | sort -rn | cut -d' ' -f2-)
mapfile -t old < <(find "$dir" -maxdepth 1 -type f -name 'portal-*.dump.age' -mtime +"$((days - 1))" -printf '%p\n')
removed=0
for f in "${old[@]}"; do
  [ -n "$f" ] || continue
  # Keep the newest $keep whatever their age.
  for ((i = 0; i < keep && i < ${#all[@]}; i++)); do [ "${all[$i]}" = "$f" ] && continue 2; done
  rm -f -- "$f"
  removed=$((removed + 1))
done
echo "pruned $removed backup(s) older than $days days in $dir"
