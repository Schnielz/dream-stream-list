# Backup der SQLite-Datenbank auf das NAS

Läuft **auf dem Pi** (Host), nicht im Container. Einrichtung und Cronjob macht Nils; der Agent hat keinen Zugriff auf Pi und NAS.

- Ziel: `/mnt/immich_nas/backups/hermes/dream-stream/` (NFS-Mount des Synology-NAS, bereits für Immich vorhanden).
- Format: `dream-stream-<UTC-Zeitstempel>.sqlite`, erzeugt mit der SQLite-Backup-API (WAL-konsistent), danach Integritäts- und Schemaprüfung; überschreibt nie.
- Aufbewahrung: 7 Tage (`KEEP_DAYS`), gelöscht werden nur Dateien mit genau diesem Namensmuster; das neue Backup bleibt immer.
- Das Skript bricht ab, wenn der NFS-Mountpunkt (`NAS_MOUNT`, Standard `/mnt/immich_nas`) nicht gemountet ist, sonst würde die lokale Platte gefüllt. Mountpunkt prüfen: `findmnt /mnt/immich_nas`; liegt er tiefer, `NAS_MOUNT` setzen.
- Die Backups enthalten Nutzerdaten, Passwort-Hashes und die SHA-256-Hashes der Agenten-Tokens und Einladungslinks (nie deren Klartext, [ADR-28](../adr/ADR-28-agent-tokens-mcp.md), [ADR-30](../adr/ADR-30-stream-sharing.md)): Der Share darf nur für vertrauenswürdige Konten lesbar sein.
- Die Schemaprüfung kennt die Migrationen 1–8 (Schema 4 = Agenten-Tokens, Schema 5 = Eintragspreis, #202, Schema 6 = Streams teilen mit Einladungslinks, #212/ADR-30, Schema 7 = Fälligkeitsdatum, #125/ADR-32, Schema 8 = Bilder an Einträgen, nur Metadaten, #267/ADR-31). Ein Backup eines neueren, unbekannten Schemas wird abgelehnt; neue Migrationen müssen in `scripts/backup_snapshot.py` (Versionsliste und Migrationsnamen) und `scripts/test_backup_snapshot.py` eingetragen werden, sonst scheitert das nächtliche Backup. Jede Migration ist vorwärts-only: vor dem Ausrollen ein Backup machen; ein Schema-7-Binary startet nicht gegen Schema 8. **Schema 6, 7 und 8:** direkt nach dem Ausrollen das Repo-Checkout auf dem Pi aktualisieren, sonst lehnt das nächtliche Backup das neue Schema ab (fail-closed).
- **Bilder werden nicht gesichert** ([ADR-31](../adr/ADR-31-entry-images.md), Entscheidung 4): Das Backup enthält nur die Tabelle `entry_images` (Metadaten, keine Bildbytes). Die Bilder liegen im MinIO-Bucket `dream-stream` auf demselben NAS, geschützt nur durch Versionierung + Lifecycle gegen versehentliches Löschen (7 Tage). NAS-, Volume- oder Bucketverlust = alle Bilder weg; Texte bleiben über dieses Backup. Betrieb: [MEDIA-MINIO.md](MEDIA-MINIO.md).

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

**Bilder nach einem Restore (Schema 8):** Die Datenbank wird allein eingespielt, MinIO bleibt, wie es ist. Objekte ohne Zeile (neuer als das Backup) sind unsichtbar und werden vom Aufräumer nach 48 Stunden gelöscht. Zeilen ohne Objekt (seither bereinigt oder Bucket verloren) liefern `404`, die App zeigt „Bild nicht verfügbar“; sonst bricht nichts. Ein vor höchstens 7 Tagen bereinigtes Objekt existiert noch als nicht aktuelle Version und kann nur von Nils in der MinIO-Konsole wiederhergestellt werden (kein Produktweg). Der Bild-Cache auf dem Pi darf jederzeit geleert werden.

### Pflichtschritt direkt nach jedem Produktiv-Restore: Alle Tokens widerrufen

Ein Restore auf einen Stand vor einem Widerruf macht widerrufene Agenten-Tokens wieder gültig ([ADR-28](../adr/ADR-28-agent-tokens-mcp.md), Konsequenzen „Backup/Restore“). Deshalb **direkt nach jedem Produktiv-Restore**, bevor Agenten wieder zugreifen:

1. In der App anmelden, Konto-Menü › **Agenten-Tokens** › **Alle Tokens widerrufen …** › **Alle widerrufen**. Die Meldung nennt die Zahl der widerrufenen Tokens; die Liste ist danach leer.
2. Benötigte Tokens neu anlegen (ein Token je Agent, Passwort erforderlich) und beim jeweiligen Agenten (z. B. Hermes) ersetzen. Alte Tokens bleiben ungültig.

Dieser Schritt gilt für jeden Restore in die Produktion, auch wenn seit dem Backup kein Token widerrufen wurde. Ein isolierter Restore-Test (oben) braucht ihn nicht, weil dort keine API läuft.

### Pflichtschritt direkt nach jedem Produktiv-Restore: Mitglieder und offene Links prüfen (Schema 6)

Ein Restore stellt den **Freigabestand des Backups** her ([ADR-30](../adr/ADR-30-stream-sharing.md) §1): Seit dem Backup entfernte Mitglieder und zurückgezogene Einladungslinks sind wieder wirksam, seither angenommene Einladungen fehlen. Deshalb **direkt nach jedem Produktiv-Restore**, zusammen mit „Alle Tokens widerrufen“:

1. Jeder Eigentümer eines geteilten Streams öffnet Konto-Menü › **Streams verwalten** › **Teilen** und prüft die Mitgliederliste und die offenen Links.
2. Seit dem Backup vorgenommene Entfernungen wiederholen („Entfernen“, mit „Offene Links zurückziehen“) und unbekannte oder nicht mehr gewollte offene Links zurückziehen. Fehlende Mitglieder brauchen einen neuen Link.

Begrenzend wirken die beim Anlegen gespeicherte 14-Tage-Frist der Links und die beim Writerstart rotierten Preconditions.
