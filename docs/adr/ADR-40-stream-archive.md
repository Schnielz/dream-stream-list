# ADR-40 – Streams persönlich archivieren

**Status:** Accepted (2026-12-25) – Produktentscheidungen von Nils am 25.12.2026 ([#284](https://github.com/Schnielz/dream-stream-list/issues/284), Kommentar „Entscheidungen“). Technische Ausgestaltung durch den Orchestrator; Review vor Merge. Produktivmigration (Schema 15) erst mit Nils' Release-Go.  
**Datum:** 2026-12-25  
**Entscheidungsgrundlage:** #284; Basis `origin/develop` 52a7b78 (Schema 14).  
**Supersedes / Superseded by:** keine. Ergänzt [ADR-27](ADR-27-cross-stream-search.md) (Suche), [ADR-33](ADR-33-entry-reminders-web-push.md) (Erinnerungen) und [ADR-36](ADR-36-stream-folders.md) (Ordner).

## Kontext

Die Übersicht zeigt alle Streams. #284 wünscht, nicht mehr gebrauchte Streams auszublenden, ohne sie zu löschen. Nils hat entschieden:

1. Archivieren ist **persönlich**. Andere Mitglieder merken nichts davon.
2. Ein Filter **„Archiv“** am Suchfeld zeigt sofort alle archivierten Streams. Die Suche grenzt dann nur innerhalb des Archivs ein.
3. Neue Aktivität holt einen Stream **nicht** zurück; das macht nur der Nutzer selbst.
4. Archivierte Streams sind **stumm**: keine Erinnerungen als Push an dieses Konto.

Nachgewiesene Grenzen:

- `StreamSummary` ist strikt, auch im MCP-Client (ADR-36). Ein Zusatzfeld dort scheidet aus.
- `GET /v1/search` endet nach 50 Treffern (`collectSearchHits`). Ein Filter nur im Browser würde normale Treffer durch archivierte verdrängen.
- Der Planer bestimmt Empfänger in `readRecipients` und prüft vor jedem Versuch erneut in `stillDeliverable` (`apps/api/src/storage/reminders.ts`).

## Entscheidung

### 1. Daten (Migration 15 `stream-archive`, nur additiv)

```sql
CREATE TABLE archived_streams (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
  archived_at TEXT NOT NULL,
  PRIMARY KEY (user_id, stream_id)
);
CREATE INDEX archived_streams_by_stream ON archived_streams (stream_id);
```

- Eine Zeile bedeutet „archiviert“. Lesen filtert auf lebende eigene Mitgliedschaften.
- Endet eine Mitgliedschaft oder wird der Stream gelöscht, verschwindet die Zeile in derselben Transaktion. Ein erneuter Beitritt zeigt den Stream wieder normal.
- Die Ordnerzuordnung bleibt beim Archivieren unverändert.

### 2. API (Cookie-Session, CSRF und Origin wie bei Ordnern)

| Route                                                 | Zweck                          |
| ----------------------------------------------------- | ------------------------------ |
| `GET /v1/archived-streams`                            | `{ streamIds: string[] }`      |
| `PUT /v1/archived-streams/:streamId` `{ archived }`   | Zielzustand setzen (`boolean`) |
| `GET /v1/search?q=…&archive=exclude\|only` (optional) | Suche ohne bzw. nur im Archiv  |

- `PUT` antwortet mit der vollständigen Liste. Die Operation setzt einen Zielzustand und ist damit wiederholbar. Keine Revision: Bei einem einzelnen Schalter pro Konto gewinnt der letzte Schreibzugriff. Ein erneutes Archivieren ändert `archived_at` nicht.
- Jede Rolle darf archivieren, auch `viewer`. Fremde, unbekannte und gelöschte Streams → `404`.
- Der eigene Standardstream ist nicht archivierbar (`409`, wie beim Löschen), weil die App beim Start auf ihn zurückfällt.
- Ohne `archive` antwortet die Suche wie bisher über alle Streams. Der Filter wirkt vor der Grenze von 50 Treffern.
- Agentenrouten und MCP bleiben unverändert: Agenten sehen archivierte Streams weiterhin, kein MCP-Neubau nötig.

### 3. Erinnerungen

- Weder gemeinsame noch persönliche Erinnerungen gehen an ein Konto, das den Stream archiviert hat. Geprüft wird bei der Empfängerauswahl und vor jedem Versuch, also auch bei Wiederholungen.
- Andere Mitglieder erhalten gemeinsame Erinnerungen unverändert.
- Gespeicherte Erinnerungen bleiben erhalten und gelten nach dem Wiederherstellen wieder. Verpasste werden nicht nachgeholt, außer sie liegen noch im bestehenden Zeitfenster von 60 Minuten (ADR-33 §4).

### 4. Web

- **Archivieren:** „Archivieren“ im Menü „⋮“ der Streamzeile, sofort und ohne Rückfrage, weil umkehrbar. Im Archiv steht dort „Wiederherstellen“. Beim Standardstream fehlt die Aktion.
- **Filter:** Schalter „Archiv“ am Suchfeld (`aria-pressed`), nur auf der obersten Ebene und nur, wenn es archivierte Streams gibt oder der Filter aktiv ist. Ein Tipp oder Zurück schaltet ihn aus. Er hat wie ein Ordner einen eigenen `history`-Eintrag; Zurück aus einem Archivtreffer führt wieder ins Archiv.
- **Normale Ansicht:** Übersicht, Ordnerinhalt, Ordnerzähler, Ordnericon, Ordneraktivität und Suche ohne archivierte Streams.
- **Archivansicht:** flache Liste nach Aktivität, Ordnername als Zusatz. Keine Ordnerzeilen, kein Drag & Drop, keine FABs. Leer: „Keine archivierten Streams.“
- **Im Stream:** Ein archivierter Stream bleibt voll nutzbar, zeigt im Kopf „Archiviert“ und im Erinnerungsfeld, dass keine Erinnerungen ankommen.
- **Auswahlen:** Teilen-Ansicht und Verschieben-Dialog bieten archivierte Streams nicht als Ziel an. Die Tokenverwaltung zeigt sie weiter, weil es dort um Zugriffsrechte geht.
- **Ersatznamen** („Stream N“) werden weiter aus der vollständigen Liste gebildet, damit sie sich nicht verschieben.
- **Online first:** Änderungen nur online und nach Serverbestätigung. Der Zustand liegt im Lesecache des Kontos, offline filtert die Suche damit. Keine Erfolgsmeldungen.

## Alternativen

- **Feld in `StreamSummary`:** abgelehnt, bricht strikte Clients.
- **In `FolderState` aufnehmen:** abgelehnt. Das Schema ist strikt; ein älterer Webclient würde Ordner nicht mehr lesen können.
- **Archiv als Ordner:** abgelehnt, der Stream verlöre seine Ordnerzuordnung.
- **Archivieren für alle Mitglieder:** von Nils abgelehnt.
- **Suchfilter im Browser:** abgelehnt wegen der Grenze von 50 Treffern.

## Konsequenzen

- Migration 15 ist additiv. Das nächtliche Backup kennt Schema 15 erst nach dem Update des Pi-Checkouts (`docs/operations/BACKUP.md`).
- Ein zusätzlicher `GET` beim Laden und bei der Hintergrundaktualisierung.
- Ist der Archivzustand noch nicht geladen und nicht im Cache, erscheinen archivierte Streams kurz in der Übersicht. Das ist nur Anzeige, kein Datenverlust.

## Verifikation

Erforderlich (noch nicht ausgeführt):

- **API:** Archivieren und Wiederherstellen, Wiederholung, Kontentrennung, `viewer` erlaubt, Standardstream `409`, fremder Stream `404`, Ende der Mitgliedschaft und Löschen entfernen die Zeile, Agent-Token ohne Zugriff, Suche `exclude`/`only`/ohne Parameter mit mehr als 50 Treffern, Migration 14 → 15.
- **Erinnerungen:** stumm für das archivierende Konto, unverändert für andere, Archivieren zwischen Einplanung und Versand sowie vor einer Wiederholung.
- **Web/E2E:** Filter, Suche, Ordner, Zurück-Navigation, Offline, Kontowechsel, Auswahlen; 320, 390 und 1200 px. Telefonabnahme durch Nils.

## Referenzen

- [#284](https://github.com/Schnielz/dream-stream-list/issues/284), [ADR-17](ADR-17-online-first-v1.md), [ADR-30](ADR-30-stream-sharing.md)
