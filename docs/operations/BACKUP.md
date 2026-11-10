# Backup der SQLite-Datenbank auf das NAS

Läuft **auf dem Pi** (Host), nicht im Container. Einrichtung und Cronjob macht Nils; der Agent hat keinen Zugriff auf Pi und NAS.

- Ziel: `/mnt/immich_nas/backups/hermes/dream-stream/` (NFS-Mount des Synology-NAS, bereits für Immich vorhanden).
- Format: `dream-stream-<UTC-Zeitstempel>.sqlite`, erzeugt mit der SQLite-Backup-API (WAL-konsistent), danach Integritäts- und Schemaprüfung; überschreibt nie.
- Aufbewahrung: 7 Tage (`KEEP_DAYS`), gelöscht werden nur Dateien mit genau diesem Namensmuster; das neue Backup bleibt immer.
- Das Skript bricht ab, wenn der NFS-Mountpunkt (`NAS_MOUNT`, Standard `/mnt/immich_nas`) nicht gemountet ist, sonst würde die lokale Platte gefüllt. Mountpunkt prüfen: `findmnt /mnt/immich_nas`; liegt er tiefer, `NAS_MOUNT` setzen.
- Die Backups enthalten Nutzerdaten und Passwort-Hashes: Der Share darf nur für vertrauenswürdige Konten lesbar sein.

## Einrichten

Der Pi braucht ein Checkout des Repos (z. B. `/home/nils/dream-stream-list`, Branch `main`), `python3` und Docker.

```bash
# Volume-Namen finden: docker volume ls | grep -i dream
# Einmal von Hand testen (Volume-Namen wie im Portainer-Stack einsetzen)
sudo DREAM_STREAM_SQLITE_VOLUME=<volume> /home/nils/dream-stream-list/scripts/backup-to-nas.sh
ls -lh /mnt/immich_nas/backups/hermes/dream-stream/
# Scheitert das: Die Synology-NFS-Regel darf root nicht auf "nobody" abbilden (kein root_squash),
# und der Share muss Hardlinks unterstützen.

# Nachts um 03:15 (root-Crontab: sudo crontab -e)
15 3 * * * DREAM_STREAM_SQLITE_VOLUME=<volume> /home/nils/dream-stream-list/scripts/backup-to-nas.sh >> /var/log/dream-stream-backup.log 2>&1
```

Das Log `/var/log/dream-stream-backup.log` wächst nur um wenige Zeilen pro Nacht; bei Bedarf per `logrotate` begrenzen.

## Restore (isoliert, nie über die Live-Datei)

```bash
# braucht das Paket sqlite3
umask 077; mkdir -p /tmp/restore-test
cp /mnt/immich_nas/backups/hermes/dream-stream/dream-stream-<stamp>.sqlite /tmp/restore-test/dream-stream.sqlite
sqlite3 /tmp/restore-test/dream-stream.sqlite 'PRAGMA integrity_check; SELECT COUNT(*) FROM streams;'
rm -rf /tmp/restore-test   # enthält Passwort-Hashes
```

Ein echter Restore in die Produktion (Stack stoppen, Datei ins Volume, neue Sync-Epoche) ist ein eigener, mit Nils abzustimmender Schritt und hier bewusst nicht automatisiert. Alte Imageversionen werden nicht rückwärts migriert (das Schema ist vorwärts-only).
