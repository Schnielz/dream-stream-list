# ADR-42 – Gelöschte Einträge sieben Tage lang wiederherstellen

**Status:** Accepted (2026-12-26) – Umsetzung von Nils beauftragt (drei weitere Aufgaben für das nächste Release). Frist (7 Tage) und Rechte (Wiederherstellen darf, wer löschen darf) hat Nils am 26.12.2026 entschieden ([#189](https://github.com/Schnielz/dream-stream-list/issues/189)). Technische Ausgestaltung durch den Orchestrator; Review vor Merge.  
**Datum:** 2026-12-26  
**Entscheidungsgrundlage:** #189; Basis `origin/develop` 3c0df2d (Schema 15).  
**Supersedes / Superseded by:** keine. Schließt die Lücke aus [ADR-28](ADR-28-agent-tokens-mcp.md) Abschnitt 5 und ergänzt [ADR-31](ADR-31-entry-images.md) (Aufbewahrung von Bildern) und [ADR-34](ADR-34-cross-stream-item-transfer.md) (Verschieben). Hebt für die Vollversion „kein zugänglicher Papierkorb“ (Spezifikation DEL-06, AC-16) auf.

## Kontext

Eine Löschung lässt sich heute nur 5 s lang und nur vom löschenden Akteur zurücknehmen. Was ein Agent löscht, bekommt der Nutzer nur über einen Backup-Restore zurück.

Nachgewiesene Grenzen:

- Löschen ist ein Soft-Delete (`entries.is_deleted`, `deleted_at`). Text, Haken, Preis, Fälligkeit, Erinnerungen und Bildzeilen bleiben erhalten.
- Bilder eines gelöschten Eintrags entfernt der Aufräumer nach 7 Tagen endgültig (`IMAGE_RETENTION.purgeMilliseconds`).
- Verschieben (ADR-34) markiert den Quelleintrag **genauso** als gelöscht wie eine echte Löschung. Unterscheidbar ist er nur über `item_transfers`: `state = 'applied'`, `finished_at` gleich `entries.deleted_at`, Eintrag in `plan_json.entryIds`, `includeSource = false`.
- `online_results.undo_json` enthält zu jeder Löschung die Reihenfolge davor (`order`); `created_at` gleicht `entries.deleted_at`.
- Welches Mitglied gelöscht hat, steht nicht am Eintrag. Eine Agenten-Löschung ist an `changed_by_token_id` erkennbar.

## Entscheidung

### 1. Umfang

- Je Stream gibt es eine Ansicht „Gelöschte Einträge“. Sie zeigt Einträge und Überschriften, die in den letzten 7 Tagen gelöscht wurden, neueste Löschung zuerst.
- Frist 7 Tage. Sie nutzt dieselbe Konstante wie die Bilder, damit ein Eintrag immer vollständig zurückkommt.
- Wiederherstellen darf jedes Mitglied, das auch löschen darf (`owner`, `editor`).
- Verschobene Einträge erscheinen nicht. Sonst entstünde beim Wiederherstellen ein Duplikat.
- Nicht-Ziele: gelöschte Streams, endgültiges Löschen von Hand, Agentenrouten/MCP, Offline-Nutzung.

### 2. Schnittstelle (neue Routen, bestehende Antworten unverändert)

- `GET /v1/streams/:streamId/deleted-entries` → `{ entries, truncated }`, höchstens 100 Einträge. Je Eintrag: `entryId`, `type`, `text`, `deletedAt`, `byAgent`, `imageCount`.
- `POST /v1/streams/:streamId/deleted-entries/restore` mit `{ entryId, deletedAt }` → `{ entryId, restored: true }`.
- Cookie-Sitzung, beim Schreiben CSRF und Origin wie bei den Archivrouten, `Cache-Control: no-store`. Agenten-Tokens erreichen die Routen nicht.
- `byAgent` nennt keinen Tokennamen: Tokens gehören einem Konto, andere Mitglieder sollen sie nicht sehen.

### 3. Schreibregeln

Eine kurze `BEGIN IMMEDIATE`-Transaktion prüft Sitzung und Rolle und danach den Eintrag:

- Gelöscht, `deleted_at` gleich dem gesendeten `deletedAt`, innerhalb der Frist und nicht verschoben → wiederherstellen.
- Eintrag lebt bereits → Erfolg ohne Schreibvorgang. Eine verlorene Antwort darf dadurch gefahrlos wiederholt werden, ohne Ergebnisdatensatz.
- Inzwischen erneut gelöscht (`deleted_at` weicht ab), abgelaufen oder verschoben → `409`.
- Unbekannt oder aus einem anderen Stream → `404`.

Der Schreibvorgang setzt `is_deleted = 0`, `deleted_at = NULL`, `changed_by_token_id = NULL` und `changed_revision` auf die neue Streamrevision. Der Stream bekommt eine neue `precondition`, `revision + 1` und `order_revision + 1`. Alte Revisionen und ein noch offenes 5-s-Undo werden damit nicht wieder gültig.

### 4. Position

Aus der gespeicherten Reihenfolge vor der Löschung: direkt hinter den nächsten noch lebenden Vorgänger, sonst direkt vor den nächsten lebenden Nachfolger, sonst ans Ende. Die übrige Reihenfolge ändert sich nicht.

### 5. Bilder und Erinnerungen

- Der Aufräumer löscht nur Bilder mit `deleted_at < jetzt − 7 Tage`, Wiederherstellen verlangt `deleted_at > jetzt − 7 Tage`. Beide Bereiche überschneiden sich nicht.
- Erinnerungen gelten nach dem Wiederherstellen unverändert weiter. Der Planer holt wie bisher höchstens eine Stunde nach und sendet je Anlass nur einmal.

### 6. Oberfläche

- „Stream bearbeiten“ bekommt „Gelöschte Einträge“ und öffnet einen Unterdialog, geladen erst beim Öffnen.
- Je Zeile: Text ohne Markdown-Zeichen, Löschzeitpunkt, gegebenenfalls „von einem Agenten“ und die Zahl der Bilder, dazu „Wiederherstellen“. Keine Erfolgsmeldung, die Zeile verschwindet.
- Die Warnung beim Löschrecht für Agenten-Tokens nennt künftig die 7 Tage.

## Alternativen

- **30 Tage oder unbegrenzt:** Entweder bleiben Bilder länger auf dem NAS und im Kontingent, oder Einträge kommen ohne Bilder zurück. Zurückgestellt.
- **Eigene Spalte `deleted_reason`:** sauberer Unterschied zum Verschieben, braucht aber eine Migration und wäre für Altzeilen leer. Die vorhandenen Transferdaten reichen.
- **Als weiterer Befehl in `mutations`:** Ändert den gemeinsamen Befehlsvertrag samt Agentenrouten. Eigene Routen lassen ihn unberührt.
- **Immer ans Ende:** einfacher, reißt aber Überschriften von ihren Einträgen los.

## Konsequenzen

- Keine Migration, keine Änderung an MCP oder Agentenantworten; Rollback ist ein normales Image-Rollback.
- Gelöschtes ist für alle Mitglieder mit Schreibrecht 7 Tage lang sichtbar. Der Inhalt lag ihnen vorher bereits vor; wer den Stream verlässt, sieht nichts mehr.
- Texte bleiben wie bisher dauerhaft als Soft-Delete in der Datenbank.

## Verifikation

Vor dem Merge am 26.12.2026 lokal ausgeführt; offen ist die Telefonabnahme:

- API mit echter SQLite-Datei: Rechte (Fremdkonto, `viewer`, Agent-Token, CSRF), Frist auf beiden Seiten der Grenze, verschobener Eintrag, erneute Löschung, Wiederholung nach verlorener Antwort, Position in allen drei Fällen, altes Undo, alte Revision, Bilder.
- Verträge: neue Routen, bestehende Hashes unverändert.
- Web: Unit-Tests und Mock-E2E einschließlich 320 px, Fehler und Kontowechsel.
- Offen: Telefonabnahme durch Nils.

## Referenzen

[ADR-04](ADR-04-separate-sync-commands.md), [ADR-18](ADR-18-online-mutation-results.md), [ADR-28](ADR-28-agent-tokens-mcp.md), [ADR-30](ADR-30-stream-sharing.md), [ADR-31](ADR-31-entry-images.md), [ADR-34](ADR-34-cross-stream-item-transfer.md), Issue [#189](https://github.com/Schnielz/dream-stream-list/issues/189).
