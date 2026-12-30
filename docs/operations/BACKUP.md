# Backup der SQLite-Datenbank

In der Produktion sichert ein geplanter Job auf dem Server die Datenbank täglich auf ein Netzlaufwerk. Er gehört zur Server-Konfiguration des Betreibers, nicht zu diesem Repository. Der Agent kann Backups weder starten noch sehen.

- Kopie mit der Online-Backup-Funktion von SQLite (bei laufender App konsistent), danach `PRAGMA integrity_check` und SHA-256-Prüfsumme; abgelegt als `.sqlite.gz` mit `.sha256`.
- Aufbewahrung: 14 Tage, auch für von Hand vor einer Migration erstellte Backups.
- **Keine Schemaprüfung und kein Repo-Checkout:** eine neue Migration braucht keine Änderung am Backup-Job.
- Nicht enthalten: Bilder (siehe unten) und Staging (kein geplantes Backup).

**Releases mit Migration:** Migrationen sind vorwärts-only, ein älteres Image startet nicht gegen ein neueres Schema. Vor der Freigabe des Produktiv-Deploys ein frisches Backup von Hand erstellen und auf die Erfolgsmeldung prüfen. Ohne Migration reicht das nächtliche Backup.

## Automatische Kopie vor jeder Migration

Steht beim Start eine Migration einer vorhandenen Datenbank an, legt die API vorher eine geprüfte Kopie an (`integrity_check`, `foreign_key_check`, Schemaversion). Schlägt das fehl, wird nicht migriert und der Start bricht ab (`PreMigrationCopyError` im Log).

- **Wo:** im Datenverzeichnis neben der Datenbank, nur für den Dienstnutzer lesbar (`0600`): `dream-stream.sqlite.pre-migration-v<alte Version>-<Zeit UTC>.sqlite`.
- **Aufbewahrung:** Nach erfolgreicher Migration bleiben die letzten 3 Kopien; ältere und unfertige werden entfernt. Wiederholte fehlgeschlagene Starts legen bei unveränderter Datenbank keine weitere Kopie an.
- **Kein Backup-Ersatz:** Die Kopie liegt auf derselben Platte. Vor Releases mit Migration bleibt das Backup von Hand nötig (oben).
- **Vertraulich wie ein Backup** (siehe unten).

**Rückweg** (mit Nils abzustimmen; alle Änderungen seit der Kopie gehen verloren):

1. Stack stoppen.
2. Die migrierte Datei `dream-stream.sqlite` beiseitelegen (umbenennen, nicht löschen), zusammen mit ihren `-wal`- und `-shm`-Dateien; an ihrem Platz dürfen keine bleiben.
3. Die Kopie als `dream-stream.sqlite` an deren Platz kopieren (Eigentümer Dienstnutzer, `0600`).
4. Das **alte** Image starten (das neue würde erneut migrieren).
5. Danach die Pflichtschritte nach jedem Produktiv-Restore ausführen (unten: Tokens widerrufen, Mitglieder und Links prüfen, Erinnerungen und Geräte).

## Vertraulichkeit und Umfang

- Die Backups enthalten Nutzerdaten, Passwort-Hashes und die SHA-256-Hashes der Agenten-Tokens und Einladungslinks (nie deren Klartext, [ADR-28](../adr/ADR-28-agent-tokens-mcp.md), [ADR-30](../adr/ADR-30-stream-sharing.md)): Das Ziel darf nur für vertrauenswürdige Konten lesbar sein.
- **Bilder werden nicht gesichert** ([ADR-31](../adr/ADR-31-entry-images.md), Entscheidung 4): Das Backup enthält nur die Tabelle `entry_images` (Metadaten, keine Bildbytes). Die Bilder liegen im MinIO-Bucket `dream-stream` auf dem Netzlaufwerk, geschützt nur durch Versionierung + Lifecycle gegen versehentliches Löschen (7 Tage). Laufwerks-, Volume- oder Bucketverlust = alle Bilder weg; Texte bleiben über dieses Backup. Betrieb: [MEDIA-MINIO.md](MEDIA-MINIO.md).
- **Seit Schema 9 ([ADR-33](../adr/ADR-33-entry-reminders-web-push.md) §6) enthält das Backup zusätzlich den privaten VAPID-Schlüssel (`push_vapid_keys`) und alle Push-Abos (`push_subscriptions`: Endpunkt-URL, `p256dh`, `auth`, Gerätezone)** sowie persönliche Erinnerungen und das Zustellprotokoll (`reminder_deliveries`, ohne Endpunkt-URL, nur deren SHA-256). Wer ein Backup erbeutet, kann den Geräten der Familie beliebige Benachrichtigungen schicken – auch mit einem Link auf eine fremde Seite (Phishing, z. B. nachgebaute Anmeldeseite). Die App selbst springt nur zu Stream-/Eintrags-IDs derselben Origin, das Tippen auf eine solche fremde Benachrichtigung öffnet die fremde Seite aber trotzdem. Deshalb gilt das Backup als vertraulich wie die Passwort-Hashes.
- **VAPID-Schlüssel rotieren** (nach Verdacht auf ein abgeflossenes Backup oder einen abgeflossenen Snapshot): Stack stoppen, dann in der Datenbank `DELETE FROM push_vapid_keys;` ausführen (Backup vorher; `sqlite3` gegen die gestoppte Datenbank, nie gegen den laufenden Writer) und den Stack wieder starten. Die API erzeugt beim Start einen neuen Schlüssel. Alle bestehenden Abos werden damit wertlos (die Push-Dienste lehnen sie ab, das Abo wird nach drei Fehlern bzw. sofort bei `404`/`410` gelöscht); jede App meldet ihr Gerät beim nächsten Öffnen automatisch ab und mit dem neuen Schlüssel neu an. Bis dahin kommen auf diesem Gerät keine Erinnerungen.

## Restore (isoliert, nie über die Live-Datei)

```bash
# braucht das Paket sqlite3
umask 077; mkdir -p /tmp/restore-test
sha256sum <backup>.sqlite.gz   # mit der zugehörigen .sha256 vergleichen
gunzip -c <backup>.sqlite.gz > /tmp/restore-test/dream-stream.sqlite
sqlite3 /tmp/restore-test/dream-stream.sqlite 'PRAGMA integrity_check; SELECT COUNT(*) FROM streams;'
rm -rf /tmp/restore-test   # enthält Passwort-Hashes
```

Ein echter Restore in die Produktion (Stack stoppen, Datei in das Datenverzeichnis, neue Sync-Epoche) ist ein eigener, mit Nils abzustimmender Schritt und hier bewusst nicht automatisiert. Alte Imageversionen werden nicht rückwärts migriert (das Schema ist vorwärts-only).

**Bilder nach einem Restore (Schema 8):** Die Datenbank wird allein eingespielt, MinIO bleibt, wie es ist. Objekte ohne Zeile (neuer als das Backup) sind unsichtbar und werden vom Aufräumer nach 48 Stunden gelöscht. Zeilen ohne Objekt (seither bereinigt oder Bucket verloren) liefern `404`, die App zeigt „Bild nicht verfügbar“; sonst bricht nichts. Ein vor höchstens 7 Tagen bereinigtes Objekt existiert noch als nicht aktuelle Version und kann nur von Nils in der MinIO-Konsole wiederhergestellt werden (kein Produktweg). Der Bild-Cache auf dem Server darf jederzeit geleert werden.

### Pflichtschritt direkt nach jedem Produktiv-Restore: Alle Tokens widerrufen

Ein Restore auf einen Stand vor einem Widerruf macht widerrufene Agenten-Tokens wieder gültig ([ADR-28](../adr/ADR-28-agent-tokens-mcp.md), Konsequenzen „Backup/Restore“). Deshalb **direkt nach jedem Produktiv-Restore**, bevor Agenten wieder zugreifen:

1. In der App anmelden, Konto-Menü › **Agenten-Tokens** › **Alle Tokens widerrufen …** › **Alle widerrufen**. Die Meldung nennt die Zahl der widerrufenen Tokens; die Liste ist danach leer.
2. Benötigte Tokens neu anlegen (ein Token je Agent, Passwort erforderlich) und beim jeweiligen Agenten (z. B. Hermes) ersetzen. Alte Tokens bleiben ungültig.

Dieser Schritt gilt für jeden Restore in die Produktion, auch wenn seit dem Backup kein Token widerrufen wurde. Ein isolierter Restore-Test (oben) braucht ihn nicht, weil dort keine API läuft.

### Pflichtschritt direkt nach jedem Produktiv-Restore: Mitglieder und offene Links prüfen (Schema 6)

Ein Restore stellt den **Freigabestand des Backups** her ([ADR-30](../adr/ADR-30-stream-sharing.md) §1): Seit dem Backup entfernte Mitglieder und zurückgezogene Einladungslinks sind wieder wirksam, seither angenommene Einladungen fehlen. Deshalb **direkt nach jedem Produktiv-Restore**, zusammen mit „Alle Tokens widerrufen“:

1. Jeder Eigentümer eines geteilten Streams öffnet im offenen Stream das Konto-Menü › **Stream bearbeiten** › **Teilen** und prüft die Mitgliederliste und die offenen Links.
2. Seit dem Backup vorgenommene Entfernungen wiederholen („Entfernen“, mit „Offene Links zurückziehen“) und unbekannte oder nicht mehr gewollte offene Links zurückziehen. Fehlende Mitglieder brauchen einen neuen Link.

Begrenzend wirken die beim Anlegen gespeicherte 14-Tage-Frist der Links und die beim Writerstart rotierten Preconditions.

### Nach jedem Produktiv-Restore: Erinnerungen und Geräte (Schema 9)

Ein Restore stellt auch den **Erinnerungsstand des Backups** her ([ADR-33](../adr/ADR-33-entry-reminders-web-push.md) §3, §8): Persönliche Erinnerungen von seither entfernten Mitgliedern kommen samt Mitgliedschaft zurück (mit dem Schritt „Mitglieder prüfen“ oben wieder entfernen), seither gesetzte Erinnerungen und angemeldete Geräte fehlen. Das Zustellprotokoll springt ebenfalls zurück: Erinnerungen der letzten Stunde vor dem Restore können ein zweites Mal kommen (hingenommen). Seither abgemeldete Geräte sind wieder angemeldet, gehören aber nur zu ihrer damaligen Sitzung; „Alle Tokens widerrufen“ ändert daran nichts. Wer ein Gerät nicht mehr nutzen will, schaltet im Kontomenü unter **Benachrichtigungen auf diesem Gerät** „Aus“ bzw. meldet sich dort ab. Bestand ein Verdacht auf Abfluss eines Backups, nach dem Restore den VAPID-Schlüssel rotieren (oben).

## Altes Skript im Repository

`scripts/backup-to-nas.sh` und `scripts/backup_snapshot.py` stammen aus dem früheren Betrieb und sichern die Produktion nicht mehr. `scripts/backup_snapshot.py` und seine Tests laufen weiter in der CI und prüfen das Schema: neue Migrationen dort (Versionsliste und Migrationsnamen) und in `scripts/test_backup_snapshot.py` eintragen. Siehe auch [manual-snapshot.md](manual-snapshot.md).
