# Taskbrief: Minimales Offline (#137)

Entscheidung und Begründung: [ADR-24](adr/ADR-24-minimal-offline-outbox.md) (Accepted, 10. November 2026). Die Fragen unten hat Nils alle wie empfohlen entschieden.

## Ziel

Die App ist unterwegs ohne Netz nutzbar: geladene Listen ansehen, Einträge anlegen und abhaken. Beim Wiederverbinden kommt alles genau einmal an; Konflikte sind sichtbar, nichts verschwindet still.

## Nicht-Ziele

Offline bearbeiten, löschen, sortieren, Undo, Streamverwaltung; Mehrgeräte-Merge; Senden bei geschlossener App; Server- oder Vertragsänderungen.

## Phasen

| Phase | Inhalt                                                                                                                                             | Pfade (voraussichtlich)                                                                                                                             |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Manifest, Icons, `@angular/service-worker` (nur App-Hülle), Lesecache je Konto, Anzeige „Offline – Stand von …“                                    | `apps/web/src/manifest.webmanifest`, `apps/web/ngsw-config.json`, `apps/web/angular.json`, `apps/web/src/app/offline-cache.ts`, `docker/nginx.conf` |
| 2     | Warteschlange `create`/`check`, Sender mit Resolve/Rebase, unklare Online-Writes, Konflikt-Hinweise, Logout/Kontowechsel, Doku-Updates laut ADR-24 | `apps/web/src/app/outbox.ts`, `session-state.ts`, `stream-editor.*`, `app.*`                                                                        |

## Abnahmekriterien

1. Installierbar auf dem Galaxy S25 (Vivaldi); startet im Flugmodus und zeigt die zuletzt geladenen Streams mit Standzeit.
2. `/v1/*` wird nie vom Service Worker beantwortet oder gespeichert.
3. Offline angelegte Einträge und Haken sind sofort sichtbar und als „wartet“ markiert; sie überstehen Schließen und Neustart der App.
4. Nach dem Wiederverbinden: jede Änderung genau einmal auf dem Server, in Erfassungsreihenfolge gesendet (auch wenn online weiter erfasst wird); keine Duplikate auch bei abgebrochener Antwort oder App-Abbruch beim Senden.
5. Ein Haken auf einen inzwischen geänderten oder gelöschten Eintrag wird nicht angewendet, sondern als Hinweis „Nicht übernommen“ angezeigt.
6. Bearbeiten, Löschen, Sortieren, Undo und Streamverwaltung sind offline gesperrt und nutzen online unverändert den frischen Token.
7. Logout warnt bei wartenden Änderungen und löscht danach Cache und Warteschlange sofort lokal; eine abgelaufene Sitzung (401) löscht nichts; ein anderes Konto sieht nie Daten des vorherigen.
8. Ein unklarer Online-Write (Neuanlage/Haken) sperrt den Stream nicht mehr, sondern wird später geklärt.
9. Eine bereits gesendete, noch ungeklärte Änderung lässt sich nicht verwerfen oder ändern.
10. Ein CSRF-/Rechtefehler markiert keine Änderung als „nicht übernommen“; nur ein nachweislich gelöschter Stream oder ein abgelehnter Inhalt.

## Risiken

- Rebase-Logik ist die heikelste Stelle (Duplikate, Lost Update) → echte RED/GREEN-Tests und Real-E2E mit SQLite.
- Service-Worker-Caching alter Versionen → `no-cache`-Header, Update-Hinweis, E2E für Versionswechsel.
- IndexedDB-Schemawechsel in späteren Versionen → Datenbankversion, unbekannte Daten nie senden.
- Gerätespezifisches Verhalten (Vivaldi, Gboard, Flugmodus vs. VPN aus) → nur am echten Telefon belegbar.

## Checks

Fokussierte Vitest- und Playwright-Tests je Phase, `npm run test:e2e:real`, am Ende `npm run check`. Unabhängiges Review je Phase (`dsl-independent-review`, `dsl-sync-failure-tests` für Phase 2). Gerätetest durch Nils.

## Entscheidungen von Nils (10. November 2026, jeweils „wie empfohlen“)

1. Eintragstexte dürfen unverschlüsselt im Browser des Telefons gespeichert werden; Logout löscht sie.
2. Offline angelegte Einträge werden automatisch auf den aktuellen Stand gesetzt und angehängt.
3. Unklare Online-Writes (Neuanlage, Haken) wandern in die Warteschlange und werden später geklärt.
4. Alle eigenen Streams werden für offline vorgeladen (höchstens 20).
5. Login mit anderem Konto, während Änderungen des vorherigen warten: nach Rückfrage verwerfen.
