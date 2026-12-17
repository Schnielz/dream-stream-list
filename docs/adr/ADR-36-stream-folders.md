# ADR-36 – Persönliche Ordner für Streams

**Status:** Accepted (2026-12-06) – Produktentscheidungen von Nils am 05.12.2026 ([#283, Kommentar](https://github.com/Schnielz/dream-stream-list/issues/283#issuecomment-7445923293)). Technische Ausgestaltung durch den Orchestrator; unabhängiges Review vor Merge. Produktivmigration (Schema 11) erst mit Nils' Release-Go.  
**Datum:** 2026-12-06  
**Entscheidungsgrundlage:** [#283](https://github.com/Schnielz/dream-stream-list/issues/283) inkl. Annahmen vom 24.11.2026 und Nachtrag vom 05.12.2026; Sortierung nach Aktivität aus PR #300 (`lastActivityAt`, `compareStreamsByActivity`); Basis `origin/develop` 8df2051 (Schema 10).  
**Supersedes / Superseded by:** keine. Ergänzt [ADR-30](ADR-30-stream-sharing.md) (Kontentrennung) und [ADR-17](ADR-17-online-first-v1.md) (online first).

## Kontext

Die Übersicht ist eine flache Liste. #283 verlangt einklappbare Ordner als persönliche Organisationsansicht. Bestätigt sind: eine Ebene, höchstens ein Ordner je Stream und Konto, keine Wirkung auf Freigaben, Löschen eines Ordners löscht keine Streams. Nachtrag 05.12.: Ordner stehen an der Position ihres neuesten Eintrags (über alle enthaltenen Streams), Klappzustand nur pro Gerät, Zuordnung per Drag & Drop **und** Menü, Suche klappt Ordner mit Treffern auf, Löschen ohne Rückfrage.

Nachgewiesene Grenzen:

- `StreamSummary` ist strikt (`additionalProperties: false`), auch im MCP-Client. Jedes neue Feld dort bricht ältere MCP-Builds (bei PR #300 auf Staging beobachtet: `invalid-response 200`).
- `streams` werden weich gelöscht (`deleted_at`); Mitgliedschaften enden in `sharing.ts` per `DELETE FROM stream_members`.
- Webzustand: `SessionState.streams()`, Offline-Lesecache `offline-cache.ts` je Konto, `safe-storage.ts` für lokale Einstellungen.

## Entscheidung

### 1. Daten (Migration 11, nur additiv)

```sql
CREATE TABLE folder_state (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE folders (
  id TEXT PRIMARY KEY,                -- vom Client erzeugt (Identifier-Schema)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,                 -- Regeln wie streamNameSchema
  created_at TEXT NOT NULL
);
CREATE INDEX folders_by_user ON folders (user_id);
CREATE TABLE folder_assignments (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
  folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE RESTRICT,
  PRIMARY KEY (user_id, stream_id)     -- höchstens ein Ordner je Stream und Konto
);
CREATE INDEX folder_assignments_by_folder ON folder_assignments (folder_id);
```

- Alles ist pro Konto (`user_id`). Andere Mitglieder geteilter Streams sehen und beeinflussen nichts davon.
- Lesen filtert Zuordnungen auf lebende eigene Mitgliedschaften (`JOIN stream_members`, `streams.deleted_at IS NULL`). Zusätzlich werden Zuordnungen in derselben Transaktion entfernt, in der eine Mitgliedschaft endet oder ein Stream gelöscht wird. Ein erneuter Beitritt stellt keine Zuordnung wieder her.
- Höchstens 50 Ordner je Konto.

### 2. API (Cookie-Session, eigene Routen, `StreamSummary` bleibt unverändert)

Alle Antworten liefern den vollständigen Ordnerzustand:
`FolderState = { revision: string, folders: [{ folderId, name, createdAt }], assignments: [{ streamId, folderId }] }`.

| Route                                                                   | Zweck                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------------------- |
| `GET /v1/folders`                                                       | Zustand lesen                                         |
| `PUT /v1/folders/:folderId` `{ name, revision }`                        | anlegen oder umbenennen                               |
| `DELETE /v1/folders/:folderId` `{ revision }`                           | Ordner und seine Zuordnungen löschen; Streams bleiben |
| `PUT /v1/folder-assignments/:streamId` `{ folderId \| null, revision }` | Stream zuordnen, verschieben oder herausnehmen        |

- **Konflikte:** Jede Änderung prüft `revision` und erhöht sie. Abweichung → `409` mit aktuellem `FolderState`. Der Client übernimmt den Stand und zeigt nur dann einen Hinweis, wenn sein Wunsch nicht erfüllt ist.
- **Idempotenz statt Receipts:** Ist der gewünschte Zielzustand bereits erreicht (Ordner existiert mit diesem Namen, ist schon gelöscht, Stream schon so zugeordnet), antwortet der Server `200` mit dem aktuellen Stand, ohne Revisionsprüfung und ohne Revisionserhöhung. Damit ist eine Wiederholung nach unklarem Ausgang sicher. Ordner-IDs erzeugt der Client.
- Zuordnen nur für Streams mit lebender eigener Mitgliedschaft (jede Rolle, auch `viewer`, weil keine Streamdaten verändert werden); fremde oder unbekannte IDs → `404`.
- Keine Agenten-/MCP-Routen. Agent-Tokens sehen keine Ordner.
- Verträge zuerst in `packages/contracts` (Schemas, Beispiele, Fehlerfälle).

### 3. Reihenfolge

- Oberste Ebene: Ordner und Streams ohne Ordner gemeinsam, absteigend nach Aktivität.
- Aktivität eines Ordners = Maximum aus `createdAt` des Ordners und `lastActivityAt` aller enthaltenen Streams. Ein leerer Ordner zählt mit seinem Erstelldatum.
- Innerhalb eines Ordners gilt `compareStreamsByActivity`. Gleichstand oben: Aktivität, dann Erstelldatum absteigend, dann ID.
- Berechnung rein im Client (reine, getestete Funktion). Der Server liefert dafür nichts Neues.

### 4. Web

> **Geändert durch #307 (Staging-Feedback Nils 06.12.2026):** Nils hat nach dem Merge von PR #303 auf Staging getestet und drei Dinge korrigiert — kein Klappzustand mehr (Ordner werden betreten), ein eigenes Icon und FABs statt Kopfzeilenbuttons. Die ursprünglichen Absätze zu Klappzustand und zur darauf aufbauenden Suche sind damit abgelöst; der Rest von §4 (Verwalten per Menü, Drag & Drop, Online first, Texte) gilt unverändert weiter. Dieser Abschnitt beschreibt den Stand nach #307.

- **Ordner betreten statt aufklappen:** Ein Tipp auf eine Ordnerzeile zeigt nur deren Streams (nach Aktivität sortiert), mit einer Kopfzeile „← Ordnername“ im Stil der Streamansicht. Zurück (Kopfzeile, Browser-/Android-Zurück) verlässt den Ordner wie das Verlassen eines Streams; beide haben je einen eigenen `history`-Eintrag (`StreamNav.currentFolderId`, `enterFolder`/`exitFolder`), sodass ein aus dem Ordner geöffneter Stream beim Zurückgehen wieder im selben Ordner landet. Es gibt keinen persistenten Klappzustand mehr; alte `dream-stream-folders-collapsed:*`-Werte in `localStorage` werden ignoriert (keine Migration, kein Lesecode mehr dafür).
- **Icon:** Jede Ordnerzeile zeigt einen Stapel aus drei versetzten Kreisen im Stil der Stream-Avatare; vorne steht der Anfangsbuchstabe des **Ordners** (auch bei leerem Ordner). Abweichung von der ursprünglichen Annahme in #307 (Initialen der enthaltenen Streams), Entscheidung Orchestrator 07.12.2026: Stream-Initialen auf dem Ordner wirkten im Screenshot wie ein falsch benannter Ordner; Bestätigung durch Nils bei der Telefonabnahme.
- **FABs statt Kopfzeilenbuttons:** Unten rechts ein großer FAB „Neuer Stream“ (+) und, nur auf der obersten Ebene, ein kleinerer FAB „Neuer Ordner“ darüber (Ordner-Icon). Die Liste bekommt unten Platz (`padding-bottom`), damit die FABs keine Zeile verdecken. Im Ordner legt „Neuer Stream“ den Stream direkt dort an (Anlegen über die bestehende Stream-API, danach Zuordnen über `FolderStateService.assign`; scheitert das Zuordnen, erscheint ein kurzer, ehrlicher Hinweis statt einer Erfolgsmeldung).
- **Suche:** Auf der obersten Ebene durchsucht die Suche alle Streams. Treffer aus Ordnern erscheinen flach mit dem Ordnernamen als Zusatz; passt ein Ordnername selbst, erscheint er als Ordnerzeile. Im Ordner sucht dasselbe Feld nur innerhalb des Ordners. Die Inhaltssuche „In Einträgen“ bleibt wie sie ist.
- **„Ohne Ordner“:** Im Dialog „In Ordner verschieben …“ optisch abgesetzt (eigener, gestrichelter Stil, Trennlinie zu den Ordnern) mit eindeutigem `aria-label`.
- **Verwalten:** Jeder Ordnerkopf hat weiterhin ein Menü mit „Umbenennen“ und „Löschen“. Löschen geht sofort ohne Rückfrage; Streams wandern auf die oberste Ebene. Wird der aktuell betretene Ordner gelöscht, kehrt die Ansicht auf die oberste Ebene zurück und der Fokus landet auf der (ehemaligen) Ordnerzeile, sobald sie nach dem Neuaufbau der Liste wieder vorhanden ist.
- **Drag & Drop:** Eine Streamzeile auf einen Ordnerkopf ziehen ordnet zu; im Ordner auf die Kopfzeile „← Ordnername“ ziehen nimmt heraus. Auf Touch startet das Ziehen erst nach langem Drücken, damit Tippen (öffnen) und Scrollen unverändert bleiben. Es gibt keine manuelle Reihenfolge; die Position ergibt sich immer aus der Aktivität. **Nachtrag (Drop-Bug, #307):** Ursache war, dass die obersten Streamzeilen `cdkDrag` ohne umgebende `cdkDropList` hatten; ohne Container nutzt Angular CDK den freien Drag-Modus und setzt die Position beim Ablegen nie zurück — die Zeile blieb für immer schwebend. Fix: die gesamte Liste (und innerhalb eines Ordners die „← Ordnername“-Kopfzeile sowie die Streamliste) ist selbst eine `cdkDropList`, sodass jede gezogene Zeile einen Quellcontainer hat und nach Drop, Abbruch oder Daneben-Ablegen sauber zurückgesetzt wird. **Nachtrag #321 (Feedback Nils 12.12.2026):** Streamzeilen nehmen keinen Drag an (`cdkDropListEnterPredicate`), die Ursprungszeile bleibt als blasser Anker stehen (`cdkDropListHasAnchor`), im Ziel wird kein Platzhalter gezeigt — es entsteht keine Umsortier-Optik. Der Ordner bzw. „← Ordnername“ unter dem Zeiger bekommt einen durchgehenden Akzentrahmen; nur dort wirkt ein Drop (`isPointerOverContainer`), Loslassen daneben oder auf der eigenen Zeile schreibt nichts. Stapel-Icon: vorderer Kreis oben rechts, die zwei hinteren versetzt nach unten links.
- **Online first:** Änderungen nur online, mit Bestätigung durch den Server, ohne Offline-Warteschlange. Ohne Verbindung sind die Verwaltungsknöpfe deaktiviert. Der Zustand wird im Offline-Lesecache des Kontos mitgespeichert, damit die Ordneransicht offline erhalten bleibt. Alte Antworten nach Konto- oder Sitzungswechsel werden verworfen.
- **Texte:** Deutsch, keine Erfolgsmeldungen, Meldungen nur bei Fehlern oder Unsicherheit, in Alltagssprache.

## Alternativen

- **Ordner-ID in `StreamSummary`:** abgelehnt. Das bricht strikte Clients (MCP) erneut und vermischt persönliche Ansicht mit Streamdaten.
- **Ordner als gemeinsames Streamattribut:** abgelehnt. #283 verlangt eine persönliche Ansicht ohne Wirkung auf andere.
- **Rein lokale Ordner (localStorage):** abgelehnt. Geräteübergreifende Persistenz ist gewünscht.
- **Klappzustand auf dem Server:** abgelehnt (Entscheidung Nils, pro Gerät).
- **Receipts/Operation-IDs wie ADR-18:** nicht nötig, weil Zielzustands-Idempotenz bei diesen vier Operationen eindeutig ist.

## Konsequenzen

- Migration 11 ist additiv. Ein Rollback des Codes lässt die Tabellen ungenutzt zurück und braucht kein Schema-Downgrade. Backup und Restore sichern die SQLite-Datei unverändert.
- Neue Routen; `StreamSummary` und Agenten-/MCP-Verträge bleiben unverändert. Ein MCP-Neubau ist nicht nötig.
- Leichte Mehrlast: ein zusätzlicher `GET /v1/folders` beim Laden und bei Hintergrundaktualisierungen.
- Prod-Migration erst mit Nils' Release-Go.

## Verifikation

Erforderlich (noch nicht ausgeführt):

- **API:** Lebenszyklus (anlegen, umbenennen, löschen mit Rückfall auf die oberste Ebene), Konflikt `409`, Zielzustands-Idempotenz, Limit 50, Namensregeln, Kontentrennung (fremder Ordner oder Stream → `404`), Ende einer Mitgliedschaft und Löschen eines Streams entfernen Zuordnungen, Viewer darf zuordnen, Agent-Token hat keinen Zugriff, Migration 10 → 11 auf bestehender Datenbank.
- **Contracts:** Schemas, Beispiele und Sortierfunktion für Ordneraktivität.
- **Web:** Sortierung gemischt und im Ordner, Menü-Zuordnung, Drag & Drop (Maus und Touch mit langem Drücken, inkl. Ablegen daneben/Abbruch ohne Schreibzugriff), offline deaktiviert und Anzeige aus dem Cache, Konfliktübernahme. **Nachtrag #307:** Ordner betreten/verlassen inkl. Browser-/Android-Zurück und Rückkehr aus einem Stream in denselben Ordner, Fokus auf der Ordnerzeile nach der Rückkehr, Stapel-Icon (Ordner-Initiale, auch leer), FABs (Icons, Position, kein Verdecken der letzten Zeile, „Neuer Stream“ im Ordner ordnet direkt zu), „Ohne Ordner“ optisch und per Screenreader eindeutig, Suche flach mit Ordner-Zusatz auf oberster Ebene und ordnerintern beim Betreten.
- **E2E:** Ordner anlegen, zuordnen, betreten/verlassen, suchen, löschen (inkl. Löschen des aktuell betretenen Ordners). Breiten 320, 390 und 1200 px. Telefonabnahme S25/Vivaldi durch Nils.

## Referenzen

- [#283](https://github.com/Schnielz/dream-stream-list/issues/283), PR #300 (Sortierung nach Aktivität)
- [ADR-17](ADR-17-online-first-v1.md), [ADR-18](ADR-18-online-mutation-results.md), [ADR-30](ADR-30-stream-sharing.md)
- `apps/api/src/storage/index.ts` (Migrationen, `listStreams`), `apps/api/src/storage/sharing.ts` (Ende einer Mitgliedschaft), `apps/web/src/app/stream-list.*`, `stream-order.ts`, `offline-cache.ts`, `safe-storage.ts`
