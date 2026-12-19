# ADR-39 – Mehrsprachige Oberfläche (Deutsch/Englisch) mit Kontosprache

**Status:** Accepted (2026-12-18) – Anforderung von Nils am 18.12.2026 („introduce i18n, translate into English, choose initially from browser locale, English default fallback, selectable in preferences, saved in the user profile in the backend, implement autonomously“). Technische Ausgestaltung durch den Orchestrator ([#352](https://github.com/Schnielz/dream-stream-list/issues/352)); Review vor Merge. Produktivmigration (Schema 14) erst mit Nils' Release-Go.  
**Datum:** 2026-12-18  
**Entscheidungsgrundlage:** [#352](https://github.com/Schnielz/dream-stream-list/issues/352); Basis `origin/develop` 481eb38 (Schema 13).  
**Supersedes / Superseded by:** keine. Ergänzt [ADR-36](ADR-36-stream-folders.md)/[ADR-38](ADR-38-stream-icons.md) (Muster eigene Route statt Erweiterung strikter Antworten), [ADR-33](ADR-33-entry-reminders-web-push.md) (Push-Texte), [ADR-17](ADR-17-online-first-v1.md) (online first).

## Kontext

Die Oberfläche ist durchgehend deutsch, Texte stehen direkt in Templates und TypeScript (Angular 22, Standalone, Signals, OnPush). Serverseitig erzeugte Texte gibt es nur in Push-Benachrichtigungen (`apps/api/src/push/payload.ts`) und in den Anzeigefunktionen der Verträge (`packages/contracts/src/reminder.ts`, `due.ts`, `price.ts`). Die README ist seit #348 englisch, ihre Screenshots zeigen aber die deutsche Oberfläche.

Nachgewiesene Grenzen:

- `GET /v1/session` und alle Agent-/MCP-Antworten sind strikt (`additionalProperties: false`), auch im MCP-Client; jedes neue Feld bricht ältere MCP-Builds.
- Mock- und Real-E2E sowie Web-Unit-Specs prüfen deutsche Texte; Playwright-Chromium und jsdom melden standardmäßig `en-US`.
- Backup auf dem Pi lehnt unbekannte Schemaversionen ab (Release-Hinweis nötig).

## Entscheidung

### 1. Sprachen und Auswahl

- Unterstützt: `de`, `en` (`SUPPORTED_LANGUAGES` in `packages/contracts`). Fallback ist `en`.
- Wirksame Sprache, in dieser Reihenfolge: gespeicherte Kontosprache → zuletzt auf diesem Gerät genutzte Sprache (`safeStorage`, nur für die Zeit vor Anmeldung/Antwort des Servers und offline) → erste unterstützte Sprache aus `navigator.languages` (Primärsubtag, `de-AT` → `de`) → `en`.
- Ist die Kontosprache `NULL` (jedes Konto vor dem ersten Start nach dem Update), speichert der Client nach dem Laden einmal die ermittelte Sprache (`PUT`). Danach ist die Wahl ausdrücklich und folgt nicht mehr dem Browser.
- Einstellungen: Abschnitt „Sprache“/„Language“ mit „Deutsch“ und „English“ (Sprachnamen immer in ihrer eigenen Sprache), Radiogruppe wie „Darstellung“. Wechsel wirkt sofort ohne Neuladen; `document.documentElement.lang` folgt.
- Speichern scheitert → gewählte Sprache bleibt lokal wirksam, kurzer Fehlerhinweis in der gewählten Sprache, kein Erfolgshinweis.

### 2. Daten (Migration 14, additiv)

```sql
ALTER TABLE users ADD COLUMN language TEXT CHECK (language IS NULL OR language IN ('de','en'));
```

Alle Konten (bestehende und neue) starten mit `NULL`: Beim nächsten Start bestimmt die Browsersprache (Fallback Englisch) die Sprache, der Client speichert sie einmal; danach ändert sie nur die Einstellung (Klarstellung Nils, 19.12.2026).

### 3. API (Cookie-Session, eigene Route, `SessionResponse` unverändert)

| Route                                            | Antwort                                  |
| ------------------------------------------------ | ---------------------------------------- |
| `GET /v1/preferences`                            | `200 { language: 'de' \| 'en' \| null }` |
| `PUT /v1/preferences` `{ language: 'de'\|'en' }` | `200 { language }`                       |

- Kontoeigene Daten, nur der Inhaber schreibt: idempotentes `PUT` ohne Revision, letzter Schreiber gewinnt. Ohne Sitzung `401`, ungültiger Wert `400`, CSRF/Origin wie alle App-Routen. Agent-Token sehen die Route nicht.
- Der Client lädt die Präferenz nach bestätigter Sitzung und bei Rückkehr in die App nicht erneut (andere Geräte übernehmen eine Änderung beim nächsten Start/Login).

### 4. Web

- Laufzeitkatalog ohne neue Abhängigkeit: `I18n`-Service (`providedIn: 'root'`) mit `language`-Signal und `t(key, params?)`; Templates lesen `i18n.t('…')`, OnPush reagiert über das Signal. Kataloge je Bereich unter `apps/web/src/app/i18n/`, Deutsch definiert die Schlüssel, Englisch ist per Typ `Record<keyof typeof de, string>` vollständig erzwungen. Platzhalter `{name}`; Pluralformen über eigene Schlüssel (`…One`/`…Other`).
- Datum/Preis/Erinnerungsspannen über die Vertragsfunktionen mit Sprachparameter (§5).
- Emoji-Auswahl: Oberfläche (`emoji-picker-element/i18n/<lang>`) und Daten (selbst gehostet, `emoji-picker-element-data/<lang>`) folgen der Sprache.
- Tests: Web-Unit-Specs und beide Playwright-Konfigurationen laufen standardmäßig deutsch (`locale: 'de-DE'`, Testsetup), damit bestehende Prüfungen unverändert bleiben; Englisch wird in eigenen Specs geprüft.

### 5. Verträge und Push

- Anzeigefunktionen (`formatDueDate*`, `formatRemind*`, `formatFireAt`, `formatDueForZone`, `formatPrice*`) erhalten einen optionalen Parameter `language` (Standard `de`, bestehende Aufrufer unverändert). Englisch: Tag-Monat-Reihenfolge wie `en-GB`, 24-Stunden-Zeit („Fri 20 Nov, 14:30“, „€12.50“).
- Push-Erinnerungen und Testbenachrichtigung nutzen die Kontosprache des Empfängers, `NULL` → `en`.

### Nicht-Ziele

- Erkennung englischer Fälligkeiten/Preise im Eintragstext (`extractDue`, `detectPrice`) – Folgeissue; die deutsche Erkennung bleibt in beiden Sprachen aktiv.
- Übersetzung von Dokumentation, Code-Kommentaren, MCP-Server-Texten, Web-App-Manifest.

## Alternativen

- **`@angular/localize`:** ein Build je Sprache, Sprachwahl über Pfad/Server; kein Umschalten zur Laufzeit, doppelte Service-Worker-Assets und Docker-/nginx-Anpassung. Verworfen.
- **ngx-translate/Transloco:** neue Abhängigkeit für eine Funktion, die ein Signal und ein typisiertes Objekt abdecken; keine Typprüfung auf vollständige Kataloge ohne Zusatzwerkzeug. Verworfen.
- **Sprache nur im Gerät:** widerspricht der Anforderung „im Benutzerprofil“ und erlaubt keine Push-Texte in der Nutzersprache.
- **Feld in `SessionResponse`:** bricht MCP-Clients (strikte Schemas). Verworfen zugunsten eigener Route.
- **Zusätzliche Option „Automatisch (Browser)“:** erfordert serverseitig eine Push-Sprache ohne Kenntnis des Browsers. Verworfen; der Browser bestimmt nur die erste Wahl.

## Konsequenzen

- Jeder neue UI-Text braucht Einträge in beiden Katalogen (Typprüfung erzwingt Englisch).
- Schema 14: Rollback der App auf Schema 13 erfordert Restore; Backup-Checkout auf dem Pi nach dem Release aktualisieren.
- Keine MCP-/Agent-Änderung, `dsl-mcp-runtime` muss nicht neu gebaut werden.
- Beide Kataloge liegen im Startpaket (synchrones `t()`, Umschalten ohne Nachladen): Initial-Bundle ≈ 1,01 MB roh / ≈ 224 kB übertragen. Harte Budgetgrenze in `apps/web/angular.json` von 1 MB auf 1,05 MB angehoben. Nachladen des inaktiven Katalogs ist eine spätere Option, falls weitere Sprachen dazukommen.
- Datumsfelder im Bearbeitungsdialog bleiben im deutschen Eingabeformat (`22.03.2027`), weil die Erkennung nur deutsche Formate versteht ([#353](https://github.com/Schnielz/dream-stream-list/issues/353)). Angezeigte Daten folgen der Sprache (Englisch: `dd/MM/yyyy`, en-GB).
- Backup-Prüfung (`scripts/backup_snapshot.py`) akzeptiert Schema 14 und vergleicht es mit Migration 14; der Checkout auf dem Pi muss mit dem Release aktualisiert werden.

## Verifikation

Noch auszuführen (PR-CI und Review):

- Migrationstest: bestehende und neue Konten `NULL`, ungültiger Wert per CHECK abgelehnt.
- API-Tests: `GET`/`PUT` inkl. `401`, `400`, CSRF, Idempotenz, Kontentrennung.
- Unit: Sprachauflösung (Konto/Gerät/Browser/Fallback), Katalogvollständigkeit, Vertragsformate je Sprache, Push-Payload je Sprache.
- E2E: Browser `en-US` → englisch; `fr-FR` → englisch; Umschalten in den Einstellungen wirkt sofort und übersteht Neuladen; deutsche Suiten unverändert grün.

## Referenzen

[#352](https://github.com/Schnielz/dream-stream-list/issues/352), [ADR-17](ADR-17-online-first-v1.md), [ADR-33](ADR-33-entry-reminders-web-push.md), [ADR-36](ADR-36-stream-folders.md), [ADR-38](ADR-38-stream-icons.md).
