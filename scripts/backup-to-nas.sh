#!/usr/bin/env bash
# Nightly SQLite backup of the Dream Stream volume to the NAS (run on the Pi host).
# Uses scripts/backup_snapshot.py (SQLite backup API, integrity + schema check,
# non-overwriting). Keeps KEEP_DAYS days of snapshots. Never touches the live DB.
#
# Usage: DREAM_STREAM_SQLITE_VOLUME=<volume> scripts/backup-to-nas.sh
# Optional: BACKUP_ROOT (default /mnt/immich_nas/backups/hermes), KEEP_DAYS (default 7),
# NAS_MOUNT (the NFS mount point that must be mounted, default /mnt/immich_nas)
set -euo pipefail

root="${BACKUP_ROOT:-/mnt/immich_nas/backups/hermes}"
keep_days="${KEEP_DAYS:-7}"
nas_mount="${NAS_MOUNT:-/mnt/immich_nas}"
volume="${DREAM_STREAM_SQLITE_VOLUME:?Set DREAM_STREAM_SQLITE_VOLUME to the SQLite volume name}"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if ! [[ "$keep_days" =~ ^[0-9]+$ ]] || [ "$keep_days" -lt 1 ]; then
  echo "KEEP_DAYS must be a positive integer" >&2
  exit 2
fi

# Refuse to write into an unmounted mount point (would fill the local disk instead).
if ! mountpoint -q "$nas_mount"; then
  echo "NAS is not mounted: $nas_mount" >&2
  exit 3
fi

target="$root/dream-stream"
mkdir -p "$target"
volume_dir="$(docker volume inspect "$volume" --format '{{ .Mountpoint }}')"
source_db="$volume_dir/dream-stream.sqlite"
[ -f "$source_db" ] || { echo "Database not found: $source_db" >&2; exit 4; }

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
destination="$target/dream-stream-$stamp.sqlite"
python3 "$repo/scripts/backup_snapshot.py" "$source_db" "$destination"
echo "Backup written: $destination ($(du -h "$destination" | cut -f1))"

# Retention: only our own, correctly named snapshots; the new one is never removed.
# -mtime +N-1 keeps files younger than N full days. Leftover temp files of an
# interrupted run (confidential data) are removed after an hour.
find "$target" -maxdepth 1 -type f -name 'dream-stream-????????T??????Z.sqlite' \
  -mtime +"$((keep_days - 1))" ! -path "$destination" -print -delete | sed 's/^/Removed old backup: /'
find "$target" -maxdepth 1 -type f -name '.snapshot-*' -mmin +60 -print -delete | sed 's/^/Removed stale temp file: /'
