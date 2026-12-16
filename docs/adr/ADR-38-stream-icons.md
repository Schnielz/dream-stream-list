# ADR-38 – Stream-Icons: Emoji und Farbe, gemeinsam für alle Mitglieder

**Status:** Accepted (2026-12-12) – Produktentscheidungen von Nils am 12.12.2026 ([#282, Kommentar](https://github.com/Schnielz/dream-stream-list/issues/282#issuecomment-7652203027)). Technische Ausgestaltung durch den Orchestrator; Review vor Merge. Produktivmigration (Schema 12) erst mit Nils' Release-Go.  
**Datum:** 2026-12-12  
**Entscheidungsgrundlage:** [#282](https://github.com/Schnielz/dream-stream-list/issues/282) (Wunsch Nils, 22.11.2026; Entscheidungen 12.12.2026); Basis `origin/develop` 3dcd061 (Schema 11).  
**Supersedes / Superseded by:** keine. **Nachtrag #327 (13.12.2026)** in §5, **Nachtrag #325 (15.12.2026)** in §6, **Nachtrag #282 PR 2 (15.12.2026, eigene Bilder, Schema 13)** in §7, **Nachtrag #339 (16.12.2026, Entfernen-Knopf/runder Avatar/Emoji-Auswahl hinter Knopf)** in §7. Ergänzt [ADR-30](ADR-30-stream-sharing.md) (Rechte je Rolle), [ADR-36](ADR-36-stream-folders.md) (Muster eigene Route statt `StreamSummary`), [ADR-17](ADR-17-online-first-v1.md) (online first).

## Kontext

Streamübersicht (`stream-list.html`) und Teilen-Auswahl (`share-view.html`) zeigen je Stream nur einen Kreis mit dem Anfangsbuchstaben. #282 wünscht Icons/Bilder für Streams und Profile. Nils hat am 12.12.2026 entschieden:

1. Drei PRs: **PR 1 Stream-Icons aus Emoji + Farbe (dieser ADR)**, PR 2 eigene Bilder für Streams, PR 3 Profilbild (nur eigenes Foto, sichtbar im Kontoknopf und in Mitgliederlisten geteilter Streams). PR 2 und PR 3 bekommen eigene Nachträge.
2. Icon = beliebiges Emoji (Handytastatur) + Hintergrundfarbe.
3. Geteilte Streams: der **Eigentümer** setzt das Icon, **alle Mitglieder sehen dasselbe**.

Nachgewiesene Grenzen:

- `StreamSummary` ist strikt (`additionalProperties: false`), auch im MCP-Client. Ein Zusatzfeld bricht ältere MCP-Builds (ADR-36, PR #300).
- Eigentümer = `stream_members.role = 'owner'` (ADR-30 §1); Umbenennen/Löschen prüfen das über `requireOwnedLiveStream` (`apps/api/src/storage/index.ts`). Streams werden nur weich gelöscht (`deleted_at`).
- Web: Streams und Ordner werden in `background-sync.ts` geladen und aktualisiert (`folderState.loadFromCache`/`refresh`), Offline-Lesecache `offline-cache.ts` (IndexedDB Version 6, Store `folders`).

## Entscheidung

### 1. Daten (Migration 12 `stream-icons`, nur additiv)

```sql
CREATE TABLE stream_icons (
  stream_id TEXT PRIMARY KEY REFERENCES streams(id) ON DELETE RESTRICT,
  emoji TEXT,                         -- NULL = nur Farbe, Anfangsbuchstabe bleibt
  color TEXT NOT NULL CHECK (color IN ('gray','red','orange','yellow','green','teal','blue','purple')),
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
);
```

- Ein Icon je Stream (Streamattribut, nicht pro Konto). Kein Zeilenlöschen bei Streamlöschung; Lesen filtert auf lebende Streams.
- PR 2 (eigene Bilder) erweitert diese Tabelle oder ergänzt eine eigene in einer späteren Migration.

### 2. Emoji-Regel (rein, in `packages/contracts`, von Server und Web genutzt)

`normalizeStreamIconEmoji(input): string | null` liefert das Emoji oder `null` (ungültig):

- Nach `trim()` genau **ein** Graphem (`Intl.Segmenter(undefined, { granularity: 'grapheme' })`), höchstens 32 UTF-16-Einheiten.
- Das Graphem enthält `\p{Extended_Pictographic}` oder `\p{Regional_Indicator}` oder `U+20E3` (Tastenkappe). Damit gehen zusammengesetzte Emojis (ZWJ-Familien, Hautfarben, Flaggen, Tag-Sequenzen, `1️⃣`); Buchstaben, Ziffern allein, Text, mehrere Emojis, Leerzeichen und Steuerzeichen (`\p{Cc}`) nicht.
- Das JSON-Schema prüft nur Typ und Länge (`minLength: 1, maxLength: 32`); die Graphemregel prüft der Server zusätzlich und antwortet `400 STREAM_ICON_INVALID`.

Palette `STREAM_ICON_COLORS = ['gray','red','orange','yellow','green','teal','blue','purple'] as const` in den Contracts; die Web-App bildet sie auf CSS-Farben für hell und dunkel ab (Kontrast des Anfangsbuchstabens ≥ 4,5:1).

### 3. API (Cookie-Session, eigene Routen, `StreamSummary` unverändert)

`StreamIcon = { streamId, emoji: string | null, color }`.

| Route                                                               | Zweck                                                                       | Rechte         |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------- |
| `GET /v1/stream-icons`                                              | `{ icons: StreamIcon[] }` aller lebenden Streams mit eigener Mitgliedschaft | jede Rolle     |
| `PUT /v1/stream-icons/:streamId` `{ emoji: string \| null, color }` | setzen/ändern → `200 StreamIcon`                                            | nur Eigentümer |
| `DELETE /v1/stream-icons/:streamId`                                 | entfernen → `204`                                                           | nur Eigentümer |

- Nicht-Mitglied, unbekannter oder gelöschter Stream → `404`; Mitglied ohne Eigentümerrolle → `403`; ungültiges Emoji/Farbe → `400`. Nicht-GET-Routen mit Origin- und CSRF-Prüfung wie die Ordnerrouten (die wie diese kein eigenes Rate-Limit haben).
- **Idempotent, ohne Revision:** `PUT` setzt den Zielzustand, `DELETE` auf nicht vorhandenes Icon → `204`. Nur ein Eigentümer schreibt, Konflikte zwischen Personen gibt es nicht; mehrere Geräte desselben Eigentümers: der letzte Schreiber gewinnt. Wiederholen nach unklarem Ausgang ist sicher.
- Keine Agenten-/MCP-Routen, keine Änderung an `streams.list`, `agent.streams`, `/v1/sharing` oder der Einladungsvorschau (kein Icon vor der Annahme). Kein MCP-Neubau.
- Verträge zuerst in `packages/contracts` (Schemas, Beispiele, Fehlerfall `STREAM_ICON_INVALID`).

### 4. Web

- **Service `StreamIconState`** (Muster `FolderState`): `loadFromCache(accountId)`, `refresh(accountId)`, `set(streamId, emoji, color)`, `remove(streamId)`, Signal `icons(): ReadonlyMap<streamId, StreamIcon>`. Geladen und aktualisiert in `background-sync.ts` an denselben Stellen wie die Ordner. Offline-Lesecache: IndexedDB Version 7, Store `streamIcons`, je Konto (`putOwned`). Alte Antworten nach Konto-/Sitzungswechsel verwerfen.
- **Komponente `app-stream-avatar`** (`[label]`, `[icon]`, Größe per CSS): ohne Icon Anfangsbuchstabe wie heute; nur Farbe → Buchstabe auf der Farbe; Emoji → Emoji auf der Farbe. `aria-hidden` wie heute (der Name steht daneben). Ersetzt den Kreis in `stream-list.html` (alle Streamzeilen inkl. Suchtreffer und im Ordner) und `share-view.html`. Ordner-Stapelicon bleibt (ADR-36).
- **Bearbeiten:** Im Dialog „Stream bearbeiten“ sieht nur der Eigentümer eine Zeile mit Avatar-Vorschau und Knopf „Icon ändern“. Er öffnet einen App-eigenen Unterdialog „Icon“: große Vorschau; Textfeld „Emoji“ (Eingabe übernimmt immer das zuletzt eingegebene gültige Emoji, sodass Tippen eines neuen Emojis das alte ersetzt; ungültige Eingabe → kurzer Hinweis „Bitte ein Emoji eingeben.“); Farbauswahl als Radiogruppe mit 8 runden Feldern (`aria-label` „Grau“, „Rot“ …); Knöpfe „Übernehmen“, „Abbrechen“ und – nur wenn ein Icon gespeichert ist – „Entfernen“ (ohne Rückfrage). Nach Erfolg schließt der Unterdialog ohne Erfolgsmeldung; bei Fehler bleibt er offen mit kurzer Meldung in Alltagssprache.
- Mitglieder ohne Eigentümerrolle sehen das Icon, aber keinen Knopf.
- **Online first:** Ohne Verbindung ist „Icon ändern“ deaktiviert; Anzeige aus dem Cache.
- Texte deutsch, keine Erfolgsmeldungen, keine nativen Browserdialoge.

### 5. Nachtrag #327 (Staging-Feedback Nils, 13.12.2026)

> Ändert §2 (Eingabe), §4 (Dialog, Fallback, Anzeigeorte). Daten, API und Migration bleiben unverändert.

- **Startfarbe aus der Stream-ID:** `defaultStreamIconColor(streamId): StreamIconColor` (reine Funktion in `packages/contracts`, FNV-1a-32 über die UTF-16-Einheiten der ID, Ergebnis `mod 8` als Index in `STREAM_ICON_COLORS`). Ohne gespeichertes Icon zeigt jeder Avatar den Anfangsbuchstaben auf dieser Farbe – auf allen Geräten und für alle Mitglieder gleich, ohne Migration. „Entfernen“ löscht weiterhin die Zeile und fällt damit auf diese Farbe zurück; der Dialog startet ohne Icon mit ihr. Die bisherige Akzentfarbe als Avatar-Hintergrund entfällt (Entscheidung Nils: jeder Stream hat von Anfang an eine zufällige Farbe).
- **Emoji-Picker statt Textfeld:** `emoji-picker-element` (Apache-2.0) mit `locale="de"`, deutscher Oberfläche (`emoji-picker-element/i18n/de`) und den deutschen CLDR-Daten aus `emoji-picker-element-data` (`de/cldr/data.json`), **selbst gehostet** unter `/emoji/de/data.json` (kein CDN) und im Service Worker als `lazy`-Assetgruppe hinterlegt. Die Komponente wird erst beim Öffnen des Icon-Dialogs per dynamischem `import()` geladen (eigener Chunk, Initial-Bundle unverändert). Der Picker steht direkt im Icon-Dialog; ein Klick (`emoji-click`) übernimmt `detail.unicode` nach `normalizeStreamIconEmoji` in die Vorschau. Daneben „Kein Emoji“ (nur Farbe). Hell/dunkel folgt dem App-Thema (Klasse `light`/`dark` am Element).
- **Weitere Anzeigeorte:** kleiner Avatar vor dem Streamnamen in der Kopfzeile eines geöffneten Streams; im Ordner-Stapel zeigt der vordere Kreis den Avatar des im Ordner obersten Streams (Aktivitätssortierung, ADR-36 §3). Leerer Ordner: Ordner-Anfangsbuchstabe wie bisher (ADR-36 §4, Nachtrag #307 insoweit abgelöst).

### 6. Nachtrag #325 (15.12.2026)

> Ändert §2 (Eingabe), nur `normalizeStreamIconEmoji`. Daten, API, Migration und Dialog bleiben unverändert.

- **Text-Presentation-Symbole werden abgelehnt:** `normalizeStreamIconEmoji` liefert zusätzlich `null`, wenn das Graphem genau ein Codepunkt ist, der `\p{Emoji}`, aber **nicht** `\p{Emoji_Presentation}` ist und kein VS16 (`\uFE0F`) trägt – z. B. `©`, `®`, `™`, `‼`, `☺` (ohne VS16), `↔`. Mit VS16 (`©️`, `™️`, `☺️`, …) bleiben sie gültige Icons.
- **Laufzeit-Besonderheit (gemessen):** bewusst **nicht** die Regel „Extended_Pictographic ohne Emoji_Presentation“ verwendet – auf der eingesetzten Node-Laufzeit fehlt `Emoji_Presentation` bei neun neueren Emoji aus den Picker-Daten (🫫 🫹 🫺 🫌 🫝 🛙 🪋 🪌 🪍), die damit fälschlich abgelehnt würden. Sie sind auf dieser Laufzeit aber auch nicht `\p{Emoji}` und bleiben mit der tatsächlich implementierten Regel korrekt zugelassen.
- **60-s-Takt bleibt:** Entscheidung Nils 15.12. – der periodische Hintergrundabgleich (`BackgroundSync.poll`, alle 60 s) wird durch #325 Teil 1 (verlorener erster Cache-Schreibvorgang nach Login) nicht verändert.
- Bestehend gespeicherte Icons werden dadurch nicht rückwirkend geprüft; die API validiert weiterhin nur bei `PUT`.

### 7. Nachtrag #282 PR 2 – eigene Bilder für Streams (15.12.2026)

> Entscheidungen Nils 15.12.2026 (clarify): **Bild ersetzt das Emoji**, die Farbe bleibt nur Hintergrund beim Laden/Fehler; **automatisch quadratisch aus der Bildmitte** mit Vorschau vor dem Übernehmen; Quelle **Foto aus Galerie oder Kamera**; **offline sichtbar** über ein kleines Vorschaubild im Gerätespeicher. Ändert §1 (Migration 13), §3 (API), §4 (Web). Festlegungen des Orchestrators (leicht änderbar) sind als solche markiert.

**Leitidee: die vorhandene Bildstrecke von ADR-31 wiederverwenden** – Upload, Prüfung, Neukodierung (sharp, ohne Standort-/Kameradaten), Kontingent (300 MB je hochladendem Konto), Auslieferung und Aufräumen. Keine neue nginx-Route, kein neuer Media-Endpunkt, keine Encoder-Änderung.

- **Upload (unverändert):** `PUT /v1/streams/:streamId/images/:imageId` (bis 10 MB, JPEG/PNG/WebP) legt wie bei Einträgen eine `staged`-Zeile in `entry_images` an (`full` ≤ 2048 px, `thumb` ≤ 480 px, beide `fit: inside`). Der quadratische Ausschnitt entsteht **bei der Anzeige** (`object-fit: cover`, Mitte) – Vorschau im Dialog und Avatar nutzen dieselbe Regel, der Nutzer sieht vorher genau, was erscheint. (Orchestrator: kein serverseitiger Zuschnitt, damit Encoder und Media-Dienst unverändert bleiben.)
- **Migration 13 `stream-icon-images` (additiv):** `ALTER TABLE stream_icons ADD COLUMN image_id TEXT REFERENCES entry_images(id) ON DELETE RESTRICT` + `CREATE UNIQUE INDEX stream_icons_image ON stream_icons(image_id) WHERE image_id IS NOT NULL`. Ein Icon ist entweder Emoji **oder** Bild (`emoji` und `image_id` nie beide gesetzt, im Code geprüft); `color` bleibt Pflicht. `scripts/backup_snapshot.py` + Test kennen Version 13; nach dem Prod-Release Backup-Checkout auf dem Pi aktualisieren.
- **Setzen:** `PUT /v1/stream-icons/:streamId` bekommt optional `imageId: string | null` (fehlend = `null`). Mit `imageId`: `emoji` muss `null` sein, sonst `400`; das Bild muss eine `staged`-Zeile **dieses Streams** sein, die **der Aufrufer** hochgeladen hat, oder bereits das aktuelle Icon-Bild dieses Streams – sonst `400 invalid` (keine fremden/anderen Bilder einbindbar). Rechte wie §3: nur Eigentümer, Mitglieder `403`, sonst `404`. Idempotent wie bisher.
- **Lesen:** `StreamIcon` bekommt `imageId: string | null` (Pflichtfeld in der Antwort). Nur die Web-App nutzt `/v1/stream-icons`; MCP/Agenten und `StreamSummary` bleiben unverändert (per Test). Eine ältere, noch geladene Web-App lehnt die erweiterte Antwort ab (strikte Schemas) und zeigt bis zum App-Update Buchstabe/Farbe; akzeptiert.
- **Auslieferung:** `GET /v1/streams/:streamId/images/:imageId?variant=thumb|full` (vorhanden) liefert ein Bild zusätzlich dann an **jedes lebende Mitglied**, wenn es das aktuelle Icon-Bild dieses Streams ist (`readImageForSession` um diese Bedingung erweitern). Agenten-Bildrouten (`images`-Recht) bleiben auf Eintragsbilder beschränkt.
- **Lebenszyklus:** Ein referenziertes Icon-Bild bleibt `staged`; der 24-h-Ablauf für `staged` (`listExpiredStagedImages`/Löschung) überspringt Zeilen, auf die `stream_icons.image_id` eines **nicht gelöschten** Streams zeigt. Ersetzen oder Entfernen (`DELETE` bzw. `PUT` mit Emoji) löst den Verweis; die alte Zeile läuft dann mit dem normalen 24-h-Ablauf (Zeit ab Upload) ab und wird samt Objekten gelöscht. Nach dem Löschen des Streams ebenso. Kontingent zählt wie bisher (`state <> 'purged'`).
- **Web:** Im Icon-Dialog neben der Emoji-Auswahl „Foto wählen“ (`<input type="file" accept="image/jpeg,image/png,image/webp">` ohne `capture`, damit Android Galerie **und** Kamera anbietet). Vorschau als Kreis mit `object-fit: cover` aus einer lokalen Objekt-URL; erst „Übernehmen“ lädt hoch (bestehender Upload-Client mit neuer UUID) und setzt dann das Icon. „Bild entfernen“ führt zurück zu Buchstabe/Emoji auf der Farbe. Fehlermeldungen nur im Fehlerfall, Alltagsdeutsch (wie Eintragsbilder). Avatar überall (Liste, Suche, Teilen-Auswahl, Kopfzeile, Ordner-Front): Farbe als Hintergrund, darüber `<img>` (`thumb`, `object-fit: cover`, `alt=""`); Ladefehler → Buchstabe auf Farbe.
- **Offline:** Nach jedem erfolgreichen Laden der Icons speichert die App das `thumb` jedes Icon-Bilds als Blob im Gerätespeicher (`OfflineCache`, kontogebunden über `owned()`, Schlüssel `streamId` + `imageId`; nicht mehr referenzierte Blobs werden beim nächsten Speichern entfernt). Offline zeigt der Avatar den Blob; ohne Blob Buchstabe auf Farbe. Ändern bleibt offline deaktiviert (online first).
- **Nicht-Ziele:** Zuschneide-Dialog, Bild aus vorhandenen Eintragsbildern, Profilbild (PR 3), Agentenzugriff auf Icon-Bilder.
- **Nachtrag #339 (16.12.2026, Staging-Feedback):** Entfernen-Knöpfe auf der Vorschau (Bild/Emoji) sind jetzt der app-weit einheitliche kleine runde rote „−“ (`image-remove.css`), nicht mehr Textknöpfe „Bild entfernen“/„Kein Emoji“. Der Avatar-Kreis clippt das `<img>` über `overflow: hidden` auf `.avatar` selbst (statt über ein zweites `border-radius` auf dem Bild); die Hintergrundfarbe wird erst nach einem erfolgreichen `(load)` transparent (Klasse `has-image`), damit auf hochauflösenden Geräten kein Farbsaum zwischen zwei geglätteten Kreisen durchscheint. Die Emoji-Auswahl ist anfangs geschlossen hinter zwei gleichwertigen Knöpfen „Emoji wählen“/„Foto wählen“ (wie bei der Bildauswahl); erst ein Tipp auf „Emoji wählen“ lädt das Picker-Modul und zeigt es, eine Wahl schließt es wieder und gibt den Fokus zurück.

**Verifikation PR 2 (erforderlich):** Contracts (Schema `imageId`, Beispiele); API (Migration 12 → 13 auf bestehender DB, Setzen mit eigenem staged Bild, fremdes/anderer Stream/attached/unbekannt → `400`, Emoji + Bild → `400`, Mitglied `403`, Nicht-Mitglied `404`, Mitglied darf Icon-Bild lesen, Nicht-Mitglied nicht, referenziertes staged Bild überlebt den Cleaner, nach Ersetzen/Entfernen/Stream-Löschen läuft es ab, Kontingent, Agenten-/`StreamSummary`-Antworten unverändert); Web (Avatar Bild/Fehler/Fallback, Dialog Vorschau → Übernehmen, Entfernen, offline Blob); E2E bei 320/390/1200 px, hell/dunkel; Telefonabnahme S25/Vivaldi.

## Alternativen

- **Icon-Felder in `StreamSummary`:** abgelehnt; bricht strikte Clients (MCP), wie in ADR-36.
- **Persönliche Icons je Mitglied:** abgelehnt (Entscheidung Nils: gemeinsam, Eigentümer setzt).
- **Kuratierter Symbolsatz statt Emoji:** abgelehnt (Entscheidung Nils); Emoji braucht keine Assets und nutzt die Handytastatur.
- **Revision/409 wie Ordner:** nicht nötig, nur ein Schreiber je Stream.

## Konsequenzen

- Migration 12 ist additiv. Code-Rollback lässt die Tabelle ungenutzt; kein Schema-Downgrade. Backup sichert die SQLite-Datei unverändert; `scripts/backup_snapshot.py` und `scripts/test_backup_snapshot.py` kennen Version 12.
- Ein zusätzlicher `GET /v1/stream-icons` beim Laden und bei Hintergrundaktualisierungen.
- Emoji-Darstellung hängt von der Systemschrift ab (Android: Noto Color Emoji). Ein neueres Emoji kann auf alten Geräten als Ersatzzeichen erscheinen; akzeptiert.
- Prod-Migration erst mit Nils' Release-Go.

## Verifikation

Erforderlich (noch nicht ausgeführt):

- **Contracts:** `normalizeStreamIconEmoji` mit gültigen (einfach, ZWJ-Familie, Hautfarbe, Flagge, Tag-Flagge, Tastenkappe, mit Leerzeichen drumherum) und ungültigen Fällen (leer, Buchstabe, Ziffer, Text, zwei Emojis, Emoji + Text, Steuerzeichen, zu lang); Schemas und Beispiele.
- **API:** Setzen/Ändern/Entfernen durch Eigentümer; Editor/Viewer `403`; Nicht-Mitglied/gelöschter Stream `404`; ungültig `400`; Idempotenz; GET liefert nur eigene lebende Streams (Kontentrennung); Agent-Token ohne Zugriff; Migration 11 → 12 auf bestehender Datenbank; `StreamSummary`/Agentenantworten unverändert.
- **Web:** Avatar-Fallbacks (ohne Icon, nur Farbe, Emoji), Eigentümer vs. Mitglied im Bearbeiten-Dialog, Emoji-Eingabe ersetzt, ungültige Eingabe, Entfernen, offline deaktiviert + Cache-Anzeige, Kontowechsel verwirft alte Antworten.
- **E2E:** Icon setzen → Streamliste und Teilen-Auswahl zeigen es; entfernen → Buchstabe. Breiten 320/390/1200 px, hell/dunkel. Telefonabnahme S25/Vivaldi durch Nils.

## Referenzen

- [#282](https://github.com/Schnielz/dream-stream-list/issues/282), [ADR-30](ADR-30-stream-sharing.md), [ADR-36](ADR-36-stream-folders.md), [ADR-17](ADR-17-online-first-v1.md)
- `apps/api/src/storage/index.ts` (Migrationen, `requireOwnedLiveStream`), `apps/api/src/folder-routes.ts`, `apps/web/src/app/folder-state.ts`, `background-sync.ts`, `offline-cache.ts`, `stream-list.html`, `share-view.html`, `stream-manager.html`
