# Manueller SQLite-Snapshot – Vorbereitungsstand

Dieses Werkzeug ist ein lokaler Prototyp, kein freigegebener Betriebs- oder Restore-Nachweis. Das API-Produktionsimage enthält `scripts/backup_snapshot.py` nicht. Es wird **außerhalb des Containers** aus einem Checkout ausgeführt, der exakt zur laufenden Anwendungsversion passt und das Skript sowie `apps/api/src/storage/index.ts` mit den zugehörigen Migrationen enthält. Ein Checkout ohne diese Dateien genügt nicht; das Skript liest die Migrationen aus dem Quelltext. Der aktuelle Prototyp unterstützt nur Schema-Version 1 und 2.

## Voraussetzungen und Ausführung

- Python 3 mit Standardbibliothek `sqlite3` und einer funktionsfähigen SQLite-Bibliothek, die die benötigten Migrationen und die Backup-API unterstützt. Keine zusätzlichen Python-Pakete sind erforderlich.
- Berechtigter Zugriff von der ausführenden Umgebung auf die echte SQLite-Datenbank **und deren Verzeichnis und WAL-/SHM-Dateien**, falls vorhanden. SQLite öffnet die Quelle read-only, kann aber WAL-Sidecars benötigen oder anlegen; entsprechende Lese-/Schreibrechte im Quellverzeichnis können erforderlich sein. Keine einzelne Datenbankdatei einer laufenden WAL-Datenbank separat kopieren.
- Ein bereits vorhandenes, freigegebenes und geschütztes Zielverzeichnis mit ausreichendem Speicherplatz, außerhalb des aktiven Datenbank-Volumes. Der Zielname und seine SQLite-Sidecars (`-wal`, `-shm`, `-journal`) dürfen nicht existieren; auch symbolische Links werden abgelehnt. Die Sidecar-Namen der Quelldatenbank werden ebenfalls abgelehnt, auch wenn sie gerade fehlen. Sidecars anderer Datenbanken werden nicht erkannt. Dateierstellung, Hardlinks und `fsync` für Datei und Verzeichnis müssen auf dem Ziel-Dateisystem funktionieren; die Haltbarkeit hängt zusätzlich von dessen tatsächlichen Garantien ab.
- **Exklusivität ist Voraussetzung, nicht durch das Skript hergestellt:** Die ausführende Person muss vor dem Start bis zur Veröffentlichung und während jeder späteren Verwendung des Snapshots sicherstellen, dass kein anderer Prozess oder Nutzer den Zielnamen, dessen Sidecar-Namen oder die zugehörigen Verzeichnispfade verändert oder dort SQLite öffnet. Dazu gehört auch der Zugriff über Aliase. Ein privates, ausschließlich kontrolliertes Zielverzeichnis verwenden und den Schutz für die Aufbewahrung aufrechterhalten. Die Vorabprüfung ist keine Sperre und schützt nicht vor konkurrierend erzeugten Sidecars; bei nicht sichergestellter Exklusivität nicht ausführen oder öffnen. Vorhandene Sidecars nicht automatisch löschen, sondern Ursache und sichere Bereinigung gesondert klären.

Im passenden Checkout mit ausdrücklich geprüften Pfaden ausführen:

```sh
python3 scripts/backup_snapshot.py /pfad/zur/datenbank.sqlite /geschuetztes/ziel/snapshot.sqlite
```

Das Skript erstellt mit der SQLite-Backup-API eine temporäre Kopie, prüft deren Integrität und Schema und veröffentlicht sie per Hardlink ohne Überschreiben. Exit-Code 0 bedeutet, dass Datei- und Verzeichnis-`fsync` erfolgreich waren; es ist kein Nachweis eines funktionierenden Restores. Bei Fehler vor Veröffentlichung wird kein Ziel erwartet. Bei Fehler während oder nach Veröffentlichung kann die Zieldatei existieren und ihre Dauerhaftigkeit ungewiss sein: erst prüfen, nicht blind überschreiben oder löschen. Das Skript bereinigt keine älteren Backups.

## Abrupter Abbruch und verbliebene temporäre Dateien

Ein abrupter Prozessabbruch kann die `finally`-Bereinigung verhindern. Ein lokaler Subprozess-Test hält das Skript unmittelbar vor dem Hardlink an und beendet es mit `SIGKILL`: Das Ziel fehlt, aber eine `.snapshot-*`-Datei mit synthetischen Daten bleibt zurück (im Test Modus `0600`). Sie ist als **sensibler Datenbankinhalt** zu behandeln, nicht als freigegebenes Backup. Der Test belegt nur diesen Abbruchzeitpunkt; er belegt weder Verhalten bei Stromausfall noch alle anderen Abbruchzeitpunkte oder Dateisysteme. Ein Abbruch während oder nach Veröffentlichung kann ein Ziel und/oder temporäre Namen zurücklassen; Ziel und Dauerhaftigkeit sind dann ungewiss.

Nach einem Abbruch das geschützte Zielverzeichnis weiterhin exklusiv kontrollieren, Zugriffe beschränken und keine Dateiinhalte oder sensiblen Pfade veröffentlichen. Zuerst sicherstellen, dass der betroffene Snapshot-Prozess beendet ist und kein anderer Prozess dort arbeitet. Verbliebene `.snapshot-*`-Dateien und mögliche SQLite-Sidecars anhand des konkreten Vorgangs identifizieren; nicht allein anhand des Namens pauschal löschen. Ziel und etwaige Verknüpfungen gesondert prüfen; temporäre Namen können nach begonnener Veröffentlichung auf dieselben Daten wie das Ziel zeigen. Unklare Zuordnung, Berechtigungen oder Aufbewahrungspflichten mit der verantwortlichen Person klären. Erst danach ausdrücklich autorisierte Reste nach den geltenden Vorgaben für sensible Daten entfernen; normales Löschen garantiert keine sichere physische Löschung. Keine automatische Bereinigung und keine zusätzlichen Berechtigungen voraussetzen.

## Sicherheitstests

Die Snapshot-Sicherheitstests laufen in der CI und lokal im Repository-Root mit:

```sh
python3 -m unittest discover -s scripts -p test_backup_snapshot.py
```

## Lokaler Integrationstest

`apps/api/test/backup-restore.test.ts` startet Fastify mit echter SQLite-Datei und synthetischen Konten. Bei offenem Writer und vorhandenem WAL führt der Test das obige Python-Skript aus, kopiert den fertigen Snapshot in eine separate temporäre Datenbank und öffnet diese mit einer eigenen App-Instanz. Er prüft Login, Kontentrennung, Inhalte einschließlich Anlegezeitpunkten und Reihenfolge, das Fehlen einer erst nach dem Backup erfolgten Änderung, unveränderte Quelle, Ablehnung alter Write-Tokens nach Restore und erneutem App-Neustart sowie einen frischen Write. Der Test ist mit `npm run build:contracts && npx vitest run apps/api/test/backup-restore.test.ts` reproduzierbar. App-Neustart bedeutet hier Schließen und erneutes Öffnen im selben Testprozess; es ist kein Container- oder Zielgeräte-Neustart.

## Offener Zielnachweis: Vorbereitung und Dokumentation

Die folgenden Punkte sind ein Arbeitsauftrag, kein ausgeführter Test und keine Freigabe für Hostzugriff oder Änderungen. Vor der Durchführung mit Nils Ziel, Verantwortliche, Zeitfenster und konkrete Berechtigungen einschließlich eines **separaten** Restore-Ziels vereinbaren. Nicht auf die aktive Datenbank zurückschreiben. Falls der laufende Anwendungsstand keinen passenden Checkout mit diesem Skript enthält, zunächst die Kompatibilität klären; keinen anderen Stand ungeprüft verwenden.

- [ ] Für den vereinbarten Test Anwendungsstand und Schema, Quelle und geschütztes Backupziel sowie das vom aktiven Volume getrennte Restore-Ziel identifizieren. Pfade und Berechtigungen vorab prüfen; keine privaten Daten in die Dokumentation übernehmen.
- [ ] Auf dem freigegebenen Ziel einen WAL-konsistenten Snapshot mit obigem Werkzeug erstellen und Ergebnis einschließlich Exit-Code festhalten. Ein erfolgreicher Snapshot allein belegt noch keinen Restore.
- [ ] Den veröffentlichten Snapshot unverändert als Backup erhalten und vor dem Öffnen eine separate Arbeitskopie auf dem vereinbarten isolierten Restore-Ziel erstellen. Ausschließlich diese Kopie in der isolierten Umgebung mit passender Anwendung öffnen. Kontentrennung, Streams, Reihenfolge und Zeitstempel sowie die Ablehnung eines vor dem Restore ausgestellten Write-Tokens prüfen; anschließend einen frischen Write prüfen. Das aktive Volume darf dabei nicht als Restore-Ziel verwendet werden.
- [ ] Ergebnis mit Datum, ausführender Person, Anwendungs-/Schemastand, anonymisierter Ziel- und Restore-Umgebung, ausgeführten Prüfpunkten und Erfolg/Fehler dokumentieren. Keine Passwörter, Tokens, privaten Eintragstexte oder sensiblen Pfade festhalten. Ungeprüfte Punkte ausdrücklich offen lassen und den Nachweis im [Deploymentstand](../DEPLOYMENT-STATUS.md) verlinken.

Ein isolierter Restore belegt weder Ziel-Neustartpersistenz noch den Telefon-Smoke; diese Nachweise bleiben gesondert zu führen. Bei fehlenden Rechten, ungeklärter Kompatibilität oder fehlgeschlagener Prüfung stoppen und mit Nils abstimmen statt auf dem aktiven Ziel zu improvisieren.

## Grenzen

Keine Zielumgebung, Berechtigungen oder betriebliche Sicherung wurden hier validiert. Insbesondere wurde kein tatsächlicher Ziel-Restore geprüft. Vor einer Betriebsfreigabe sind ein isolierter Restore und die Prüfung von Konten, Streams, Reihenfolge, Zeitstempeln und Restore-/Synchronisationsverhalten gesondert nachzuweisen. Ein Image-Rollback ersetzt keinen Datenbank-Restore; Änderungen seit dem Snapshot können verloren gehen. Keine automatische Sicherung, Aufbewahrungsregel oder Zero-RPO-Zusage ist damit verbunden.
