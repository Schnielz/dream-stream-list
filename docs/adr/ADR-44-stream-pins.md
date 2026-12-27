# ADR-44 – Streams anpinnen statt Standardstream

**Status:** Accepted (2026-12-27) – Produktentscheidungen von Nils am 27.12.2026 ([#391](https://github.com/Schnielz/dream-stream-list/issues/391)). Weitere Festlegungen und technische Ausgestaltung durch den Orchestrator. Produktivmigration (Schema 16) erst mit Nils' Release-Go.  
**Datum:** 2026-12-27  
**Entscheidungsgrundlage:** #391; Basis `origin/develop` 2576b97 (Schema 15).  
**Supersedes / Superseded by:** Löst die Archivsperre für den Standardstream aus [ADR-40](ADR-40-stream-archive.md) und seinen Löschschutz ab. Ergänzt [ADR-36](ADR-36-stream-folders.md).

## Kontext

Jedes Konto hat einen Standardstream (`users.standard_stream_id`). Die App öffnet ihn beim Start, er ist weder löschbar noch archivierbar. #391 schafft diese Sonderrolle ab und führt das Anpinnen ein.

## Entscheidung

### 1. Daten (Migration 16 `stream-pins`, nur additiv)

Tabelle `pinned_streams(user_id, stream_id, pinned_at)` mit Primärschlüssel `(user_id, stream_id)`, Fremdschlüsseln `ON DELETE RESTRICT` auf `users` und `streams` und Index auf `stream_id`.

- Pins sind persönlich. Jede Rolle darf pinnen, auch `viewer`.
- **Ebene** eines Pins ist die aktuelle Ordnerzuordnung des Streams (oder die oberste Ebene). Sie wird nicht gespeichert.
- Höchstens 5 Pins je Ebene und Konto, serverseitig in derselben Schreibtransaktion geprüft.
- Ein Pin verschwindet in derselben Transaktion, wenn sich die Ebene des Streams ändert (in einen Ordner, heraus, zwischen Ordnern, Ordner gelöscht), wenn er archiviert oder gelöscht wird oder die Mitgliedschaft endet. Eine idempotente Wiederholung ohne Ebenenwechsel lässt den Pin stehen. Nichts stellt einen Pin wieder her.
- Keine Pins für bestehende Konten; die Migration legt nur die Tabelle an.

### 2. API (Cookie-Session, CSRF und Origin wie bei Ordnern)

| Route                                           | Zweck                          |
| ----------------------------------------------- | ------------------------------ |
| `GET /v1/pinned-streams`                        | `{ streamIds: string[] }`      |
| `PUT /v1/pinned-streams/:streamId` `{ pinned }` | Zielzustand setzen (`boolean`) |

- `PUT` antwortet mit der vollständigen Liste und ist wiederholbar. Keine Revision.
- Sechster Pin auf einer Ebene: `409` mit eigenem Fehlercode. Ein bereits angepinnter Stream liefert `200`.
- Archivierter Stream: `409`. Fremde, unbekannte, gelöschte Streams: `404`.
- `StreamSummary`, Agentenrouten und MCP bleiben unverändert.

### 3. Ende des Standardstreams

- Löschschutz und Archivsperre entfallen für alle Streams. Die bisherigen Fehlerklassen werden entfernt.
- Ein neues Konto bekommt weiterhin einen ersten Stream ohne Sonderrolle.
- `users.standard_stream_id` und das Feld `defaultStreamId` der Sitzungsantwort bleiben bestehen, als **veraltet**: Die neue Web-App wertet `defaultStreamId` nicht mehr aus. So brechen ältere, noch nicht aktualisierte Clients nicht am strikten Schema. Der Wert kann auf einen gelöschten Stream zeigen.

### 4. Web

- **Start:** Übersicht. Direktsprünge (Erinnerung, Einladung, Teilen, Browser-Verlauf) verhalten sich wie bisher.
- **Rückfall:** Nach Löschen oder Verlassen des offenen Streams erscheint die Übersicht bzw. der Ordner. Ein Konto ohne Stream sieht eine benutzbare leere Übersicht.
- **Menü „⋮“:** „Anpinnen“ bzw. „Lösen“. Nicht in der Archivansicht.
- **Sortierung:** je Ebene zuerst die angepinnten Streams, untereinander nach Aktivität, dann wie bisher der Rest (oben: Ordner und Streams gemischt). Angepinnte sind sichtbar und für Screenreader markiert. Suchergebnisse bleiben unverändert.
- **Limit:** verständlicher Hinweis, nur im Fehlerfall.
- **Online first:** Ändern nur online; der Zustand liegt im Lesecache des Kontos. Nach Ordner- und Archivänderungen lädt die App die Pins neu.

## Alternativen

- **5 Pins je Konto insgesamt, manuelle Reihenfolge, zuletzt geöffneter Stream beim Start:** von Nils abgelehnt.
- **Pin-Feld in `StreamSummary` oder `FolderState`:** abgelehnt, beide Schemas sind strikt.
- **`defaultStreamId` sofort entfernen:** zurückgestellt, bricht ältere Web-Clients.

## Konsequenzen

Migration 16 ist vorwärts-only. Vor dem Produktiv-Release muss das Backup-Prüfskript Schema 16 kennen und der Checkout auf dem Pi aktualisiert werden.

## Verifikation

Noch nicht ausgeführt: API-Tests (Limit je Ebene, alle Wege, die einen Pin lösen, Rechte, Löschen und Archivieren des früheren Standardstreams, Migration 15 → 16), Contracts-, Web-, Mock- und Real-E2E-Tests, Telefonabnahme durch Nils.

## Referenzen

[#391](https://github.com/Schnielz/dream-stream-list/issues/391), ADR-36, ADR-40.
