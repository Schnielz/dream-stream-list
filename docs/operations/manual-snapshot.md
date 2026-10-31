# Manueller SQLite-Snapshot – Vorbereitungsstand

Dieses Werkzeug ist ein lokaler Prototyp, kein freigegebener Betriebs- oder Restore-Nachweis. Das API-Produktionsimage enthält `scripts/backup_snapshot.py` nicht. Es wird **außerhalb des Containers** aus einem Checkout ausgeführt, der exakt zur laufenden Anwendungsversion passt und das Skript sowie `apps/api/src/storage/index.ts` mit den zugehörigen Migrationen enthält. Ein Checkout ohne diese Dateien genügt nicht; das Skript liest die Migrationen aus dem Quelltext. Der aktuelle Prototyp unterstützt nur Schema-Version 1 und 2.

## Voraussetzungen und Ausführung

- Python 3 mit Standardbibliothek `sqlite3` und einer funktionsfähigen SQLite-Bibliothek, die die benötigten Migrationen und die Backup-API unterstützt. Keine zusätzlichen Python-Pakete sind erforderlich.
- Berechtigter Zugriff von der ausführenden Umgebung auf die echte SQLite-Datenbank **und deren Verzeichnis und WAL-/SHM-Dateien**, falls vorhanden. SQLite öffnet die Quelle read-only, kann aber WAL-Sidecars benötigen oder anlegen; entsprechende Lese-/Schreibrechte im Quellverzeichnis können erforderlich sein. Keine einzelne Datenbankdatei einer laufenden WAL-Datenbank separat kopieren.
- Ein bereits vorhandenes, freigegebenes und geschütztes Zielverzeichnis mit ausreichendem Speicherplatz, außerhalb des aktiven Datenbank-Volumes. Der Zielname darf noch nicht existieren. Dateierstellung, Hardlinks und `fsync` für Datei und Verzeichnis müssen auf dem Ziel-Dateisystem funktionieren; die Haltbarkeit hängt zusätzlich von dessen tatsächlichen Garantien ab.

Im passenden Checkout mit ausdrücklich geprüften Pfaden ausführen:

```sh
python3 scripts/backup_snapshot.py /pfad/zur/datenbank.sqlite /geschuetztes/ziel/snapshot.sqlite
```

Das Skript erstellt mit der SQLite-Backup-API eine temporäre Kopie, prüft deren Integrität und Schema und veröffentlicht sie per Hardlink ohne Überschreiben. Exit-Code 0 bedeutet, dass Datei- und Verzeichnis-`fsync` erfolgreich waren; es ist kein Nachweis eines funktionierenden Restores. Bei Fehler vor Veröffentlichung wird kein Ziel erwartet. Bei Fehler während oder nach Veröffentlichung kann die Zieldatei existieren und ihre Dauerhaftigkeit ungewiss sein: erst prüfen, nicht blind überschreiben oder löschen. Das Skript bereinigt keine älteren Backups.

## Sicherheitstests

Die Snapshot-Sicherheitstests laufen in der CI und lokal im Repository-Root mit:

```sh
python3 -m unittest discover -s scripts -p test_backup_snapshot.py
```

## Lokaler Integrationstest

`apps/api/test/backup-restore.test.ts` startet Fastify mit echter SQLite-Datei und synthetischen Konten. Bei offenem Writer und vorhandenem WAL führt der Test das obige Python-Skript aus, kopiert den fertigen Snapshot in eine separate temporäre Datenbank und öffnet diese mit einer eigenen App-Instanz. Er prüft Login, Kontentrennung, Inhalte einschließlich Anlegezeitpunkten und Reihenfolge, das Fehlen einer erst nach dem Backup erfolgten Änderung, unveränderte Quelle, Ablehnung alter Write-Tokens nach Restore und erneutem App-Neustart sowie einen frischen Write. Der Test ist mit `npm run build:contracts && npx vitest run apps/api/test/backup-restore.test.ts` reproduzierbar. App-Neustart bedeutet hier Schließen und erneutes Öffnen im selben Testprozess; es ist kein Container- oder Zielgeräte-Neustart.

## Grenzen

Keine Zielumgebung, Berechtigungen oder betriebliche Sicherung wurden hier validiert. Insbesondere wurde kein tatsächlicher Ziel-Restore geprüft. Vor einer Betriebsfreigabe sind ein isolierter Restore und die Prüfung von Konten, Streams, Reihenfolge, Zeitstempeln und Restore-/Synchronisationsverhalten gesondert nachzuweisen. Ein Image-Rollback ersetzt keinen Datenbank-Restore; Änderungen seit dem Snapshot können verloren gehen. Keine automatische Sicherung, Aufbewahrungsregel oder Zero-RPO-Zusage ist damit verbunden.
