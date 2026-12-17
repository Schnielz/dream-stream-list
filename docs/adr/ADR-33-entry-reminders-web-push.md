# ADR-33 – Erinnerungen vor der Fälligkeit per Web Push

**Status:** Accepted (20.11.2026, Entscheidungen von Nils) – die Richtungsentscheidungen vom 19.11.2026 und die Antworten vom 20.11.2026 sind wörtlich zitiert (siehe „Entscheidungen von Nils (19.11.2026)“ und „Entscheidungen von Nils (20.11.2026)“); alles darüber hinaus sind Festlegungen dieses ADR. Keine Implementierungs-, Migrations-, Compose-/Netz- oder Mergefreigabe: Schema 9 (nach ADR-31s Schema 8, siehe Nachtrag „ADR-31 kam zuerst“) und der neue Dienst `push-relay` gehen erst mit dem Merge-Go von Nils live.  
**Datum:** 2026-11-19, angenommen 2026-11-20  
**Entscheidungsgrundlage:** Issue [#262](https://github.com/Schnielz/dream-stream-list/issues/262) (Wunsch und Entscheidungen von Nils, 19. und 20.11.2026; LATER-05 in [POST-MVP-FEATURES](../POST-MVP-FEATURES.md)), [ADR-12](ADR-12-cookie-auth-security.md), [ADR-18](ADR-18-online-mutation-results.md), [ADR-24](ADR-24-minimal-offline-outbox.md), [ADR-25](ADR-25-link-preview.md), [ADR-28](ADR-28-agent-tokens-mcp.md), [ADR-30](ADR-30-stream-sharing.md), [ADR-31](ADR-31-entry-images.md), [ADR-32](ADR-32-entry-due-date.md); Code-Stand `origin/main` bei `af654e4` (Schema 7)  
**Supersedes / Superseded by:** keine. **Ergänzt** ADR-32 (Inhaltsstand eines Items um `remind` erweitert, gleiche Precondition; Nicht-Ziel „Erinnerungen“ dort wird hiermit aufgegriffen), ADR-25 (zweiter Dienst mit Internet-Egress neben `preview`), ADR-24 (Lesecache trägt `remind` und persönliche Erinnerungen; Service Worker bleibt `ngsw`, zusätzlich Push), ADR-28 (`check`-Token darf `remind` nicht ändern; neue Agentenrouten für persönliche Erinnerungen), ADR-30 (Aufräumen persönlicher Erinnerungen bei Mitgliedschaftsende und Stream-Löschung).

## Kontext

Nils möchte zu einem Eintrag mit Fälligkeit eine Benachrichtigung eine wählbare Zeitspanne **vor** der Fälligkeit (Minuten, Stunden oder Tage), auch wenn die App geschlossen ist. Wortlaut des Wunsches in #262:

> Benachrichtigungen für Einträge: Erinnerung eine wählbare Zeitspanne **vor der Fälligkeit** (in Minuten, Stunden oder Tagen). Setzen **nur im Bearbeiten-Dialog** eines Eintrags und über MCP/Agenten-API – nicht über die Eingabezeile, keine automatische Erkennung im Text. Frage: geht das mit der PWA?

Dieser ADR schreibt keinen Produktcode.

### Bestand (im Code geprüft)

- **Fälligkeit (Schema 7, ADR-32):** `content.due` ist `{ date }` (Kalendertag ohne Zone) oder `{ at, zone }` (UTC-Zeitpunkt + IANA-Zone); Spalten `due_date`/`due_at`/`due_tz` in `entries` (`migrationSeven`, `apps/api/src/storage/index.ts:417`). Reine Helfer in `packages/contracts/src/due.ts`: `zonedLocalToUtc` (Sommerzeitlücke vorwärts, Mehrdeutigkeit früherer Zeitpunkt), `utcToZonedLocal`, `addDays`, `isValidTimeZone`, `duesEqual`, `DUE_DEFAULT_TIME_ZONE = 'Europe/Berlin'`. Zusatzfelder eines Items übernimmt `itemExtrasOf` (`packages/contracts/src/index.ts:151`), genutzt in `packages/mcp-server/src/write-flow.ts` und `apps/web/src/app/session-state.ts`.
- **Strikte Schemas und Feld-für-Feld-Bauer:** wie in ADR-32 „Bestand“ beschrieben – `itemContentSchema` mit `additionalProperties: false` steckt in allen Eintragsantworten; alte PWA und alter MCP mit `read` scheitern bei unbekannten Feldern sicher, ein alter MCP mit `edit` ohne `read` würde ein unbekanntes Feld beim Bearbeiten **still entfernen**.
- **Konten:** `users` hat **keine** Zeitzone. Sitzungen (`sessions`) werden nie gelöscht, nur widerrufen (`revoked_at`) oder laufen ab (`expires_at`); `auth_generation` bindet sie ans Konto.
- **Löschen:** Einträge und Streams werden nur weich gelöscht (`is_deleted`/`deleted_at`, `streams.deleted_at`); Undo stellt Einträge her. Einzige harte Löschung: `stream_members` bei Verlassen, Entfernen und Stream-Löschung (`apps/api/src/storage/sharing.ts:140`).
- **Netz (`ops/compose.production.yaml`):** `api` hängt nur am internen Netz `application` (`internal: true`) mit dem SQLite-Volume; `web` hängt an `application` und `edge`; einzig `preview` (gleiches Image, eigener Befehl, ohne Volume) hängt zusätzlich an `egress`. Die API spricht ihn über `DREAM_STREAM_LINK_PREVIEW_ORIGIN` an (`apps/api/src/server-bootstrap.ts:58`). SSRF-Schutz mit Adressprüfung und Verbindung auf die geprüfte Adresse liegt in `apps/api/src/link-preview/address-policy.ts` und `safe-fetch.ts`. Der Releaseworkflow verweigert Vorlagenänderungen; ADR-25 brauchte dafür einen einmaligen manuellen Template-Deploy auf `deploy`.
- **Service Worker:** `provideServiceWorker('ngsw-worker.js', …)` in `apps/web/src/app/app.config.ts`, nur in Produktionsbuilds aktiv; `ngsw-config.json` cacht nur die App-Hülle. `@angular/service-worker` 22.2.3 (gepinnt in `apps/web/package.json`) bringt Push mit; im Worker-Quelltext 22.2.3 geprüft (`handleClick`, `getLastFocusedMatchingClient`):
  - `handlePush` zeigt eine Benachrichtigung nur, wenn die Nutzlast `notification.title` hat.
  - `handleClick` löst `data.onActionClick[action].url` per `new URL(url, registration.scope)` auf – eine **absolute fremde URL bleibt fremd** – und kennt `openWindow`, `focusLastFocusedOrOpen`, `navigateLastFocusedOrOpen` (ruft `client.navigate(url)` = **Neuladen** eines offenen Fensters) und `sendRequest`.
  - `getLastFocusedMatchingClient` ist schlicht `clients.matchAll({ type: 'window' })[0]` (das erste Fenster in Browser-Reihenfolge, keine eigene Fokusverfolgung).
  - Danach sendet `handleClick` `NOTIFICATION_CLICK` mit den Benachrichtigungsoptionen inkl. `data` per `broadcast` an **alle** Fenster (`SwPush.notificationClicks` feuert in jedem offenen Fenster).
  - `pushsubscriptionchange` wird nur an offene Fenster weitergereicht.
- **Navigation ohne Router:** Die App wertet Startparameter selbst aus (`share-target.ts` liest `location.search`) und übergibt Sprünge an `StreamNav` (`searchHandoff` mit `streamId`/`entryId`), das Entwürfe und offene Schreibvorgänge schützt.
- **Backup:** `scripts/backup_snapshot.py` erlaubt die Versionen `(1 … 7)` und die Migrationsnamen bis `'Seven'` (Zeilen 58/64).
- **Schemanummer:** ADR-31 (Bilder, auf Branch `docs/adr-31-minio` inzwischen angenommen) plant ebenfalls Schema 8. Es gilt die Regel aus ADR-32: Die zuerst gemergte Umsetzung nimmt 8, die andere nummeriert auf die dann nächste freie Version um. Was das für diesen ADR konkret bedeutet, steht in Abschnitt 8 („Kollision mit ADR-31“).

### Machbarkeit als PWA

- **Ja, nur über Web Push** (Push API + Notifications API + VAPID). Der Browser-Push-Dienst (bei Chrome FCM) weckt den Service Worker auch bei geschlossener App.
- **Rein clientseitig geht es nicht:** Timer laufen bei geschlossener App nicht; die Notification-Triggers-API wurde von Chrome eingestellt; Periodic Background Sync ist zu grob (siehe Alternativen). Es braucht also einen serverseitigen Planer und Versand.
- **Ausgehendes Internet ist nötig**, weil der Server die Push-Dienste (FCM, Mozilla, Microsoft, Apple) erreichen muss. Die API hat heute bewusst keins.

## Entscheidungen von Nils (19.11.2026)

Wörtlich aus #262, Abschnitt „Entscheidungen von Nils (19.11.2026)“:

> - **Zielgerät:** Android Chrome als installierte PWA ist das Abnahmegerät. Vivaldi, iPhone und Desktop sind kein Abnahmekriterium („sofern es geht“).
> - **Versandweg:** Web Push aus der App über einen neuen Versanddienst mit ausgehendem Internetzugang (analog `preview`, ohne Datenbank). Richtung von Nils gewählt; die konkrete Compose-/Netzänderung wird im ADR beschrieben und geht mit dem Merge-Go live.
> - **Nur Datum ohne Uhrzeit:** Bezugszeit 09:00 Uhr in der Zone des Eintrags (Standard Europe/Berlin).
> - **Anzahl:** eine Erinnerung je Eintrag.
> - **Empfänger in geteilten Streams (Variante a, von Nils gewählt):** pro Eintrag höchstens eine **gemeinsame** Erinnerung (für alle Mitglieder, Teil des Eintragsinhalts wie `due`) **plus** je Mitglied höchstens eine **persönliche** Erinnerung (nur für sich, für andere unsichtbar, nicht im geteilten Inhalt). In privaten Streams genügt dieselbe Logik (beide Arten möglich, UI darf dort vereinfachen).

Einordnung durch diesen ADR (Nils' Antworten vom 20.11.2026 stehen unter „Entscheidungen von Nils (20.11.2026)“):

- **Versandweg:** Nils hat Web Push über einen eigenen Versanddienst gewählt. Versand aus der API selbst ist durch „neuer Versanddienst … ohne Datenbank“ ausgeschlossen.
- **„Anzahl“ und „Variante a“** werden zusammen gelesen: je Eintrag höchstens eine gemeinsame Erinnerung und je Mitglied höchstens eine persönliche; keine Listen von Erinnerungen.
- **„Zone des Eintrags“:** Bei `{ at, zone }` hat der Eintrag eine Zone (`due.zone`). Ein Kalendertag `{ date }` hat keine; dafür gilt nach Nils' Entscheidung 5 vom 20.11.2026 die Zone des Geräts, auf dem die Erinnerung gesetzt wurde (Abschnitt 2). Nils' „Standard Europe/Berlin“ bleibt der Standard, wo keine Gerätezone vorliegt (MCP ohne `timeZone`).
- Setzen nur im Bearbeiten-Dialog und über MCP/Agenten-API, nie über Eingabezeile oder Texterkennung, ist Nils' Wunsch (Zitat oben) und stehende Regel.
- Übrige Punkte (Abhängigkeit von der Fälligkeit, Planer, Nachholen, Abo-Lebenszyklus usw.) stammen aus dem Vorschlag des Agenten im Issue bzw. aus diesem ADR und gelten mit der Annahme als Festlegungen.

## Entscheidung

Festlegungen über die zitierten Entscheidungen von Nils hinaus stammen aus diesem ADR; die wichtigsten stehen gesammelt unter „Eigene Festlegungen“, Nils' Antworten vom 20.11.2026 unter „Entscheidungen von Nils (20.11.2026)“.

### 1. Gemeinsame Erinnerung im Eintragsinhalt: `content.remind`

- **Wire-Form:** `content.remind = { before: { value, unit }, zone }`, alle Teile Pflicht, `additionalProperties: false` auf beiden Ebenen. `zone` ist die IANA-Zone des Geräts, auf dem die Erinnerung gesetzt wurde (Nils, Entscheidung 5); Schemaprüfung wie `due.zone` (`pattern: DUE_ZONE_PATTERN`, `maxLength: DUE_ZONE_MAX_LENGTH` = 64), im Schreibpfad zusätzlich `isValidTimeZone` (unbekannte Zone → `400`). Das verschachtelte `before` folgt dem Vorschlag im Issue und lässt Platz für eine spätere andere Erinnerungsart, ohne die jetzige Form zu ändern.
- **Grenzen, im Schema als Union dreier Formen, damit AJV sie selbst prüft:** `unit: 'minutes'` mit `value` 0–999 (0 = „zur Fälligkeit“), `unit: 'hours'` mit 1–999, `unit: 'days'` mit 1–365. Ganze Zahlen. Damit liegt jede Erinnerung höchstens 365 Tage vor der Fälligkeit (999 h ≈ 41,6 Tage). 0 gibt es nur in Minuten, damit „zur Fälligkeit“ genau eine Schreibweise hat.
- **Zone in `remind` (Entscheidung 5 b):** `remind.zone` ist die Bezugszone bei einer Fälligkeit `{ date }` (Abschnitt 2); bei `{ at, zone }` gilt `due.zone`, `remind.zone` wird dann nur mitgeführt. Sie ist trotzdem immer Pflicht, damit die Form nicht von der Fälligkeitsart abhängt und ein späterer Wechsel auf einen Kalendertag eine Zone vorfindet. Der Web-Dialog trägt die Gerätezone (`Intl.DateTimeFormat().resolvedOptions().timeZone`, wie bei `due`) ein, wenn die Erinnerung gesetzt oder ihre Spanne geändert wird; ein unverändertes Speichern sendet `remind` samt gespeicherter `zone` byte-gleich zurück (wie `due`, ADR-32 Abschnitt 6), auch von einem Gerät in einer anderen Zone. **Datenschutz:** Mitglieder eines geteilten Streams sehen in `content.remind.zone` die Gerätezone der Person, die die gemeinsame Erinnerung gesetzt hat – mit Nils' Wahl von b) hingenommen (Konsequenzen).
- **Semantik wie `price`/`due`:** Teil des vollständigen Inhaltsstands; `create`/`edit` schreiben Text, Haken, Preis, `due` und `remind` zusammen unter derselben Precondition; ein `edit` ohne `remind` entfernt sie. **`remind` ohne `due` → `400`** (Fachprüfung am Anfang von `applyGuardedMutation`, dieselbe Stelle wie die `due`-Prüfung aus ADR-32 Abschnitt 2, also über klassische, Phase-2- und Agentenroute; vor Receipt-Lookup und Schreibtransaktion). An Überschriften `400`. Der Request-Digest umfasst `remind` automatisch.
- **Abhängigkeit von der Fälligkeit (aus dem Issue-Vorschlag):** Die gemeinsame Erinnerung verlangt eine Fälligkeit; wer die Fälligkeit entfernt, entfernt die gemeinsame Erinnerung (Dialog und MCP leeren sie sichtbar mit). Eine Änderung von Fälligkeit oder Spanne plant neu (Abschnitt 4).
- **Speicher (Teil von Schema 9):** Spalten `remind_value`, `remind_unit`, `remind_tz` (= `remind.zone`) und eine interne Spalte `due_remind_changed_at` (Abschnitt 4, nicht auf dem Draht) in `entries`, `CHECK`-Regeln siehe Abschnitt 8. Der `CHECK` verlangt eine Fälligkeit, solange eine Erinnerung gesetzt ist: Ein `edit`, das `due` entfernt, **muss** im selben `UPDATE` auch `remind` entfernen, sonst greift der `CHECK` (nur letzte Sicherung, nie als `500` erreichbar, weil die Fachprüfung vorher `400` liefert).
- **Undo/Löschen:** Löschen und Undo ändern die Spalten nicht; die Erinnerung kehrt mit dem Eintrag zurück (wie Preis und Datum).
- **Agentenrechte (ADR-28):** `assertCheckOnlyEdit` vergleicht zusätzlich `remindsEqual` (neu in den Contracts: gleiche `value`, `unit` und `zone`; fehlend bei fehlend). Setzen, Ändern, Entfernen nur mit `edit`; `create` darf sie mitgeben. Kein neues Recht.
- **Zusatzfelder-Helfer:** `itemExtrasOf` übernimmt zusätzlich `remind`. Damit erhalten der Rebase eines wartenden Hakens (`outbox.ts`), der Composer-Typwechsel (`session-state.ts`) und der MCP (`write-flow.ts`, `tools.ts`) das Feld ohne eigene Stellen; je Pfad ein Erhalt-Test.
- **Unverändert:** `onlineResultSchema`, `searchHitSchema`, `agentStreamStateResponseSchema`, `API_VERSION` (`"1"`).

### 2. Auslösezeitpunkt (eine Funktion in den Contracts)

Neue reine Funktion `reminderFireAt(due, before, zone)` in `packages/contracts/src/reminder.ts` (`zone` = `remind.zone` bzw. `personal_reminders.zone`; kein stiller Standard in der Funktion), genutzt von API-Planer, Web-Dialog (Vorschau) und MCP (Ausgabe). Ergebnis: UTC-Zeitpunkt oder `null`.

- **Bezugszeitpunkt und Bezugszone:**
  - `{ at, zone }` → Bezugszeitpunkt ist **genau der UTC-Zeitpunkt `at`**, ohne Umweg über die Ortszeit; Bezugszone `due.zone`. (Ein Umweg `utcToZonedLocal` → `zonedLocalToUtc` würde in der doppelten Stunde beim Ende der Sommerzeit den zweiten Zeitpunkt auf den ersten verschieben: `2026-10-25T01:30Z` = 02:30 MEZ würde zu `00:30Z` = 02:30 MESZ.)
  - `{ date }` → `zonedLocalToUtc(date, '09:00', zone)` mit der beim Setzen erfassten **Gerätezone** der Erinnerung (Nils, Entscheidung 5 b: „09:00 in der Zone des Geräts, auf dem die Erinnerung gesetzt wurde“; ein Kalendertag hat keine eigene Zone). Ohne Gerät (MCP ohne `timeZone`) trägt der MCP beim Setzen `DUE_DEFAULT_TIME_ZONE` = Europe/Berlin als Zone ein. Beispiel: Ein Mitglied in Los Angeles setzt zur Fälligkeit „Fr 20.11.2026“ (ohne Uhrzeit) „0 Minuten“ → 09:00 Los Angeles = `2026-11-20T17:00:00Z` (= 18:00 in Berlin), für alle Mitglieder.
- **Abzug der Spanne:**
  - **Minuten und Stunden** sind **absolute Dauer** und werden **auf dem UTC-Zeitpunkt** gerechnet: `fire = base − value × 60 s` bzw. `× 3600 s`. Kein Rückweg über die Ortszeit; damit gibt es weder in der Lücke noch in der doppelten Stunde eine Verschiebung.
  - **Tage** sind **Kalendertage in der Bezugszone bei gleicher Wanduhrzeit** (Nils, Entscheidung 4): Ortszeit des Bezugs per `utcToZonedLocal(base, zone)` (bei `{ date }` direkt `date`/`09:00`), Datum per `addDays(date, -value)`, zurück per `zonedLocalToUtc` (Lücke vorwärts, Mehrdeutigkeit früher). „1 Tag vorher“ zu „So 29.03. 10:00“ ist also „Sa 28.03. 10:00“ (MEZ), nicht 24 Stunden früher (09:00 MEZ). Wer exakt 24 Stunden will, wählt „24 Stunden“.
- **Gültigkeitsbereich:** Liegt das Ergebnis außerhalb 2000–2099, ist es `null` (keine Erinnerung, Dialog zeigt Hinweis); praktisch nur bei Fälligkeiten im Januar 2000 erreichbar.
- **Keine Speicherung des Zeitpunkts:** Der Planer berechnet ihn bei jedem Takt neu aus den gespeicherten Werten (Abschnitt 4). Damit plant jede Änderung von Fälligkeit oder Spanne automatisch neu, und neue Zonendaten (ICU) des Servers wirken ohne Datenmigration.

### 3. Persönliche Erinnerung: eigene Tabelle, eigene Routen

- **Speicher (Teil von Schema 9):** Tabelle `personal_reminders`, Primärschlüssel `(user_id, entry_id)`, dazu `stream_id`, `before_value`, `before_unit` (gleiche Grenzen wie oben), `zone` (Gerätezone beim Setzen, Bezugszone bei `{ date }`, Prüfung wie `remind.zone`; nur für die Besitzerin sichtbar) und `armed_at` (Server-Zeitpunkt des letzten wirksamen Setzens). Die Zeile ist nur für ihren Benutzer sichtbar; `stream_id` dient Abfragen je Stream und dem Aufräumen und muss zum Eintrag passen (im Schreibpfad geprüft, Test).
- **Nicht im Inhalt:** keine Revision, keine Precondition, kein Undo-Snapshot, kein Teil von `itemContentSchema`, kein Einfluss auf die Stream-Revision; andere Mitglieder sehen weder Zeile noch Benutzer-ID. Gleichzeitiges Setzen durch dieselbe Person auf zwei Geräten: letzte Schreibung gewinnt (eigene Daten, idempotentes `PUT`).
- **Cookie-Routen (Sitzung, CSRF/Origin, ADR-12):**
  - `GET /v1/streams/:streamId/personal-reminders` → `{ reminders: [{ entryId, before, zone }] }` – nur die eigenen, nur für nicht gelöschte Einträge des Streams. **Opt-in** als eigene Route: Die bestehenden Eintragsantworten bleiben byte-gleich, alte PWA- und MCP-Builds mit strikten Schemas bleiben gültig (Muster `?include=creators` aus #232). Nie fremde Benutzer-IDs.
  - `PUT /v1/streams/:streamId/entries/:entryId/personal-reminder` mit `{ before, zone }` (Zone des aufrufenden Geräts bzw. beim MCP `timeZone` oder Europe/Berlin) → `200` mit dem gespeicherten Wert. Verlangt Mitgliedschaft, ein nicht gelöschtes Item dieses Streams **mit Fälligkeit** (sonst `400`). Gleicher Wert wie gespeichert (Spanne und Zone) → keine Änderung, `armed_at` bleibt.
  - `DELETE /v1/streams/:streamId/entries/:entryId/personal-reminder` → `204`, idempotent.
  - Ohne Mitgliedschaft `403` wie jede Stream-Route; unbekannter Eintrag `404`.
- **Agentenrouten (ADR-28 §2, Bearer):** `GET /v1/agent/streams/:streamId/personal-reminders` (Recht `read`), `PUT`/`DELETE /v1/agent/streams/:streamId/entries/:entryId/personal-reminder` (Recht `edit`, kein neues Recht, weil die Token-Rechte unveränderlich sind und ein neues Recht neue Tokens erzwänge). Die Erinnerung gehört dem **Token-Besitzer**; Stream-Auswahl des Tokens und `STREAM_SCOPE_SQL` gelten wie bei allen Agentenrouten. Höchstens 30 Schreibungen pro Minute zählen gegen das bestehende Mutationslimit des Tokens.
- **Lebenszyklus:**
  - **Fälligkeit entfernt:** Die persönliche Erinnerung **ruht** (Zeile bleibt, der Planer überspringt sie). Wird später wieder eine Fälligkeit gesetzt, gilt sie relativ zur neuen Fälligkeit, aber erst für Zeitpunkte nach dieser Änderung (Abschnitt 4, „scharf ab“). Begründung: Die Person, die die Fälligkeit entfernt, kann fremde persönliche Erinnerungen nicht sehen; ein stilles Löschen fremder Einstellungen aus einer Inhaltsmutation wäre eine unsichtbare Nebenwirkung und würde den gemeinsamen Schreibpfad mit fremden Zeilen koppeln. Im Dialog der Besitzerin steht „Erinnerung ruht, bis wieder eine Fälligkeit gesetzt ist“ mit „Entfernen“.
  - **Eintrag gelöscht / Undo:** Zeile bleibt (Einträge werden nur weich gelöscht), der Planer überspringt gelöschte Einträge; Undo stellt die Wirkung wieder her.
  - **Mitgliedschaft endet** (Verlassen, Entfernen): In **derselben** Transaktion, die `stream_members` löscht, werden die persönlichen Erinnerungen dieses Benutzers für diesen Stream gelöscht. Ein späterer Wiederbeitritt stellt sie nicht wieder her.
  - **Stream gelöscht:** In derselben Transaktion werden alle persönlichen Erinnerungen des Streams gelöscht (die Mitgliedschaften enden dort ohnehin, ADR-30 §3).
  - **Konten** werden nicht gelöscht (keine Kontolöschung vorhanden); Fremdschlüssel auf `users`, `entries`, `streams` mit `RESTRICT` wie im übrigen Schema.
  - **Grenze:** höchstens 1000 persönliche Erinnerungen je Konto (`409` darüber), gegen versehentliche Massenanlage durch Agenten.
- **Backup/Restore:** Die Tabelle gehört zum Snapshot. Ein Restore stellt den Stand des Backups her (wie Mitglieder in ADR-30); seither entfernte Mitgliedschaften kommen samt Erinnerungen zurück. BACKUP.md ergänzt das im Restore-Pflichtschritt.

### 4. Planer im API-Writer-Prozess

- **Ort:** im bestehenden einen API-Writer-Prozess (ADR-01/02), gestartet in `server.ts` nach erfolgreichem Öffnen der Datenbank, gestoppt beim Herunterfahren. Kein eigener Container, keine zweite Schreibinstanz.
- **Takt:** alle **30 s** per `setTimeout`-Kette (nie überlappend; ein langer Takt verschiebt den nächsten). Ziel ±1 min einschließlich Push-Latenz. **Uhr und Zeitgeber werden injiziert** (`clock.now()`, `scheduler.setTimeout`/`clearTimeout`); dasselbe gilt für den Wiederholungsabstand. Tests treiben Takte und Wartezeiten über eine Fake-Uhr, **nie über echtes Warten** (`sleep`).
- **„Scharf ab“ statt rückwirkend:** `entries.due_remind_changed_at` wird im Schreibpfad auf die Serverzeit gesetzt, wenn sich `due` **oder** `remind` dem Wert nach ändert (`duesEqual`/`remindsEqual`), und auf `NULL`, wenn keine Fälligkeit mehr da ist; Abhaken, Text, Preis, Löschen und Undo ändern ihn nicht. Eine Gelegenheit (Erinnerung + berechneter Zeitpunkt `fire_at`) ist nur gültig, wenn `fire_at ≥ armed`, mit `armed = due_remind_changed_at` (gemeinsam) bzw. `max(personal_reminders.armed_at, due_remind_changed_at)` (persönlich; `NULL` zählt als „nie“). Dass eine Änderung der gemeinsamen Erinnerung auch persönliche Erinnerungen desselben Eintrags „scharf ab jetzt“ setzt, ist unschädlich: Betroffen sind nur Zeitpunkte, die schon vorbei sind. **Liegt der Zeitpunkt beim Speichern schon in der Vergangenheit, wird also nie nachträglich gesendet**; der Dialog zeigt dann „Dieser Zeitpunkt ist schon vorbei – es kommt keine Benachrichtigung“ (Speichern bleibt erlaubt).
- **Fenster und verpasste Erinnerungen:** Je Takt werden Gelegenheiten mit `now − 60 min < fire_at ≤ now` betrachtet. Nach einem Ausfall oder Neustart werden also Erinnerungen, die **weniger als eine Stunde** zu spät sind, nachgeholt; ältere verfallen ohne Zustellung. Begründung: Kurz nach dem Zeitpunkt nützt eine Erinnerung noch; nach längerer Zeit ist die Fälligkeit bei kurzen Spannen oft schon vorbei, und ein Schwall alter Benachrichtigungen nach einem Ausfall ist Rauschen. Die App zeigt „überfällig“ ohnehin (ADR-32). Dasselbe Fenster begrenzt die Push-`TTL`: **`TTL = max(60, 3600 − ceil(Verspätung in Sekunden))`** je Versuch, immer eine ganze Zahl (Verspätung = `(now − fire_at)` in Millisekunden ÷ 1000, aufgerundet; pünktlich = 0 → 3600), damit ein ausgeschaltetes Telefon die Erinnerung höchstens bis etwa eine Stunde nach `fire_at` bekommt und auch ein später Versuch noch eine Minute Zustellzeit hat.
- **Keine Benachrichtigung** für abgehakte, gelöschte Einträge, gelöschte Streams, Überschriften oder ruhende persönliche Erinnerungen – geprüft bei jedem Versuch (siehe „Prüfung vor jedem Versuch“). Folge (bewusst): Wird ein Eintrag innerhalb der Stunde nach `fire_at` wieder „nicht erledigt“ oder per Undo zurückgeholt, kommt die Erinnerung verspätet, weil der Eintrag dann wieder offen ist.
- **Empfänger:** gemeinsame Erinnerung → alle **aktuellen** Mitglieder des Streams (Join über `stream_members`; entfernte Mitglieder bekommen nichts mehr); persönliche → nur der Besitzer, solange er Mitglied ist. Je Empfänger alle seine Push-Abos mit gültiger Sitzung (nicht widerrufen, nicht abgelaufen, `auth_generation` passend).
- **Höchstens einmal je Gelegenheit und Gerät (Tabelle `reminder_deliveries`):** Schlüssel `(endpoint_hash, entry_id, kind, reminder_user_id, fire_at)`; dazu `subscription_id` und `session_id` des Abos zum Zeitpunkt des Beanspruchens, `attempts` und `next_attempt_at`. **Warum `endpoint_hash`:** Die Tabelle ist ein Protokoll ohne Fremdschlüssel, das das Abo bis zu 30 Tage überlebt; sie soll die Endpunkt-URL (eine Fähigkeits-URL) nicht noch einmal speichern. Der Schlüssel hängt am Endpunkt (= Browser-Installation) statt an der Abo-Zeile, damit ein Umhängen desselben Endpunkts auf eine neue Zeile, Sitzung oder ein anderes Konto (Abschnitt 5) dieselbe Gelegenheit auf diesem Gerät nicht ein zweites Mal auslöst. Ein **neu** abgeschlossenes Abo hat einen neuen Endpunkt und wird bewusst **nicht** dedupliziert (nur nach ausdrücklichem Aus/An oder Rotation). `endpoint_hash` = SHA-256 (hex) des normalisierten Endpunkts; Endpunkte sind lange Zufallswerte, ein Schlüssel ist nicht nötig.
- **Ablauf je Takt**, getrennt nach Lese-, kurzen Schreib- und Netzschritten (AGENTS.md: keine Hash-/Krypto-/Netzwerkarbeit unter dem Schreiblock):
  1. **Lesen:** Kandidaten (Einträge mit `remind`, persönliche Erinnerungen) mit Fälligkeit, nicht gelöscht, nicht abgehakt, Stream nicht gelöscht; `fire_at` in JavaScript berechnen; Fenster und „scharf ab“ filtern; Empfänger-Abos ermitteln. Dazu fällige Wiederholungen: `reminder_deliveries` mit `status = 'retry' AND next_attempt_at ≤ now` (Teilindex, Abschnitt 8).
  2. **Beanspruchen** (kurze `BEGIN IMMEDIATE`-Transaktion) mit der **Prüfung vor jedem Versuch** (unten); für neue Gelegenheiten `INSERT OR IGNORE` je Gerät mit `status = 'claimed'`, `attempts = 1`; für fällige Wiederholungen `UPDATE … SET status = 'claimed', attempts = attempts + 1, next_attempt_at = NULL WHERE status = 'retry'`. Nur tatsächlich eingefügte bzw. geänderte Zeilen werden gesendet; scheitert die Prüfung, wird eine Wiederholung `cancelled` (neue Gelegenheiten werden gar nicht erst eingefügt).
  3. **Senden** (ohne Transaktion, höchstens 4 gleichzeitig): **erst nach** der Prüfung und **je Versuch neu** die Nutzlast aus dem aktuellen Stand bauen und verschlüsseln (frischer Einmalschlüssel und Salt), `TTL` neu berechnen, VAPID-JWT aus dem Cache, an `push-relay` übergeben (Abschnitt 6).
  4. **Ergebnis** (kurze Schreibtransaktion je Ergebnis) nach der Relay-Antwort `outcome` (Abschnitt 6):
     - `accepted` → `sent`, `last_success_at`, Fehlerzähler 0.
     - `rejected` mit `status` 404/410 → Abo löschen, Zeile `gone`.
     - `not_sent`, oder `rejected` mit `status` 429 bzw. 5xx → `retry` mit `next_attempt_at = now + max(retryAfter (höchstens 10 min), 30 s · 2^(attempts − 1))`, **höchstens 3 Versuche** und nur, solange `next_attempt_at < fire_at + 60 min`; sonst `failed`.
     - `rejected` mit anderem Status des Push-Dienstes (inkl. 3xx, 400, 401, 403, 413) → `failed`, `failure_count` +1; nach 3 aufeinanderfolgenden solchen Fehlern wird das Abo gelöscht (z. B. VAPID-Schlüssel passt nicht mehr).
     - `rejected` **ohne** Status – das Relay hat die Anfrage selbst abgewiesen (Format, Allowlist, Adressprüfung) oder nicht mit HTTP 200 geantwortet (Abschnitt 6) → `failed`, kein erneuter Versuch, **`failure_count` unverändert**. Solche Ablehnungen liegen an API oder Relay, nicht am Abo, und dürfen kein gültiges Abo löschen.
     - **Löschregel für Abos:** sofort nur bei `404`/`410` des Push-Dienstes; sonst nach 3 aufeinanderfolgenden **dem Push-Dienst zuzuordnenden** Fehlern (`rejected` mit Status, außer 404/410, 429 und 5xx). Relay-seitige Ablehnungen, `not_sent`, `unknown` und Wiederholungen zählen nicht; ein `accepted` setzt den Zähler auf 0.
     - `unknown` (auch Zeitüberschreitung API → Relay) → `unknown`, **kein** erneuter Versuch (sonst Doppelzustellung).
  - Absturz zwischen Schritt 2 und 4 → Zeile bleibt `claimed`, kein erneuter Versand (höchstens einmal statt mindestens einmal). Eine fehlende Benachrichtigung ist für Erinnerungen weniger schädlich als doppelte.
- **Prüfung vor jedem Versuch** (beim Beanspruchen **und** vor jeder Wiederholung, in derselben `BEGIN IMMEDIATE`-Transaktion, die den Versuch beansprucht):
  - der Eintrag ist ein offenes Item (nicht gelöscht, nicht abgehakt), sein Stream nicht gelöscht, und die Erinnerung ergibt aus dem **aktuellen** Stand noch genau dieses `fire_at` und ist „scharf“ (sonst ist es eine andere Gelegenheit);
  - bei `personal` existiert die Zeile in `personal_reminders` noch;
  - der Empfänger hat **für beide Arten** (auch für gemeinsame Erinnerungen) eine Zeile in `stream_members` dieses Streams;
  - die Zeile in `push_subscriptions` mit **derselben `id` und derselben `session_id`** wie beim ersten Beanspruchen existiert und gehört noch dem Empfänger (ein umgehängtes Abo zählt als weg);
  - die Sitzung ist gültig: nicht widerrufen, nicht abgelaufen, `auth_generation` gleich der des Kontos.
  - Logout, Widerruf, Entfernen aus dem Stream oder Abhaken zwischen einem gescheiterten ersten Versuch und der Wiederholung verhindern so jede weitere Sendung. Rest-Fenster: Eine Änderung zwischen dieser Prüfung und dem Absenden (Millisekunden bis 10 s Netzzeit) wird nicht mehr erfasst – hingenommen.
- **Gleichzeitig fällige gemeinsame und persönliche Erinnerung** desselben Eintrags für dieselbe Person: beide werden versendet, tragen aber dasselbe `tag` (`dsl-entry-<entryId>`), sodass das Gerät nur eine Benachrichtigung zeigt.
- **Neustart:** Der Zustand liegt vollständig in SQLite (Erinnerungen, `due_remind_changed_at`, `reminder_deliveries` inkl. `next_attempt_at`); ein Neustart verliert nichts, der erste Takt läuft direkt nach dem Start und nimmt fällige Wiederholungen mit.
- **Aufräumen:** einmal täglich `reminder_deliveries` älter als 30 Tage löschen.
- **Umfang:** Familiengebrauch, erwartet < 10 000 aktive Erinnerungen; ein Takt liest sie vollständig. Zielwert < 200 ms je Takt auf dem Pi, gemessen als **Benchmark** mit 10 000 synthetischen Erinnerungen (Ergebnis im Umsetzungs-PR dokumentiert), **kein CI-Gate** (Laufzeitgrenzen in CI sind flackrig). Reicht das später nicht, wird per SQL auf ein Fälligkeitsfenster vorgefiltert (Fälligkeit zwischen `now − 1 h` und `now + 366 Tage`), ohne Schemaänderung.
- **Ohne Versanddienst** (`DREAM_STREAM_PUSH_RELAY_ORIGIN` fehlt): Der Planer beansprucht nichts, `GET /v1/push/config` meldet `available: false`, die App zeigt „Benachrichtigungen sind auf diesem Server nicht eingerichtet“. Tests und lokale Entwicklung laufen so ohne Internet.

### 5. Push-Abos je Gerät

- **Tabelle `push_subscriptions`** (Teil von Schema 9): `id`, `user_id`, `session_id` (die Sitzung, die das Abo angelegt hat), `endpoint` (eindeutig), `endpoint_hash` (eindeutig, Schlüssel für `reminder_deliveries`, Abschnitt 4), `p256dh` (65-Byte-Punkt, base64url, 87 Zeichen), `auth` (16 Byte, 22 Zeichen), `zone` (Gerätezone, nur um die Fälligkeit im Text der Benachrichtigung für dieses Gerät zu formatieren; nur für den Besitzer, nie an andere Mitglieder), `created_at`, `last_success_at`, `failure_count`.
- **Cookie-Routen (Sitzung, CSRF/Origin):**
  - `GET /v1/push/config` → `{ available, publicKey? }` (VAPID-Public-Key base64url, nur wenn `available`).
  - `PUT /v1/account/push-subscriptions` mit `{ endpoint, keys: { p256dh, auth }, zone }` → `200 { registered: true }`. Upsert über `endpoint`:
    - unbekannter Endpunkt → neue Zeile mit neuer `id`;
    - bekannter Endpunkt **mit gleichen `p256dh` und `auth`** → Zeile wird auf Konto und Sitzung des Aufrufers gesetzt (gleiches Konto, andere Sitzung, oder Kontowechsel auf demselben Gerät), `zone` aktualisiert; bei Wechsel von Konto oder Sitzung bekommt die Zeile eine **neue `id`**, damit laufende Wiederholungen des alten Kontos an der Prüfung scheitern;
    - bekannter Endpunkt mit **abweichenden** Schlüsseln → `409 push_subscription_conflict`, die bestehende Zeile bleibt unverändert. Wer nur die Endpunkt-URL kennt (z. B. aus einem Log), kann so kein fremdes Gerät auf sein Konto umhängen. Die App reagiert mit `unsubscribe()` + neuem `subscribe()` (neuer Endpunkt). Ein echter Browser liefert für denselben Endpunkt immer dieselben Schlüssel, der legitime Kontowechsel bleibt also möglich.
    - Höchstens 10 Abos je Konto (älteste ohne Erfolg werden zuerst verdrängt), 10 Aufrufe pro Minute.
  - `POST /v1/account/push-subscriptions/remove` mit `{ endpoint }` → `204`, idempotent, nur eigene Abos. (POST mit Körper statt `DELETE …?endpoint=`, damit der Endpunkt – eine Fähigkeits-URL – nie in einer URL oder einem Proxy-Log steht.)
  - `POST /v1/account/push-subscriptions/test` mit `{ endpoint }` → sendet sofort eine Testbenachrichtigung an genau dieses eigene Gerät (höchstens 3 pro Minute); Antwort nennt nur „angenommen“/„abgelehnt“/„unklar“ nach `outcome`.
- **Validierung (SSRF-Schutz, in API und Relay identisch, Funktion `isAllowedPushEndpoint` in den Contracts):** URL-Parser, `https:`, Port leer oder 443, keine Zugangsdaten, kein Fragment, höchstens 1024 Zeichen, Host kleingeschrieben verglichen, kein nachgestellter Punkt, kein IP-Literal. Host und **Pfadform** je Dienst (Code-Konstante, Erweiterung nur per PR, z. B. nach dem Vivaldi-Test):

  | Host (Vergleich)                                                                   | Pfad (und Query)                                         | Browser                                |
  | ---------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------- |
  | `fcm.googleapis.com` (exakt)                                                       | `^/(fcm/send\|wp)/[A-Za-z0-9_:.%-]{1,900}$`, keine Query | Chrome, Edge-Android, Samsung Internet |
  | `updates.push.services.mozilla.com` (exakt)                                        | `^/wpush/v[12]/[A-Za-z0-9_=-]{1,900}$`, keine Query      | Firefox                                |
  | `web.push.apple.com` (exakt)                                                       | `^/[A-Za-z0-9_=-]{1,900}$`, keine Query                  | Safari/iOS                             |
  | `*.notify.windows.com` (genau ein Label `[a-z0-9-]{1,63}` davor, einzige Wildcard) | `^/w/$` mit Query `^\?token=[A-Za-z0-9%_.=-]{1,900}$`    | Edge Desktop                           |

  Andere Hosts oder Pfadformen → `400` mit „Dieser Browser nutzt einen nicht freigegebenen Push-Dienst“. Die Pfadformen stammen aus dokumentierten Beispielen; der Umsetzungs-PR prüft sie gegen echte Abos von Android Chrome und Firefox (Fixtures mit unkenntlich gemachtem Token). `p256dh` muss ein gültiger P-256-Punkt sein (Import per `node:crypto`), `auth` genau 16 Byte.

- **Lebensende eines Abos:** (a) **Logout:** Der Server löscht in der Logout-Transaktion alle Abos dieser Sitzung; die App ruft zusätzlich vorher `SwPush.unsubscribe()` auf. (b) **Sitzung widerrufen/abgelaufen:** Der Planer sendet nur an Abos mit gültiger Sitzung (Prüfung vor jedem Versuch); abgelaufene werden beim täglichen Aufräumen gelöscht. (c) **Kontowechsel** auf dem Gerät: neues Login = neue Sitzung; die App meldet ihr Abo neu an (Upsert hängt es bei gleichen Schlüsseln um), das alte Konto bekommt nichts mehr. (d) **`404`/`410`** des Push-Dienstes: sofort löschen. (e) „Aus“ im Kontomenü: `remove` + `unsubscribe`.
- **Neu-Anmeldung:** Bei jedem App-Start mit erteilter Berechtigung und vorhandenem `SwPush.subscription` sendet die App ein `PUT` (idempotent). Damit heilen ein vom Browser rotierter Endpunkt (`pushsubscriptionchange` erreicht bei geschlossener App nur den Service Worker, `ngsw` meldet ihn nicht an den Server) und ein nach `410` gelöschtes Abo beim nächsten Öffnen. Bis dahin kommen auf diesem Gerät keine Erinnerungen – bekannte Grenze.

### 6. Verschlüsselung, VAPID und Versanddienst `push-relay`

- **Verschlüsselung in der API** nach RFC 8291 (`Content-Encoding: aes128gcm`, RFC 8188): ECDH P-256 mit Einmalschlüssel je Nachricht (also je Versuch), HKDF-SHA-256, AES-128-GCM, Satzgröße 4096, ein Datensatz, Trennbyte `0x02`. **VAPID** nach RFC 8292: JWT `ES256` mit `aud` = Origin des Endpunkts, `exp` ≤ 12 h, `sub` (siehe offene Punkte); Header nach RFC 8292 §3 **`Authorization: vapid t=<JWT>, k=<publicKey>`** (`k` = unkomprimierter öffentlicher Punkt, base64url ohne Padding, 87 Zeichen). JWT je `aud` bis 1 h vor Ablauf zwischengespeichert. **Nur `node:crypto`** (`createECDH`, `hkdfSync`, `createCipheriv('aes-128-gcm')`, `sign(…, { dsaEncoding: 'ieee-p1363' })`), etwa 150 Zeilen in `apps/api/src/push/`, **kein neues npm-Paket**. Für diesen ADR mit dem Beispiel aus RFC 8291 geprüft (Verifikation).
- **Bewertung `web-push` (Alternative):** verbreitet und bequem, bringt aber eigenen HTTP-Versand und Proxy-Logik mit (die wir im Relay ohnehin anders brauchen) sowie mehrere transitive Abhängigkeiten (u. a. `http_ece`, `asn1.js`, `jws`, `https-proxy-agent`) in das API-Image mit Datenbankzugriff. Wir bräuchten nur `generateRequestDetails`. Zurückgestellt; Rückfall, falls die eigene Umsetzung die RFC-Testvektoren oder den Gerätetest nicht besteht.
- **VAPID-Schlüssel:** beim ersten Start erzeugt (`generateKeyPairSync('ec', 'prime256v1')`, außerhalb der Transaktion) und per `INSERT OR IGNORE` in die Einzeilentabelle `push_vapid_keys` geschrieben (öffentlich 65 Byte, privat 32 Byte, base64url). Kein Ops-Schritt. **Rotation:** Zeile löschen und API neu starten → neuer Schlüssel; alle Abos werden ungültig (`403`), die App erkennt beim Start den abweichenden `publicKey`, meldet ab und neu an. Alternative Stack-Secret siehe Alternativen.
- **Backup-Exposition:** Der private VAPID-Schlüssel und alle Abos (Endpunkt, `p256dh`, `auth`) liegen im selben Snapshot. Wer ein Backup erbeutet, kann den Geräten der Familie **beliebige** Benachrichtigungen schicken – mit frei gewähltem Text **und** einem `data.onActionClick.url`, das `ngsw` per `new URL(url, scope)` auflöst: Eine absolute fremde URL öffnet beim Tippen eine **fremde Seite** (Phishing, z. B. eine nachgebaute Login-Seite). Das kann die App innerhalb von `ngsw` nicht verhindern. Maßnahmen: Das Backup ist ohnehin vertraulich (Passwort- und Token-Hashes); die App selbst nimmt aus `notificationClicks` und Startparametern **nur** `streamId`/`entryId` im ID-Format bzw. **relative Deep Links derselben Origin** (`/?open-stream=…&open-entry=…`) an und ignoriert alles andere; der Server erzeugt nur relative URLs; nach Verdacht auf ein abgeflossenes Backup wird der VAPID-Schlüssel rotiert (macht alle erbeuteten Abos wertlos). BACKUP.md nennt das. Ein eigener Klick-Filter im Service Worker (Wrapper um `ngsw-worker.js`, der fremde URLs verwirft) ist als spätere Härtung möglich, aber nicht Teil dieses ADR.
- **Nutzlast** (JSON, verschlüsselt, höchstens ~1 KB, Grenze 4096 Byte inkl. Kopf): `ngsw`-Format `{ notification: { title, body, tag, icon, badge, timestamp, data } }` mit `title` = Streamname (gekürzt auf 40 Zeichen), `body` = Eintragstext (gekürzt auf 120 Zeichen, Steuer- und Bidi-Zeichen entfernt) + „fällig …“ (in der `zone` des Abos formatiert, über die Display-Helfer aus `due.ts`) – auch auf dem Sperrbildschirm, soweit Android ihn dort einblendet (Nils, Entscheidung 1 a), `tag` = `dsl-entry-<entryId>`, `data` = `{ streamId, entryId, onActionClick: { default: { operation: 'focusLastFocusedOrOpen', url: '/?open-stream=<streamId>&open-entry=<entryId>' } } }` (immer relativ). Header `TTL` nach Abschnitt 4, `Urgency: high` (Android-Doze stellt sofort zu), `Topic` = **HMAC-SHA-256 der `entryId`** mit einem aus dem privaten VAPID-Schlüssel per HKDF abgeleiteten Schlüssel (`info = "dsl push topic v1"`), base64url, **auf 32 Zeichen gekürzt** (RFC 8030 §5.4: höchstens 32 Zeichen aus dem base64url-Alphabet); ein neuerer Push desselben Eintrags ersetzt einen noch wartenden. Durch den Schlüssel lässt sich das Topic nicht aus einer bekannten Eintrags-ID nachrechnen. Google, Mozilla, Microsoft bzw. Apple sehen nur Chiffrat, Größe, Zeitpunkt, Endpunkt, Topic und den VAPID-Header – nie Text oder Streamnamen.
- **Versanddienst `push-relay`:** gleiches geprüftes API-Image, Befehl `node apps/api/dist/push-relay-server.js`, Port 3002, nur `POST /v1/relay/push` und `GET /health`.
  - **Eingang:** `{ endpoint, ttl, urgency, topic?, authorization, body }` (`body` = fertiges Chiffrat, base64url, ≤ 4096 Byte; Anfrage ≤ 8 KB). Formatprüfung: `ttl` ganzzahlig 60–3600, `urgency` aus `very-low|low|normal|high`, `topic` `^[A-Za-z0-9_-]{1,32}$`, `authorization` passend zu **`^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$`** (höchstens 1024 Zeichen), Endpunkt erneut per `isAllowedPushEndpoint` (Host **und** Pfadform). Er baut die ausgehenden Header **selbst** aus diesen geprüften Feldern (`TTL`, `Urgency`, `Topic`, `Authorization`, `Content-Encoding: aes128gcm`, `Content-Type: application/octet-stream`) – keine freie Header-Weitergabe.
  - **Ausgang:** DNS auflösen, öffentliche Adressen verlangen und genau mit der geprüften Adresse verbinden (gemeinsame Adressprüfung aus `apps/api/src/link-preview/address-policy.ts`/`safe-fetch.ts`, in ein gemeinsames Modul verschoben), TLS mit Zertifikatsprüfung, **Redirects werden nie verfolgt**, 10 s Gesamtzeit, Antwortkörper höchstens 4 KB gelesen und verworfen, höchstens 4 gleichzeitige Sendungen, Warteschlange 64.
  - **Antwort an die API** (immer HTTP 200 mit JSON, außer bei kaputter Anfrage): **`{ outcome: 'accepted' | 'rejected' | 'not_sent' | 'unknown', status?, retryAfter? }`**
    - `accepted`: Push-Dienst antwortete 2xx (`status`).
    - `rejected`: Push-Dienst antwortete mit Nicht-2xx (`status`), **auch 3xx** (nie verfolgt); `retryAfter` (Sekunden) nur bei 429/503 aus dem Header übernommen. Ohne `status`, wenn das Relay die Anfrage selbst abweist (Format, Allowlist, Adressprüfung) – dann wurde nichts gesendet, eine Wiederholung wäre aber sinnlos; zählt nicht für die Löschregel der Abos (Abschnitt 4).
    - `not_sent`: nachweislich nichts an den Push-Dienst übertragen und vorübergehend: Warteschlange voll, DNS-Fehler, Verbindungs- oder TLS-Fehler vor dem ersten Anfragebyte.
    - `unknown`: Anfrage (ganz oder teilweise) gesendet, aber keine vollständige Antwort innerhalb von 10 s bzw. Abbruch danach.
  - **API → Relay:** eigene Zeitgrenze **15 s** (größer als die 10 s des Relays, damit das Relay normalerweise selbst antwortet). Relay nicht erreichbar (Verbindung abgelehnt) → wie `not_sent`; **Antwort mit einem HTTP-Status ≠ 200** (z. B. `400` bei kaputter Anfrage, `500` bei einem Fehler im Relay) → wie `rejected` **ohne** `status`, also `failed` ohne erneuten Versuch und ohne Wirkung auf `failure_count`; **Zeitüberschreitung oder unlesbarer 200-Körper → `unknown`, kein erneuter Versuch.** Wiederholt wird nur bei `not_sent` oder `rejected` mit `status` 429 bzw. 5xx (Abschnitt 4).
  - **Logs:** nur `outcome`, Statuscode, Push-Host und Dauer; nie Endpunktpfad, Header, JWT oder Nutzlast. Kein Volume, keine Datenbank, kein Secret; er kennt weder Schlüssel noch Klartext.
  - **Tests ohne Internet:** Allowlist und Adressprüfung werden dem Relay-Modul als Abhängigkeiten übergeben (Konstruktor-Parameter); nur Tests injizieren eine Test-Allowlist bzw. erlauben die Loopback-Adresse eines lokalen Test-Push-Dienstes. **Keine Umgebungsvariable** und kein Schalter im Produktionscode kann Allowlist oder Adressprüfung lockern.
- **Kein gemeinsames Geheimnis zwischen API und Relay:** Das Relay hängt an einem **eigenen internen Netz `push`**, an dem außer ihm nur `api` hängt (Abschnitt 9); `web`, `preview` und `nginx` erreichen es nicht. Wer es dennoch missbraucht, kann nur bereits verschlüsselte Körper an erlaubte Push-Hosts schicken; ohne VAPID-Schlüssel und Abo-Schlüssel lehnt der Push-Dienst ab bzw. das Gerät kann nichts entschlüsseln. Ein Secret brächte einen Ops-Schritt ohne nennenswerten Gewinn.

### 7. Oberfläche (Web)

- **Kontomenü „Benachrichtigungen auf diesem Gerät“:** Zustände (a) nicht unterstützt (`SwPush.isEnabled` falsch oder kein `PushManager`; Hinweis „iPhone: erst zum Home-Bildschirm hinzufügen“), (b) Server ohne Versand (`available: false`), (c) Berechtigung verweigert (Hinweis auf die Browser-Einstellungen, kein erneutes Fragen), (d) aus → Knopf „Aktivieren“, (e) an → „Aus“ und „Testbenachrichtigung senden“. Die Berechtigungsabfrage (`SwPush.requestSubscription({ serverPublicKey })`) läuft **nur im Klick-Handler** (Nutzergeste), nie beim Start. Ohne aktiven Service Worker (Entwicklungsbuild) ist der Bereich ausgeblendet. `409 push_subscription_conflict` → `unsubscribe()` + neu abonnieren, einmal.
- **Bearbeiten-Dialog, Abschnitt „Erinnerung“** (nur für Items, nur im Dialog; Composer, Teilen-Menü und Texterkennung setzen nie eine Erinnerung): Ohne Fälligkeit deaktiviert mit „Erst eine Fälligkeit setzen“. Eingabe Zahl (`inputmode="numeric"`) + Einheit (Auswahl Minuten/Stunden/Tage) bzw. „Keine“; Fehler unter dem Feld mit `aria-live`/`aria-invalid` (wie Preis/Fälligkeit). **Geteilter Stream:** zwei Zeilen „Für alle Mitglieder“ (`content.remind`) und „Nur für mich“ (persönlich). **Privater Stream** (Nils: „UI darf dort vereinfachen“; Entscheidung 3 a): eine Zeile „Erinnerung“, die die **persönliche** Erinnerung setzt; eine vorhandene gemeinsame (z. B. per Agent gesetzt) wird zusätzlich als „Für alle Mitglieder“ angezeigt und ist änderbar. Beim Setzen oder Ändern der Spanne trägt der Dialog die Gerätezone als `zone` ein (gemeinsam und persönlich). Vorschau unter dem Feld: aufgelöster Zeitpunkt in der Gerätezone („Erinnerung Sa 28.03., 10:00 Uhr“; bei einer Kalendertag-Fälligkeit mit fremder gespeicherter Zone zusätzlich „09:00 Uhr America/Los_Angeles“), bei vergangenem Zeitpunkt der Hinweis aus Abschnitt 4. Ist dieses Gerät nicht abonniert: Hinweis „Auf diesem Gerät sind Benachrichtigungen aus“ mit Knopf zum Kontomenü. Entfernen der Fälligkeit leert die gemeinsame Erinnerung sichtbar mit `aria-live`-Hinweis.
- **Speichern:** zuerst das `edit` (Inhalt inkl. `remind`, Precondition), danach – nur wenn geändert – `PUT`/`DELETE` der persönlichen Erinnerung (braucht die gespeicherte Fälligkeit). Scheitert der zweite Schritt, bleibt der Dialog offen mit „Persönliche Erinnerung nicht gespeichert – erneut versuchen“; die Wiederholung ist sicher, weil `PUT`/`DELETE` idempotent sind (kein blindes automatisches Retry, ADR-18).
- **Glocke am Fälligkeitschip:** kleines Glocken-Symbol (`aria-hidden`) im Chip, wenn eine gemeinsame oder die **eigene** persönliche Erinnerung besteht; `sr-only` ergänzt „Erinnerung 1 Stunde vorher“ bzw. „Erinnerungen: für alle 1 Tag, für dich 1 Stunde vorher“. Ruhende persönliche Erinnerungen zeigen keine Glocke (kein Chip ohne Fälligkeit).
- **Laden persönlicher Erinnerungen:** beim Öffnen eines Streams, beim Fortsetzen der App (`visibilitychange`) und nach eigenen Schreibungen; nicht im 5-s-Polling (sie ändern sich nur durch die Person selbst oder ihren Agenten). Antwort `404` (älterer Server) → keine persönlichen Erinnerungen, kein Fehler. Im Lesecache (ADR-24) je Konto mitgespeichert, beim Logout gelöscht; offline wird die Glocke angezeigt, Ändern ist wie jedes Bearbeiten offline gesperrt. Die Warteschlange enthält nie Erinnerungen.
- **Tippen auf die Benachrichtigung:** Operation `focusLastFocusedOrOpen` (nicht `navigateLastFocusedOrOpen`, das ein offenes Fenster per `client.navigate` neu lädt und einen offenen Entwurf verwerfen würde).
  - **Fenster offen:** `ngsw` fokussiert `matchAll({ type: 'window' })[0]` und sendet danach `NOTIFICATION_CLICK` an **alle** Fenster. Damit nicht jedes offene Fenster springt, **handelt nur das Fenster, das sichtbar und fokussiert ist** (`document.visibilityState === 'visible' && document.hasFocus()` beim Eintreffen oder bis zu 1 s danach beim `focus`-Ereignis); alle anderen ignorieren die Nachricht. Erhält kein Fenster den Fokus (Browser verweigert ihn), springt keines – die Benachrichtigung ist dann nur „geöffnet“, hingenommen. Das handelnde Fenster springt über `StreamNav` mit denselben Schutzregeln wie beim Suchsprung.
  - **Kein Fenster offen:** `ngsw` öffnet die relative URL; die App liest `open-stream`/`open-entry` beim Start wie die Teilen-Parameter, entfernt sie per `history.replaceState` und springt zum Eintrag. Trifft im neuen Fenster zusätzlich `NOTIFICATION_CLICK` ein, ist der Sprung idempotent (gleicher Sprung zweimal = einmal).
  - Angenommen werden nur IDs im ID-Format bzw. relative Deep Links derselben Origin (Abschnitt 6, Backup-Exposition). Ist der Eintrag nicht mehr sichtbar (gelöscht, kein Zugriff), erscheint „Eintrag nicht mehr verfügbar“.
- **A11y und Layout:** beschriftete Felder, Touchziele ≥ 44 px, 320/390/1200 px ohne horizontales Scrollen, Hell/Dunkel mit ≥ 4,5 : 1.

### 8. Schema 9 (vorwärts-only, genau ein `exec`)

Nummer 9, weil ADR-31 zuerst gemergt wurde und Schema 8 belegt („Kollision mit ADR-31“ unten, Nachtrag „ADR-31 kam zuerst“). SQL als genau ein ``database.exec(`…`)`` in `migrationNine` (Name `entry-reminders`):

```sql
-- Schema 9: Erinnerungen (ADR-33)
ALTER TABLE entries ADD COLUMN remind_value INTEGER
  CHECK (remind_value IS NULL OR (typeof(remind_value) = 'integer'
    AND entry_type = 'item'
    AND (due_date IS NOT NULL OR due_at IS NOT NULL)));
ALTER TABLE entries ADD COLUMN remind_unit TEXT
  CHECK ((remind_unit IS NULL AND remind_value IS NULL)
    OR (remind_unit IS NOT NULL AND remind_value IS NOT NULL
      AND ((remind_unit = 'minutes' AND remind_value BETWEEN 0 AND 999)
        OR (remind_unit = 'hours' AND remind_value BETWEEN 1 AND 999)
        OR (remind_unit = 'days' AND remind_value BETWEEN 1 AND 365))));
ALTER TABLE entries ADD COLUMN remind_tz TEXT
  CHECK ((remind_tz IS NULL AND remind_value IS NULL)
    OR (remind_tz IS NOT NULL AND remind_value IS NOT NULL
      AND typeof(remind_tz) = 'text'
      AND length(remind_tz) BETWEEN 1 AND 64
      AND remind_tz NOT GLOB '*[^A-Za-z0-9_+/-]*'));
ALTER TABLE entries ADD COLUMN due_remind_changed_at TEXT
  CHECK ((due_remind_changed_at IS NULL
      OR (typeof(due_remind_changed_at) = 'text'
        AND (due_date IS NOT NULL OR due_at IS NOT NULL)))
    AND (remind_value IS NULL OR due_remind_changed_at IS NOT NULL));

CREATE TABLE personal_reminders (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE RESTRICT,
  stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
  before_value INTEGER NOT NULL CHECK (typeof(before_value) = 'integer'),
  before_unit TEXT NOT NULL,
  zone TEXT NOT NULL CHECK (typeof(zone) = 'text' AND length(zone) BETWEEN 1 AND 64
    AND zone NOT GLOB '*[^A-Za-z0-9_+/-]*'),
  armed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, entry_id),
  CHECK ((before_unit = 'minutes' AND before_value BETWEEN 0 AND 999)
    OR (before_unit = 'hours' AND before_value BETWEEN 1 AND 999)
    OR (before_unit = 'days' AND before_value BETWEEN 1 AND 365))
);
CREATE INDEX personal_reminders_by_stream ON personal_reminders (stream_id, user_id);
CREATE INDEX personal_reminders_by_entry ON personal_reminders (entry_id);

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  endpoint TEXT NOT NULL UNIQUE CHECK (length(endpoint) BETWEEN 9 AND 1024
    AND substr(endpoint, 1, 8) = 'https://'),
  endpoint_hash TEXT NOT NULL UNIQUE CHECK (length(endpoint_hash) = 64),
  p256dh TEXT NOT NULL CHECK (length(p256dh) = 87),
  auth TEXT NOT NULL CHECK (length(auth) = 22),
  zone TEXT NOT NULL CHECK (length(zone) BETWEEN 1 AND 64
    AND zone NOT GLOB '*[^A-Za-z0-9_+/-]*'),
  created_at TEXT NOT NULL,
  last_success_at TEXT,
  failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0)
);
CREATE INDEX push_subscriptions_by_user ON push_subscriptions (user_id);
CREATE INDEX push_subscriptions_by_session ON push_subscriptions (session_id);

CREATE TABLE reminder_deliveries (
  endpoint_hash TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('shared', 'personal')),
  reminder_user_id TEXT NOT NULL,
  fire_at TEXT NOT NULL,
  recipient_user_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN
    ('claimed', 'sent', 'retry', 'failed', 'unknown', 'gone', 'cancelled')),
  attempts INTEGER NOT NULL CHECK (attempts BETWEEN 1 AND 3),
  next_attempt_at TEXT CHECK (next_attempt_at IS NULL
    OR typeof(next_attempt_at) = 'text'),
  claimed_at TEXT NOT NULL,
  finished_at TEXT,
  http_status INTEGER,
  PRIMARY KEY (endpoint_hash, entry_id, kind, reminder_user_id, fire_at),
  CHECK ((kind = 'shared') = (reminder_user_id = '')),
  CHECK ((status = 'retry') = (next_attempt_at IS NOT NULL))
);
CREATE INDEX reminder_deliveries_retry_due ON reminder_deliveries (next_attempt_at)
  WHERE status = 'retry';
CREATE INDEX reminder_deliveries_by_claimed ON reminder_deliveries (claimed_at);

CREATE TABLE push_vapid_keys (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  public_key TEXT NOT NULL CHECK (length(public_key) = 87),
  private_key TEXT NOT NULL CHECK (length(private_key) = 43),
  created_at TEXT NOT NULL
);
```

- **Bestehende Zeilen** bleiben `NULL`; nichts wird umgeschrieben. `reminder_deliveries` hat bewusst keine Fremdschlüssel (Protokoll; gelöschte Abos sollen ihre Zeilen nicht blockieren; Aufräumen nach 30 Tagen). `next_attempt_at` ist genau bei `status = 'retry'` gesetzt; der Teilindex macht die Abfrage fälliger Wiederholungen je Takt billig.
- **Zonenspalten (Entscheidung 5 b):** `entries.remind_tz` ist genau dann gesetzt, wenn eine gemeinsame Erinnerung gesetzt ist; `personal_reminders.zone` ist Pflicht. Beide prüfen Typ, Zeichensatz und Länge wie `due_tz` (`DUE_ZONE_PATTERN`, 1 bis `DUE_ZONE_MAX_LENGTH` = 64 Zeichen); ob die Zone bekannt ist, prüft der Schreibpfad (`isValidTimeZone`), nicht SQLite.
- **Schemakonsumenten im selben PR** (Muster ADR-31 Abschnitt „Bestand“; ursprüngliche Planung für Version 8 – umgesetzt ist die Variante „ADR-31 wird zuerst gemergt“ unten mit Version 9, siehe Nachtrag „ADR-31 kam zuerst“): `migrationEight`, `DEFAULT_MIGRATIONS`, `StorageTable`/`countRows` (vier neue Tabellen); alle `toBe(7)`/`schema_version: 7`-Asserts in `apps/api/test/` auf 8 (per `grep` im Umsetzungs-PR neu zählen); `scripts/backup_snapshot.py` (Versionstupel um 8, Namenstupel um `'Eight'`); `scripts/test_backup_snapshot.py` (Tupel, Test „Schema 8 akzeptiert“, Ablehnungstest auf 9); `apps/api/test/backup-restore.test.ts` (Erinnerungen, persönliche Erinnerungen, Abos und VAPID-Schlüssel überstehen Snapshot und Restore); [BACKUP.md](../operations/BACKUP.md) („Migrationen 1–8“, Backup enthält VAPID-Schlüssel und Push-Abos, Phishing-Risiko und Rotation nach Abfluss, Restore-Hinweise); Migrationstest auf befüllter Schema-7-Datei (Einträge mit Preis und beiden `due`-Formen, gelöschte Einträge, Mitglieder, Receipts: alles unverändert, neue Spalten `NULL`, `integrity_check`, `foreign_key_check`).
- **Kollision mit ADR-31:** ADR-31 (Bilder) plant ebenfalls Schema 8.
  - **ADR-31 wird zuerst gemergt:** Dieser ADR wird **Schema 9**: `migrationNine` (Name `entry-reminders`) statt `migrationEight`, Asserts auf 9, `scripts/backup_snapshot.py` Versionstupel um 9 und Namenstupel um **`'Nine'`**, `scripts/test_backup_snapshot.py` mit „Schema 9 akzeptiert“ und **Ablehnungstest auf 10**, BACKUP.md „Migrationen 1–9“; der Migrationstest läuft dann auf einer befüllten **Schema-8**-Datei (inkl. Bildzeilen von ADR-31). Der Umsetzungs-PR korrigiert die Nummer in diesem ADR per Nachtrag.
  - **Dieser ADR wird zuerst gemergt:** ADR-31 wird Schema 9 mit denselben Folgen auf seiner Seite (`migrationNine`, `'Nine'`, Ablehnungstest 10), und **ADR-31s Konsumentenliste braucht einen Nachtrag** (Version 9, Migrationstest auf befüllter Schema-8-Datei mit Erinnerungen, Abos und VAPID-Zeile).
- **Restore:** Ein Restore bringt `reminder_deliveries` auf den Backupstand zurück; Erinnerungen der letzten Stunde vor dem Restore können dadurch ein zweites Mal kommen – hingenommen, Restore ist selten und manuell (ADR-14).

### 9. Compose (Infrastrukturänderung, live erst mit Merge-Go)

```yaml
# ADR-33: Web-Push-Versand. Zweiter Dienst mit Internet-Egress (neben
# preview); kein Volume, keine Datenbank, keine Secrets, nur verschlüsselte
# Nutzlasten an erlaubte Push-Hosts. Erreichbar nur von api über das
# interne Netz push; eigenes Egress-Netz, kein Netz mit web oder preview.
push-relay:
  image: *api-image
  platform: linux/arm64
  user: '1000:1000'
  command: ['node', 'apps/api/dist/push-relay-server.js']
  environment:
    DREAM_STREAM_PUSH_RELAY_PORT: '3002'
  healthcheck: # wie preview, Port 3002
  networks: [push, push-egress]
  read_only: true
  security_opt: ['no-new-privileges:true']
  cap_drop: [ALL]
  tmpfs:
    - /tmp:rw,noexec,nosuid,nodev,size=8m,uid=1000,gid=1000,mode=1777
  restart: unless-stopped
  cpus: 0.25
  mem_limit: 96m
  pids_limit: 32
  logging:
    driver: json-file
    options: { max-size: '10m', max-file: '3' }

# Änderungen an bestehenden Einträgen:
api:
  environment:
    DREAM_STREAM_PUSH_RELAY_ORIGIN: http://push-relay:3002
  networks: [application, push]

networks:
  # Nur api und push-relay; kein Internet.
  push:
    internal: true
  # Ausgehendes Internet nur für push-relay (getrennt von egress/preview).
  push-egress: {}
```

- **Wer erreicht wen:** `push` verbindet ausschließlich `api` und `push-relay`; `push-egress` hat nur `push-relay`. `web`, `nginx` und `preview` teilen mit dem Relay kein Netz und erreichen es nicht; das Relay erreicht weder die Datenbank noch `preview`. `api` bleibt ohne Internet (`application` und `push` sind beide `internal: true`). `preview` und `egress` bleiben unverändert („Outbound internet for the preview service only“ stimmt weiter).
- **Kein nginx-, Proxy-, DNS- oder Portänderung:** Die neuen Routen liegen unter `/v1/`; das Relay hat keinen veröffentlichten Port.
- **Ausrollen der Vorlage** wie ADR-25: Der Releaseworkflow verweigert Vorlagenänderungen; vor dem Merge wird `deploy` einmal manuell auf die neue Vorlage mit **unveränderten** Digests gebracht (Commit „Deploy template: push-relay service“), danach aktualisiert der Publish-Job wie gewohnt nur Digests. Bis das neue Image läuft, startet `push-relay` mit dem alten Image nicht sauber (Befehl fehlt) – deshalb Template-Deploy und Merge direkt nacheinander, oder das Relay-Skript wird in einem vorgezogenen, migrationsfreien PR ausgeliefert (offener Punkt).

### 10. MCP und Agenten

- **Gemeinsame Erinnerung:** `add_entry`/`edit_entry` erhalten `remindBefore` (Zahl), `remindUnit` (`minutes`/`hours`/`days`) und `clearRemind: true`. **Zone:** `remind.zone` = der vorhandene Parameter `timeZone` (kanonisiert wie bei `due`, unbekannte Zone → Ablehnung ohne Senden), sonst `DUE_DEFAULT_TIME_ZONE` Europe/Berlin (Nils: „MCP: `timeZone` oder Europe/Berlin“). `timeZone` ist dafür zusammen mit `remindBefore` auch ohne `dueTime` erlaubt; ohne `dueTime` und ohne `remindBefore` bleibt es abgelehnt wie bisher. Ohne Datumsangabe und ohne gelesene Fälligkeit → Ablehnung ohne Senden; `clearDue` entfernt `remind` mit (zusammen mit `remindBefore` → Ablehnung). **Erhalt:** Fehlen alle Erinnerungsparameter, übernimmt der MCP mit `read` das gelesene `remind` unverändert samt `zone` (über `itemExtrasOf`), auch bei `set_checked`; ohne `read` verlangt er bei `edit_entry` eine ausdrückliche Angabe (`remindBefore` oder `clearRemind`), wie ADR-32 es für `due` tut. Die „unverändert“-Prüfung in `edit_entry` vergleicht zusätzlich `remindsEqual`.
- **Persönliche Erinnerung:** neue Werkzeuge `set_personal_reminder(streamId, entryId, remindBefore, remindUnit, timeZone?)` (Zone wie oben: `timeZone`, sonst Europe/Berlin) und `clear_personal_reminder(streamId, entryId)` (nur mit `edit`); `get_stream` zeigt mit `read` zusätzlich die eigenen persönlichen Erinnerungen (Antwort `404` eines älteren Servers → ohne, kein Fehler). Die Erinnerung gehört dem Token-Besitzer.
- **Ausgabe:** „Erinnerung 1 Tag vorher (für alle) → Sa 28.03.2026 10:00 Europe/Berlin (2026-03-28T09:00:00Z)“; bei vergangenem Zeitpunkt „liegt in der Vergangenheit – keine Benachrichtigung“.
- **Rückwärtskompatibilität (Pflicht wie ADR-32 Abschnitt 4):** Der neue MCP sendet `remind` nur, wenn gesetzt; akzeptiert Antworten ohne `remind`; gegen einen Server ohne Schema 9 führt Setzen zu `400` (als abgelehnt gemeldet) und die persönlichen Werkzeuge melden „vom Server nicht unterstützt“.
- **Reihenfolge:** Das MCP-Release wird **vor** dem Merge aus dem geprüften PR-Head gebaut, gegen die noch alte Produktion geprüft und umgeschaltet (Rezept ADR-32 Abschnitt 4). **Nach dem Merge ist ein Zurückschalten auf ein MCP-Release ohne `remind` verboten**: Ein Token mit `edit` ohne `read` würde die gemeinsame Erinnerung beim Bearbeiten still entfernen.

### 11. Kompatibilität und Ausrollen

- **Alte zwischengespeicherte PWA:** wie bei `due` fail-closed – eine Seite mit `remind` besteht die strikte Prüfung nicht, nichts wird geschrieben; Banner „Neu laden“ (ADR-32 Abschnitt 4). Vor der ersten gesetzten Erinnerung merkt eine alte PWA nichts. Persönliche Erinnerungen und Abos berühren alte Clients nicht (eigene Routen).
- **Reihenfolge nach Go von Nils:** (1) MCP-Release aus dem PR-Head bauen, Smoke gegen alte Produktion, umschalten; (2) Backup; (3) Template-Deploy `push-relay` (Abschnitt 9); (4) Merge durch den Orchestrator = automatisches Ausrollen (ADR-22) = Produktivmigration auf Schema 9; (5) Nils aktualisiert den Pi-Backup-Checkout (`/home/nils/dream-stream-list`), sonst lehnt das nächtliche Backup Schema 9 ab; (6) Smoke: Gerät abonnieren, Testbenachrichtigung, Erinnerung in 3 min, per MCP-Agent Text ändern und abhaken → `due` und `remind` bleiben; (7) Telefonabnahme (Verifikation). Kein Rollback auf ein Binary vor Schema 9 (Schema-7- oder Schema-8-Binaries).

### 12. Nicht-Ziele

E-Mail/SMS; Erinnerungen ohne Fälligkeit; wiederkehrende Erinnerungen; Schlummern; mehrere Erinnerungen derselben Art je Eintrag; Stummschalten einer gemeinsamen Erinnerung nur für sich (Nils, Entscheidung 2: vorerst nicht); Aktionen in der Benachrichtigung („Erledigt“); iOS, Vivaldi und Desktop als Abnahmekriterium; Erinnerungen an Überschriften; Kontozone als Einstellung; automatische Erkennung von Erinnerungen im Text.

### Eigene Festlegungen

- Wire-Form `content.remind = { before: { value, unit }, zone }`, Grenzen Minuten 0–999, Stunden 1–999, Tage 1–365, „0 Minuten = zur Fälligkeit“.
- Zone immer Pflicht (auch bei `{ at, zone }`, dort nur mitgeführt); der Dialog erfasst sie beim Setzen oder Ändern der Spanne, unverändertes Speichern behält die gespeicherte Zone.
- Persönliche Erinnerung ruht ohne Fälligkeit (statt gelöscht zu werden); gelöscht bei Mitgliedschaftsende und Stream-Löschung.
- Planer im API-Writer alle 30 s mit injizierter Uhr; Nachholen bis 1 h, sonst verwerfen; „scharf ab“ über `due_remind_changed_at`; höchstens einmal je Gelegenheit und Gerät; Prüfung vor jedem Versuch; Wiederholung nur bei `not_sent` bzw. 429/5xx über `next_attempt_at`.
- Abos an die Sitzung gebunden; Umhängen eines Endpunkts nur bei gleichen Schlüsseln; Endpunkt-Allowlist mit exakten Hosts und Pfadform; `remove` per POST-Körper; Abo-Löschung nur durch Push-Dienst-Fehler, nie durch Relay-seitige Ablehnungen.
- Eigene Krypto mit `node:crypto` statt `web-push`; VAPID-Schlüssel in SQLite; kein Secret zwischen API und Relay, dafür eigenes internes Netz `push`.
- `focusLastFocusedOrOpen` + In-App-Sprung nur im sichtbaren, fokussierten Fenster.
- Agenten setzen persönliche Erinnerungen mit `edit`, lesen mit `read`.

## Entscheidungen von Nils (20.11.2026)

Wörtlich aus #262, Abschnitt „Weitere Entscheidungen von Nils (20.11.2026, zu ADR-33)“:

> 1. Sperrbildschirm: Eintragstext sichtbar (a).
> 2. Gemeinsame Erinnerung nicht pro Person stummschaltbar (a, vorerst).
> 3. Private Streams: die eine Zeile „Erinnerung“ setzt die persönliche (a).
> 4. Tage = Kalendertage mit gleicher Uhrzeit, Stunden/Minuten exakt (a).
> 5. Nur Datum: 09:00 in der **Zone des Geräts, auf dem die Erinnerung gesetzt wurde** (b; MCP: `timeZone` oder Europe/Berlin).

Umsetzung in diesem ADR:

1. **Sperrbildschirm-Inhalt (a):** Die Benachrichtigung zeigt Streamname, Eintragstext und Fälligkeit (Abschnitt 6); Android blendet sie je nach Systemeinstellung auf dem Sperrbildschirm ein oder aus.
2. **Kein Stummschalten je Person (a, vorerst):** Wer eine gemeinsame Erinnerung nicht will, bittet um Entfernen oder schaltet die Benachrichtigungen des Geräts aus (Nicht-Ziele).
3. **Private Streams (a):** Die eine Zeile „Erinnerung“ setzt die **persönliche** Erinnerung (Abschnitt 7); wird der Stream später geteilt, klingeln alte Erinnerungen nicht auf fremden Telefonen.
4. **Einheit „Tage“ (a):** Kalendertage bei gleicher Wanduhrzeit, Minuten und Stunden exakt auf dem UTC-Zeitpunkt (Abschnitt 2): „1 Tag vor So 29.03. 10:00“ = Sa 28.03. 10:00, über den Sommerzeitbeginn 23 echte Stunden.
5. **Zone eines Kalendertags (b):** 09:00 in der Gerätezone der setzenden Person, gespeichert als `content.remind.zone` (Spalte `entries.remind_tz`) bzw. `personal_reminders.zone` (Abschnitte 1–3 und 8); MCP: Parameter `timeZone`, sonst Europe/Berlin (Abschnitt 10). Mitglieder eines geteilten Streams sehen in `content.remind.zone` die Gerätezone der Person, die die gemeinsame Erinnerung gesetzt hat; das ist mit dieser Wahl hingenommen.

## Alternativen

- **Nur clientseitige Timer** (`setTimeout`, lokale Benachrichtigung): laufen bei geschlossener oder pausierter PWA nicht; Android beendet Hintergrund-Tabs. Verworfen.
- **Notification Triggers** (`showTrigger`/`TimestampTrigger`): wäre ohne Server ausgekommen, Chrome hat den Origin Trial aber beendet und die API nicht ausgeliefert. Verworfen.
- **Periodic Background Sync:** nur für installierte PWAs, Intervall vom Browser nach Nutzung bestimmt (typisch Stunden bis ein Tag), keine Zusage für einen Zeitpunkt. Für ±1 min ungeeignet. Verworfen.
- Telegram/Hermes als Kanal von Nils ausdrücklich ausgeschlossen (Chat 20.11.2026, Issue #262).
- **Kalendertag-Zone fest Europe/Berlin** (Variante a der Entscheidung 5; keine Zone in `remind`, nichts über die Zone der setzenden Person sichtbar): von Nils am 20.11.2026 zugunsten der Gerätezone (b) verworfen. b) lockert nichts aus dem Issue: Nils' ursprünglicher Wortlaut „Standard Europe/Berlin“ bleibt der Standard, wo keine Gerätezone vorliegt (MCP ohne `timeZone`).
- **Übrige nicht gewählte Varianten vom 20.11.2026:** nur „Erinnerung fällig“ ohne Text auf dem Sperrbildschirm (1 b), Stummschalten je Eintrag und Person mit eigener Tabelle und Route (2 b), die Zeile im privaten Stream setzt die gemeinsame Erinnerung (3 b), ein Tag = exakt 24 Stunden (4 b). Von Nils nicht gewählt.
- **Egress für die API selbst** (kein Relay): einfacher, aber der Prozess mit Datenbank-Volume, Sitzungen und Passwort-Hashes bekäme Internetzugang; jede SSRF- oder Abhängigkeitslücke würde direkt ins Internet reichen. Nils hat einen neuen Versanddienst ohne Datenbank gewählt; die API bleibt ohne Internet (ADR-25-Prinzip).
- **Relay am Netz `application` und an `egress` (wie `preview`):** ein Netz weniger, aber `web` und `preview` könnten das Relay erreichen und `preview` teilte mit ihm das Egress-Netz. Verworfen zugunsten eigener Netze `push` und `push-egress`.
- **Planer als eigener Container mit Datenbankzugriff:** wäre eine zweite Schreibinstanz auf SQLite/WAL (ADR-02, Compose-Kommentar „Never scale this service“). Verworfen; der Planer läuft im Writer, nur der Versand ist ausgelagert.
- **Relay verschlüsselt und signiert selbst:** dann bräuchte er VAPID-Schlüssel und Abo-Schlüssel (Secrets oder Datenbank) – genau das, was ein Egress-Dienst nicht haben soll. Verworfen.
- **Paket `web-push`:** siehe Abschnitt 6; zurückgestellt als Rückfall.
- **VAPID-Schlüssel als Stack-Secret** (Umgebungsvariable/Docker-Secret): nicht im Backup, aber Ops-Schritt vor dem ersten Start, Gefahr eines Schlüsselwechsels bei Stack-Neuanlage (alle Abos ungültig) und ein Secret im `api`-Dienst. Zurückgestellt; bei Bedarf später ohne Schemaänderung möglich (Umgebungsvariable hat Vorrang vor der Tabelle).
- **Persönliche Erinnerungen im Inhalt als Map je Benutzer:** würde fremde Benutzer-IDs und Erinnerungen an alle Mitglieder ausliefern und jede persönliche Änderung zur Inhaltsmutation mit Precondition-Konflikten machen. Widerspricht Nils' „für andere unsichtbar“. Verworfen.
- **Persönliche Erinnerungen in den bestehenden Eintragsantworten** (zusätzliches Feld nur für den Aufrufer): bräche strikte Antwortschemas alter PWA- und MCP-Builds sofort. Verworfen zugunsten der Opt-in-Route.
- **Spanne nur als Minuten speichern:** einfacher zu rechnen, aber „1 Tag“ und „24 Stunden“ wären nicht unterscheidbar und Tage über Sommerzeit falsch; die Oberfläche soll die Wahl zeigen. Verworfen.
- **Gespeicherter nächster Auslösezeitpunkt** (`next_fire_at`-Spalte mit Index): schneller bei vielen Erinnerungen, aber jede Schreibstelle (inkl. Fälligkeitsänderung durch andere Mitglieder für persönliche Zeilen) müsste ihn pflegen, und neue Zonendaten würden alte Werte nicht korrigieren. Bei Familiengröße unnötig; zurückgestellt. (Davon zu unterscheiden: `next_attempt_at` für Wiederholungen, Abschnitt 8.)
- **Wiederholungen nur im Speicher planen** (`setTimeout` je fehlgeschlagener Sendung): ginge bei einem Neustart verloren und wäre ohne Fake-Uhr schwer testbar. Verworfen zugunsten `next_attempt_at`.
- **Persönliche Erinnerung beim Entfernen der Fälligkeit löschen:** einfacher Zustand, aber unsichtbare Nebenwirkung auf fremde Einstellungen aus einer Inhaltsmutation. Verworfen zugunsten „ruht“.
- **Mindestens-einmal-Zustellung** (Wiederholung bei unklarem Ausgang): doppelte Benachrichtigungen bei Timeouts; verworfen zugunsten „höchstens einmal“ mit Wiederholung nur bei nachweislich nicht gesendeten oder eindeutig vorübergehend abgelehnten Versuchen.
- **Umhängen eines Endpunkts ohne Schlüsselvergleich:** bequemer, aber wer eine Endpunkt-URL kennt, könnte ein fremdes Gerät auf sein Konto umhängen (Erinnerungen des Opfers blieben aus, eigene kämen beim Opfer an). Verworfen.
- **`navigateLastFocusedOrOpen`** (naheliegende `ngsw`-Operation für Deep Links): lädt ein offenes Fenster neu und verwirft offene Entwürfe; ersetzt durch `focusLastFocusedOrOpen` + In-App-Sprung.
- **Eigener Service Worker statt `ngsw`:** mehr Kontrolle (z. B. `pushsubscriptionchange` serverseitig melden, fremde Klick-URLs verwerfen), aber zweite Cache-/Update-Logik neben ADR-24. Verworfen; `ngsw` deckt Push und Klick ab. Ein schmaler Wrapper nur für den Klick-Filter bleibt als spätere Härtung offen (Abschnitt 6).

## Konsequenzen

- **Daten/Migration:** Schema 9 (Abschnitt 8; Schema 8 belegt ADR-31) additiv, vorwärts-only (vier Spalten, vier Tabellen); Merge = Produktivmigration, nur nach Go von Nils; Pi-Checkout danach. Kein Rollback auf ein Binary vor Schema 9 (Schema-7- oder Schema-8-Binaries).
- **Vertrag:** `API_VERSION` bleibt `"1"`; alle Eintragsantworten können `content.remind` enthalten (alte Clients fail-closed wie bei `due`); neue Routen für persönliche Erinnerungen, Abos und Push-Konfiguration; neue Agentenrouten und MCP-Werkzeuge. MCP-Neubau vor dem Merge, Rückschalten danach verboten.
- **Infrastruktur:** neuer Dienst `push-relay` mit eigenem Egress-Netz, neues internes Netz `push`, `api` mit einer neuen Umgebungsvariable und einem zusätzlichen internen Netz, einmaliger manueller Template-Deploy. Mehr Angriffsfläche im Egress-Dienst, aber ohne Schlüssel und Klartext und nur von `api` erreichbar.
- **Datenschutz:** Push-Dienste von Google/Mozilla/Microsoft/Apple erfahren, dass und wann ein Gerät eine Nachricht bekommt (Metadaten, dazu ein nicht rückrechenbares Topic), nicht den Inhalt. **Sperrbildschirm:** Eintragstext sichtbar, soweit Android Benachrichtigungen dort einblendet (Nils, Entscheidung 1 a). Backups enthalten VAPID-Schlüssel und Push-Abos (Phishing-Risiko bei Abfluss, Abschnitt 6). **Zone der setzenden Person:** Alle Mitglieder eines geteilten Streams sehen in `content.remind.zone` die Gerätezone der Person, die die gemeinsame Erinnerung gesetzt hat (Folge von Entscheidung 5 b, hingenommen); die Zone einer persönlichen Erinnerung sieht nur die Besitzerin.
- **Sicherheit:** SSRF durch Endpunkt-Allowlist (exakte Hosts, Pfadform) an zwei Stellen und Adressprüfung im Relay; keine Redirects; keine freie Header-Weitergabe, `Authorization` per Formatprüfung; Abo-Routen mit Sitzung und CSRF, Umhängen nur bei gleichen Schlüsseln; Prüfung von Mitgliedschaft, Abo und Sitzung vor jedem Versuch; persönliche Daten nie an andere Mitglieder; Endpunkte und Nutzlasten nie in Logs, Fehlern oder Fixtures; Testlockerungen nur per Injektion, nie per Umgebungsvariable.
- **Zuverlässigkeit:** Zustellung hängt am Browser-Push-Dienst und an Android (Akkuoptimierung, Benachrichtigungsrechte von Chrome ab Android 13). Ein rotierter Endpunkt heilt erst beim nächsten App-Start. Höchstens-einmal bedeutet, dass bei Abstürzen oder Timeouts einzelne Erinnerungen ausfallen können.
- **Komplexität:** deutlich größer als ADR-32: Krypto, Planer, Relay, Abo-Lebenszyklus, zwei Erinnerungsarten. Deshalb RED/GREEN für Planer, Rechte, Lebenszyklus und Krypto.
- **Doku bei Umsetzung:** [Onlinevertrag](../ONLINE-MUTATIONS.md), `docs/contracts/API-CONTRACTS.md`, [BACKUP](../operations/BACKUP.md), ADR-28 (Agentenrouten, `check`-Regel), ADR-25 (zweiter Egress-Dienst), ADR-31 (Schemanummer, falls nötig), `apps/web/README.md`, `packages/mcp-server/README.md`, Kommentare in `ops/compose.production.yaml`, ADR-Index.

## Verifikation

**Ausgeführt für diesen ADR (19.11.2026, Auslösezeitpunkt und SQL nach den Entscheidungen vom 20.11.2026 erneut; Wegwerf-Skripte außerhalb des Repos, kein Produktcode):**

- **RFC 8291 mit `node:crypto`** (Node v26.11.1): Verschlüsselung des Beispiels aus RFC 8291 Abschnitt 5/Anhang A mit festen Schlüsseln und Salt liefert IKM, CEK, Nonce und die Nachricht **byte-gleich** zum RFC (144 Byte; der Beispiel-Header im RFC nennt `Content-Length: 145`, der Körper selbst hat 144 Byte); Entschlüsselung mit dem Empfängerschlüssel liefert Klartext und Trennbyte `0x02`. Damit kann ein Test-Push-Dienst in der CI echte Nutzlasten entschlüsseln.
- **RFC 8292:** ES256-JWT mit `crypto.sign(…, { dsaEncoding: 'ieee-p1363' })` ergibt eine 64-Byte-Signatur, die mit dem öffentlichen Schlüssel verifiziert; ein aus den gespeicherten Rohwerten (`d`, 43 Zeichen; öffentlicher Punkt 87 Zeichen) neu importierter Schlüssel signiert gültig (Neustartfall). Deterministische Testvektoren gibt es für ECDSA nicht; geprüft werden Aufbau und Verifikation.
- **Auslösezeitpunkt-Regel** (Abschnitt 2, mit Gerätezone nach Entscheidung 5 b) auf den echten Helfern aus `packages/contracts/src/due.ts` (Node mit Type-Stripping), je unter `TZ=Europe/Berlin` und `TZ=UTC`: je **19/19** (zusätzlich unter `TZ=America/Los_Angeles` 19/19): Kalendertag 09:00 mit Gerätezone Berlin (`2026-11-17T08:00:00Z`), Sommerzeitbeginn 29.03.2026 (`07:00Z`) und -ende 25.10.2026 (`08:00Z`), „1 Tag vorher“ über den Sommerzeitbeginn (10:00 MESZ → Vortag 10:00 MEZ = `2026-03-28T09:00:00Z`) gegenüber „24 Stunden“ (`08:00Z`), Tagesziel in der doppelten Stunde (früherer Zeitpunkt) und in der Lücke (vorwärts 03:30), **doppelte Stunde ohne Verschiebung:** `at = 2026-10-25T01:30Z` (zweites 02:30) mit 0 Minuten → `01:30Z`, 30 Minuten → `01:00Z`, 1 Stunde → `00:30Z`, erstes 02:30 (`00:30Z`) bleibt `00:30Z`; 1 Stunde vor 03:30 MESZ am Tag der Lücke → `00:30Z`; 365 Tage. **Gerätezone (5 b):** MCP ohne `timeZone` (Europe/Berlin) „Fr 20.11.2026“ + 0 Minuten → `2026-11-20T08:00:00Z`; Gerät in Los Angeles → **`2026-11-20T17:00:00Z`** (09:00 LA), „1 Tag vor 21.11.“ → ebenfalls `17:00Z`, „2 Stunden vor 20.11.“ → `15:00Z`; Fälligkeit `{ at, zone: Europe/Berlin }` mit Erinnerungszone Los Angeles rechnet „1 Tag vorher“ in `due.zone` (`2026-03-28T09:00:00Z`). Die erste Fassung des Spikes rechnete `at` über die Ortszeit hin und zurück und verschob das zweite 02:30 auf `00:30Z` (vom Review gefunden, mit dessen Skript nachgestellt); Regel und Spike sind korrigiert.
- **`ngsw` 22.2.3** (gleiche Version wie gepinnt) im Quelltext gelesen: Push-Anzeige nur mit `notification.title`; `handleClick` löst `onActionClick.url` per `new URL(url, scope)` auf (absolute fremde URLs bleiben fremd); `getLastFocusedMatchingClient` = `clients.matchAll({ type: 'window' })[0]`; `navigateLastFocusedOrOpen` ruft `client.navigate`; `focusLastFocusedOrOpen` fokussiert oder öffnet; danach `NOTIFICATION_CLICK` per `broadcast` an alle Fenster; `pushsubscriptionchange` nur an offene Fenster.
- **SQL aus Abschnitt 8** direkt aus diesem Dokument auf den echten Migrationen 1–7 aus `apps/api/src/storage/index.ts` ausgeführt, `foreign_keys = ON`: **72/72 Fälle wie erwartet** (20.11.2026, mit Zonenspalten), `integrity_check` ok, `foreign_key_check` leer – sowohl mit Python `sqlite3` (SQLite 3.46.1) als auch mit dem gepinnten **better-sqlite3 (SQLite 3.53.4)** aus dem Haupt-Checkout (dasselbe Prüfskript, Datenbankaufrufe über eine kleine Brücke an better-sqlite3 weitergereicht). Angenommen u. a.: ganztägig + 1 Tag, Zeitpunkt + 0 Minuten, 999 Stunden, 365 Tage, Fälligkeit mit `due_remind_changed_at` ohne Erinnerung, gemeinsames Entfernen von Fälligkeit und Erinnerung in einem `UPDATE`, Zustellung `cancelled`, `retry` mit `next_attempt_at`, Übergang `retry` → `claimed` mit `attempts + 1` und `next_attempt_at = NULL`. Abgelehnt u. a.: Erinnerung ohne Fälligkeit, an Überschrift, 366 Tage, 0 Stunden, 0 Tage, 1000 Minuten, negativ, Kommazahl, nicht numerischer Text, Einheit `weeks`, Einheit ohne Wert und umgekehrt, Erinnerung ohne `due_remind_changed_at`, `due_remind_changed_at` ohne Fälligkeit, Fälligkeit entfernen bei stehender Erinnerung; **Zone:** Erinnerung ohne `remind_tz`, `remind_tz` ohne Erinnerung, Erinnerung entfernen bei stehender `remind_tz`, leere Zone, 65 Zeichen, Leerzeichen, Punkt (angenommen: Europe/Berlin, `Etc/GMT+5`, 64 Zeichen, Entfernen von Fälligkeit, Erinnerung und Zone in einem `UPDATE`); persönlich ohne Zone, leere Zone, 65 Zeichen, Leerzeichen, 0/366 Tage, Kommazahl, unbekannter Eintrag/Benutzer (Fremdschlüssel), Doppelanlage; Abo mit `http://`, kurzem `p256dh`/`auth`, 1025 Zeichen, `endpoint_hash` nicht 64 Zeichen, unbekannter Sitzung, doppeltem Endpunkt; Zustellung `shared` mit Benutzer, `personal` ohne Benutzer, unbekannter Status, dieselbe Gelegenheit zweimal je Gerät, `retry` ohne `next_attempt_at`, `sent` mit `next_attempt_at`, `attempts` 0 bzw. 4; zweite VAPID-Zeile, kurzer privater Schlüssel. Die Abfrage fälliger Wiederholungen (`status = 'retry' AND next_attempt_at <= ?`) findet genau die fällige Zeile und nutzt laut `EXPLAIN QUERY PLAN` auf beiden Versionen den Teilindex `reminder_deliveries_retry_due`. Befunde: numerischer Text `'5'` wird wegen `INTEGER`-Affinität als Zahl 5 gespeichert und daher angenommen (unkritisch, der Schreibpfad prüft den Typ vorher per Schema); die Zonen-`CHECK`s prüfen wie bei `due_tz` nur Typ, Zeichensatz und Länge (eine Zone `'5'` wird angenommen), ob die Zone existiert, prüft allein der Schreibpfad (`isValidTimeZone`).

**Nicht geprüft:** echte Zustellung auf Android Chrome/Vivaldi/iOS, FCM-Annahme unseres VAPID-Headers, echte Endpunkt-Pfadformen der Push-Dienste (Tabelle in Abschnitt 5 aus Dokumentation), Verhalten der installierten WebAPK bei geschlossener App, Doze-Verzögerungen, Push über die private CA-Origin (die PWA ist dort installiert und der Service Worker läuft; Push selbst ist unabhängig vom Zertifikat der Origin, aber unbestätigt).

**Geplant (Umsetzungs-PR), je Schicht:**

- **Contracts (Unit):** Schemabeispiele positiv/negativ (`remind` ohne `due`, an Überschrift, 0 Stunden, 366 Tage, 1000 Minuten, Kommazahl, **`remind` ohne `zone` → abgelehnt**, `zone` mit unerlaubtem Zeichen oder 65 Zeichen → abgelehnt, unbekanntes Zusatzfeld); `remindsEqual` (auch Zonenunterschied = ungleich); `itemExtrasOf` mit `remind` samt `zone`; `reminderFireAt` mit allen Fällen oben, insbesondere **`at = 2026-10-25T01:30Z` (zweites 02:30, MEZ) mit 0 Minuten → `01:30Z`, 30 Minuten → `01:00Z`, 1 Stunde → `00:30Z`** (keine Verschiebung auf das erste 02:30), plus Kalendertag mit Gerätezone (`America/Los_Angeles` → `2026-11-20T17:00:00Z`; bei `{ at, zone }` bleibt `remind.zone` ohne Wirkung), `Asia/Kolkata`, `Australia/Sydney` (südliche Sommerzeit), Bereichsgrenze 2000; `isAllowedPushEndpoint` (erlaubte Hosts exakt, `foo.fcm.googleapis.com`, `push.services.mozilla.com`, `x.web.push.apple.com` → abgelehnt; `a.b.notify.windows.com` → abgelehnt; `fcm.googleapis.com.evil.example`, `evilfcm.googleapis.com`, falsche Pfadform, Query bei FCM, Port 8443, `http:`, Zugangsdaten, IP-Literal, IDN/Punycode, Großschreibung, nachgestellter Punkt, > 1024 Zeichen); Suite unter `TZ=Europe/Berlin` und `TZ=UTC`.
- **Krypto (Unit):** RFC-8291-Vektor (Anhang A, alle Zwischenwerte und Nachricht), Roundtrip mit zufälligen Schlüsseln, Grenze 4096 Byte, ungültiger `p256dh` (kein Kurvenpunkt) → abgelehnt; VAPID-JWT Aufbau (`aud` = Origin, `exp` ≤ 12 h, `sub`), Header exakt `vapid t=<JWT>, k=<publicKey>` und passend zur Relay-Regex, Verifikation, Cache je `aud`; Topic = 32 Zeichen base64url, stabil je Eintrag, abhängig vom Schlüssel.
- **API (echte temporäre SQLite + Fastify.inject):** Migrationstest auf befüllter Schema-7-Datei; `remind` samt `zone` setzen/ändern/entfernen über klassische, Phase-2- und Agentenroute (unbekannte Zone → `400`, Zonenwechsel ändert `due_remind_changed_at`); `remind` ohne `due` → `400` ohne Receipt und ohne Teilmutation auf allen drei Routen; `due` entfernen ohne `remind` mitzusenden entfernt beides; Löschen/Undo erhält; `409` bei veralteter Precondition; `check`-Token mit geändertem/fehlendem `remind` → `403`; `due_remind_changed_at` ändert sich nur bei Wertänderung. Persönliche Routen: `zone` Pflicht und zurückgegeben, nur eigene Zeilen (zweites Mitglied sieht nichts, auch nicht per Agentenroute), Nichtmitglied `403`, ohne Fälligkeit `400`, idempotentes `PUT`/`DELETE`, CSRF/Origin-Ablehnung, Aufräumen bei Verlassen/Entfernen/Stream-Löschen in derselben Transaktion, „ruht“ nach Entfernen der Fälligkeit, Grenze 1000. Abo-Routen: CSRF, Allowlist, Upsert mit Kontowechsel bei gleichen Schlüsseln (neue `id`), **`409` bei gleichem Endpunkt mit anderen Schlüsseln unter anderem Konto (Zeile unverändert)**, Logout löscht Abos der Sitzung, Grenze 10, Test-Push.
- **Planer (injizierte Fake-Uhr und Fake-Scheduler, Fake-Relay, keine Sleeps):** pünktlich innerhalb eines Takts; nie für abgehakt/gelöscht/gelöschten Stream/ruhend; Neustart mitten im Fenster sendet nicht doppelt; Nachholen bei 59 min Verspätung, Verwerfen bei 61 min; `TTL` immer ganzzahlig: 3600 bei pünktlich, 3599 bei 0,4 s Verspätung, 600 bei 50 min, 60 bei 59,5 min; Zeitpunkt beim Speichern schon vorbei → nichts; Änderung von Fälligkeit oder Spanne plant neu; Empfänger = aktuelle Mitglieder; entferntes Mitglied bekommt nichts; persönliche nur an Besitzer; `404`/`410` löscht Abo; `not_sent` und `rejected` 429/5xx → `retry` mit `next_attempt_at`, Abholung durch einen späteren Takt, höchstens drei Versuche im Fenster, `Retry-After` beachtet; 3xx und andere 4xx → `failed` ohne Wiederholung, nach dreimal hintereinander Abo gelöscht; Relay-Antwort ≠ 200 und Relay-Ablehnung ohne Status → `failed` ohne Wiederholung, `failure_count` unverändert (dreimal hintereinander → Abo bleibt); `unknown` und API→Relay-Zeitüberschreitung (15 s auf der Fake-Uhr) → keine Wiederholung; **Logout, Sitzungswiderruf, Entfernen aus dem Stream (auch bei gemeinsamer Erinnerung), Abhaken oder Umhängen des Abos zwischen gescheitertem erstem Versuch und Wiederholung → nichts gesendet (Fake-Relay zählt genau einen Aufruf), Zeile `cancelled`**; jeder Versuch verschlüsselt neu (unterschiedlicher Einmalschlüssel, aktueller Text); keine Netz- oder Kryptoarbeit unter `BEGIN IMMEDIATE` (Test mit blockierendem Relay und parallelem Schreibzugriff). **Benchmark (kein CI-Gate):** 10 000 Erinnerungen je Takt auf dem Pi, Ziel < 200 ms, Ergebnis im PR.
- **Relay:** nur erlaubte Hosts und Pfadformen (gleiche Fälle wie Contracts), `Authorization` ohne passendes Format → `rejected` ohne Status, DNS auf private Adresse → abgelehnt, 3xx → `rejected` mit Status und **nicht verfolgt**, Timeout nach dem Senden → `unknown`, volle Warteschlange und Verbindungsfehler → `not_sent`, Größe, keine freien Header; Allowlist-/Adressprüfungs-Lockerung nur über injizierte Abhängigkeit (Test, dass keine Umgebungsvariable sie ändert); Log-Test: weder Endpunktpfad noch JWT noch Körper im Log; Erreichbarkeit nur über das Netz `push` (Compose-Prüfung: `push` ist `internal` und hat genau `api` und `push-relay`). End-to-End-Test: API → Relay → lokaler Test-Push-Dienst (über injizierte Test-Allowlist) entschlüsselt die Nutzlast mit dem Abo-Schlüssel und prüft Inhalt, Header, Kürzung.
- **Web (Unit mit gemocktem `SwPush`, je `TZ=Europe/Berlin` und `TZ=UTC`):** Kontomenü-Zustände a–e, Berechtigungsabfrage nur im Klick, Neu-Anmeldung beim Start, abweichender `publicKey` → ab- und neu anmelden, `409` → neu abonnieren, Logout ruft `remove` und `unsubscribe`; Dialog: deaktiviert ohne Fälligkeit, Vorschau des Zeitpunkts, Hinweis bei vergangenem Zeitpunkt, Hinweis bei nicht abonniertem Gerät, privater/geteilter Stream (eine bzw. zwei Zeilen), Speicherreihenfolge `edit` → persönlich, Teilfehler hält Dialog offen, unverändertes Speichern sendet `remind` byte-gleich; Composer, Teilen-Menü und Texterkennung erzeugen nie `remind`; Haken (online und Warteschlange) erhält `remind`; Glocke und `sr-only`; `notificationClicks` springt nur im sichtbaren, fokussierten Fenster (zweites, verborgenes Fenster bleibt stehen), Startparameter springen zum Eintrag, Entwurf bleibt erhalten; absolute oder fremde URLs und IDs im falschen Format werden ignoriert.
- **E2E (Playwright):** Dialog und Glocke bei 320/390/1200 px, Hell/Dunkel; `e2e-real`: zwei Konten im geteilten Stream – gemeinsame Erinnerung für beide sichtbar, persönliche nur für die Besitzerin (auch nicht in Netzwerkantworten des anderen Kontos).
- **MCP:** setzen/ändern/entfernen gemeinsam und persönlich, Erhalt bei `set_checked`/Textänderung mit `read`, Pflichtangabe ohne `read`, `clearDue` entfernt `remind`, Ausgabeformat; Rückwärtskompatibilität gegen API aus dem Basis-`main`.
- **Gerät (Hard Gate, nicht durch Emulation ersetzbar), nach dem Ausrollen:** Android Chrome, installierte PWA, **App geschlossen** (aus den letzten Apps entfernt), Bildschirm aus: Testbenachrichtigung; Erinnerung „5 Minuten vorher“ zu einer Fälligkeit in 10 min kommt **±1 min** pünktlich; Tippen öffnet den richtigen Stream und Eintrag; ganztägige Fälligkeit mit „0 Minuten“ kommt um 09:00 (Gerätezone); abgehakter Eintrag → keine Benachrichtigung; Abmelden → keine Benachrichtigung mehr. Vivaldi und iPhone werden mitgeprüft, wenn verfügbar, Ergebnis dokumentiert (kein Abnahmekriterium).
- **Review:** unabhängiger Review des Umsetzungs-PR (Spezifikationstreue, dann Sicherheit: SSRF, Kontentrennung, Logs, Nebenläufigkeit).

## Umsetzungshinweise (offene technische Punkte)

1. **Schemanummer:** ADR-31 (Bilder) beanspruchte ebenfalls Schema 8 und wurde zuerst gemergt; dieser ADR ist Schema 9 (Abschnitt 8, Nachtrag „ADR-31 kam zuerst“).
2. **VAPID `sub`:** Apple verlangt `mailto:` oder `https:`. Vorschlag: `DREAM_STREAM_APPLICATION_ORIGIN` (verrät den privaten Hostnamen an die Push-Dienste) oder eine neutrale optionale Variable `DREAM_STREAM_PUSH_CONTACT` (`mailto:`). Entscheidung bei Umsetzung; kein Ops-Pflichtschritt, wenn die Origin genommen wird.
3. **Vivaldi Android:** unbekannt, ob Push überhaupt zugestellt wird und über welchen Host; ein abweichender Host wird zunächst mit klarer Meldung abgelehnt und nur per PR in die Allowlist aufgenommen.
4. **Pfadformen der Allowlist:** aus Dokumentation abgeleitet; der Umsetzungs-PR bestätigt sie mit echten Abos und passt sie bei Bedarf an, bevor der Gerätetest läuft.
5. **Template-Deploy vor dem Image:** Wird die Vorlage vor dem Merge ausgerollt, läuft `push-relay` kurz mit dem alten Image ohne `push-relay-server.js` (Neustartschleife, harmlos, aber laut). Alternativen: Relay-Skript in einem vorgezogenen migrationsfreien PR ausliefern oder Template-Deploy und Merge direkt nacheinander.
6. **Recht für persönliche Erinnerungen per Agent:** festgelegt auf `edit` (Abschnitt 3); `check` würde genügen, weil keine geteilten Inhalte berührt werden – Änderung nur per Nachtrag.
7. **Verspätete Erinnerung nach „nicht erledigt“/Undo** innerhalb der Stunde (Abschnitt 4) ist gewollt; alternativ würde Abhaken/Undo `due_remind_changed_at` mitsetzen.

## Nachtrag 20.11.2026 (Umsetzung, Review)

- **Persönliche Erinnerungen nicht im Lesecache (Abweichung von Abschnitt 7):** Abschnitt 7 sah vor, persönliche Erinnerungen je Konto im Lesecache (ADR-24) mitzuspeichern. Die Umsetzung hält sie bewusst nur im Speicher der laufenden Sitzung: Sie sind private Daten genau eines Kontos, und ein zusätzlicher Speicherort im Browser vergrößert die Fläche, die bei Logout und Kontowechsel sicher gelöscht werden muss. Folge: **Offline wird die Glocke einer persönlichen Erinnerung nicht angezeigt**; die gemeinsame Erinnerung (`content.remind`) steckt im Eintragsinhalt und erscheint offline wie bisher. Die Benachrichtigung selbst ist davon unabhängig (Server-Planer). Ändern ist offline ohnehin gesperrt; die Warteschlange enthält weiterhin nie Erinnerungen. Eine spätere Aufnahme in den Lesecache braucht einen eigenen Nachtrag mit Löschnachweis bei Logout/Kontowechsel.
- **Präzisierungen aus dem Review (ohne Änderung der Entscheidung):** Die Prüfung vor jedem Versuch (Abschnitt 4) läuft zusätzlich unmittelbar vor dem Verschlüsseln jedes einzelnen Versuchs (auch für Zustellungen, die in der Sendewarteschlange auf einen freien Platz warten) und verwirft jeden Versuch, dessen `fire_at` 60 Minuten oder länger zurückliegt (`cancelled`, auch nach Ausfallzeit). Die Verdrängung bei mehr als 10 Abos (Abschnitt 5) trifft nie das gerade angemeldete Gerät; verdrängt werden zuerst Geräte ohne Erfolg (älteste zuerst), sonst das mit dem ältesten letzten Erfolg. Die 10 s des Relays (Abschnitt 6) zählen ab Eingang der Anfrage, einschließlich Warteschlange und Lesen des Antwortkörpers.

## Referenzen

- Issue [#262](https://github.com/Schnielz/dream-stream-list/issues/262); Vorbild [#125](https://github.com/Schnielz/dream-stream-list/issues/125) (Fälligkeit), [#202](https://github.com/Schnielz/dream-stream-list/issues/202) (Preis), [#232](https://github.com/Schnielz/dream-stream-list/issues/232) (Opt-in-Leseroute)
- [ADR-01](ADR-01-modular-monolith.md), [ADR-02](ADR-02-sqlite-wal.md), [ADR-12](ADR-12-cookie-auth-security.md), [ADR-14](ADR-14-manual-backup-restore-epoch.md), [ADR-18](ADR-18-online-mutation-results.md), [ADR-22](ADR-22-automatic-main-promotion.md), [ADR-24](ADR-24-minimal-offline-outbox.md), [ADR-25](ADR-25-link-preview.md), [ADR-28](ADR-28-agent-tokens-mcp.md), [ADR-30](ADR-30-stream-sharing.md), [ADR-31](ADR-31-entry-images.md), [ADR-32](ADR-32-entry-due-date.md), [Onlinevertrag](../ONLINE-MUTATIONS.md), [BACKUP](../operations/BACKUP.md), [POST-MVP-FEATURES](../POST-MVP-FEATURES.md) LATER-05
- RFC 8030 (Generic Event Delivery Using HTTP Push), RFC 8188 (Encrypted Content-Encoding for HTTP), RFC 8291 (Message Encryption for Web Push), RFC 8292 (VAPID); W3C Push API, WHATWG Notifications API; Angular `@angular/service-worker` 22.2.3 (`SwPush`, `ngsw-worker.js`)
- Code: `packages/contracts/src/due.ts`, `packages/contracts/src/index.ts`, `apps/api/src/storage/index.ts`, `apps/api/src/storage/online.ts`, `apps/api/src/storage/agent-writes.ts`, `apps/api/src/storage/sharing.ts`, `apps/api/src/agent-routes.ts`, `apps/api/src/server-bootstrap.ts`, `apps/api/src/link-preview/address-policy.ts`, `apps/api/src/link-preview/safe-fetch.ts`, `apps/web/src/app/app.config.ts`, `apps/web/ngsw-config.json`, `apps/web/src/app/stream-nav.ts`, `apps/web/src/app/share-target.ts`, `apps/web/src/app/session-state.ts`, `apps/web/src/app/outbox.ts`, `packages/mcp-server/src/tools.ts`, `packages/mcp-server/src/write-flow.ts`, `ops/compose.production.yaml`, `scripts/backup_snapshot.py`

## Nachtrag 20.11.2026: ADR-31 kam zuerst (Schema 9)

ADR-31 Phase 1 (Bilder, #267/#269, `2128a7a`) wurde vor diesem ADR auf `main` gemergt und belegt **Schema 8** (`migrationEight`, Name `entry-images`, Tabelle `entry_images`). Nach Abschnitt 8 („Kollision mit ADR-31“, Fall „ADR-31 wird zuerst gemergt“) ist die Erinnerungsmigration deshalb **Schema 9**; der Inhalt (Spalten, Tabellen, `CHECK`s, ein `exec`) bleibt unverändert.

- **Code:** `migrationNine` (Name `entry-reminders`, Version 9) läuft in `DEFAULT_MIGRATIONS` nach `migrationEight`; `StorageTable` kennt beide Tabellengruppen. Alle Asserts der neuesten Version in `apps/api/test/` stehen auf 9; künstliche unbekannte Versionen leiten sich aus `DEFAULT_MIGRATIONS.length + 1` ab.
- **Migrationstests** (`entry-reminder-migration.test.ts`): befüllte Schema-7-Datei (Preise, beide `due`-Formen, Überschrift, gelöschter Eintrag, Receipts, Agenten-Token, geteilter Stream) über 8 nach 9 – alle Zeilen unverändert, neue Spalten `NULL`, `integrity_check`/`foreign_key_check` sauber; zusätzlich eine Schema-8-Datei **mit `entry_images`-Zeilen** (alle vier Zustände) nach 9 – Bildzeilen und Bildindex unverändert. Der Bild-Migrationstest prüft 7 → 8 weiter isoliert.
- **Backup:** `scripts/backup_snapshot.py` Versionstupel 1–9, Namenstupel bis `'Nine'`; `scripts/test_backup_snapshot.py` mit „Schema 8 akzeptiert“ (Bilder), „Schema 9 akzeptiert“ (Erinnerungen samt Bildzeile) und Ablehnungstest auf 10; [BACKUP.md](../operations/BACKUP.md) „Migrationen 1–9“, VAPID-Hinweis ab Schema 9, Pi-Checkout-Prüfung auf `'Nine'`.
- **Compose:** `media` (ADR-31) und `push-relay` (Abschnitt 9) bestehen nebeneinander; `api` hängt an `application`, `media-internal` und `push`, weiterhin an keinem Egress- oder NAS-Netz. Beide Dienste nutzen intern Port 3002 in je eigenem Container (kein Konflikt).
- **ADR-31** erhält einen Nachtrag zu seiner Konsumentenliste (Schema 9 folgt). Abschnitte 1–9 nennen die Nummer jetzt 9; die übrigen Festlegungen gelten unverändert.
