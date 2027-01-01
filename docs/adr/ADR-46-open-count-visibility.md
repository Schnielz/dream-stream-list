# ADR-46 – Zahl offener Einträge je Stream ausblenden

**Status:** Accepted – Wunsch von Nils ([#432](https://github.com/Schnielz/dream-stream-list/issues/432)); Geltungsbereich, Stream-Kopf und Dialogverhalten sind noch unbestätigte Annahmen des Orchestrators. Produktivrelease nur mit Nils' Go.  
**Datum:** 2026-12-31  
**Entscheidungsgrundlage:** #432; Basis `origin/develop` d6d5aa4 (Schema 16).  
**Supersedes / Superseded by:** Ergänzt [ADR-45](ADR-45-chat-layout-previews-backgrounds.md) und [ADR-40](ADR-40-stream-archive.md).

## Kontext

Die Übersicht zeigt je Stream die Zahl offener Einträge. Das soll je Stream abschaltbar sein, Standard ist „anzeigen“.

## Entscheidung

### 1. Daten (Migration 17 `hidden-open-counts`, nur additiv)

Tabelle `hidden_open_counts(user_id, stream_id, hidden_at)`, Primärschlüssel `(user_id, stream_id)`, Fremdschlüssel `ON DELETE RESTRICT` auf `users` und `streams`, Index auf `stream_id`. Eine Zeile bedeutet „ausgeblendet“; ohne Zeile wird angezeigt. Bestehende Konten bleiben damit unverändert.

- Persönlich je Konto, jede Rolle darf setzen, auch `viewer`.
- Zeilen werden in derselben Transaktion entfernt wie Pins und Archiv, wenn der Stream gelöscht wird oder die Mitgliedschaft endet. Archivieren, Wiederherstellen und Ordnerwechsel lassen die Zeile stehen.

### 2. API (Cookie-Session, CSRF und Origin wie bei den Pins)

| Route                                               | Zweck                                  |
| --------------------------------------------------- | -------------------------------------- |
| `GET /v1/hidden-open-counts`                        | `{ streamIds: string[] }`              |
| `PUT /v1/hidden-open-counts/:streamId` `{ hidden }` | Zielzustand setzen, volle Liste zurück |

Idempotent, ohne Revision (letzter Schreibvorgang gewinnt). `404` für Nicht-Mitglieder und gelöschte Streams; Einladungen ohne Annahme geben keinen Zugriff. Keine Agent-Routen. `StreamSummary` und `stream-previews` bleiben unverändert, weil der MCP-Client strikt prüft.

### 3. Oberfläche

- ⋮-Menü der Übersicht (auch im Archiv): „Offene Anzahl ausblenden“ bzw. „Offene Anzahl anzeigen“.
- „Stream bearbeiten“: Schalter „Offene Einträge in der Übersicht anzeigen“ und Knopf „Archivieren“ bzw. „Wiederherstellen“. Der Dialog bleibt offen; keine Rückfrage, keine Erfolgsmeldung.
- Ausgeblendet entfällt in der Übersicht Zahl samt Screenreader-Text. Der Stream-Kopf („3 offen“) bleibt.
- Die Liste wird wie die Pins geladen, im Offline-Cache gehalten und beim Kontowechsel verworfen. Offline ist das Umschalten deaktiviert.

## Alternativen

- Nur je Gerät (wie die Hintergründe): keine Migration, aber jedes Gerät müsste einzeln eingestellt werden.
- Für alle Mitglieder: eine persönliche Anzeigevorliebe würde anderen aufgezwungen.
- Feld in `StreamSummary`: bricht die strikte Antwortprüfung des MCP-Clients.

## Konsequenzen

Migration 17 ist nur additiv und vorwärtsgerichtet: Ein älteres Image startet danach nicht. Vor dem Produktivrelease ist ein frisches Backup nötig. `scripts/backup_snapshot.py` und seine Tests müssen Schema 17 kennen.

## Verifikation

Noch erforderlich: Vertrags-, API-, Migrations- und Web-Tests, Mock- und Real-E2E in der PR-CI, Geräteabnahme auf Staging.

## Referenzen

#432, ADR-40, ADR-44, ADR-45.
