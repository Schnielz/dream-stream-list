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

## Umsetzung Phase 2 (Stand 10.11.2026)

- `outbox.ts`: dauerhafte Warteschlange in IndexedDB (`outbox`, `notices`, DB-Version 2), Sender unter Web Lock, ein Sender je Gerät.
- Reihenfolge je Eintrag: offene `operationId` zuerst per Resolve klären (gleicher Stream); bei `cancelled` frisch lesen, neue `operationId` erst speichern, dann senden. 409 → bis zu 3 Mal neu lesen, danach Pause ohne Konflikthinweis.
- Haken: nur wenn Text und alter Haken unverändert sind; sonst Hinweis „Nicht übernommen“. Bereits im Zielzustand → erledigt ohne Write.
- 401 → Senden pausiert, „Anmelden, um … zu senden“. 403 → frische Streamliste entscheidet: Stream weg/kein Schreibrecht → Hinweise; sonst (CSRF) Pause ohne Hinweis.
- Warteschlangenmodus, solange offline, eine Cache-Ansicht aktiv ist oder Änderungen warten: Neuanlagen und Haken laufen dann immer über die Warteschlange (Erfassungsreihenfolge).
- Unklarer Online-Write (Neuanlage, Haken) wandert mit seiner `operationId` in die Warteschlange statt den Stream zu sperren.
- Alle Statuswechsel eines Eintrags in der Warteschlange sind atomar (Compare-and-swap in IndexedDB): Verwerfen oder Ändern greift nur, solange er nie gesendet wurde; der Sender sendet nur einen unveränderten, noch wartenden Eintrag. Während eines Sendelaufs erfasste Einträge gehen im selben Lauf mit; hält ein anderer Tab die Sperre, folgt nach 5 s ein neuer Versuch.
- Abweichung von der ADR-Tabelle: 413 gilt wie 400 als „nichts geschrieben“ (Fastify-`bodyLimit` lehnt vor jedem Schreiben ab) und wird als „Nicht übernommen“ mit „Erneut hinzufügen“ angezeigt. Einträge mit offenem Ausgang bekommen bei Rechteverlust keinen „Erneut hinzufügen“-Knopf (Duplikatgefahr).
- Einträge in unbekanntem Format (neuere App-Version) werden nie gesendet; spätere Einträge laufen trotzdem.
- 401 beim Senden: zurück zur Anmeldung mit Hinweis, Warteschlange bleibt gespeichert und wird nach Anmeldung mit demselben Konto gesendet; kein automatischer Wiederholversuch.
- Logout fragt bei wartenden Änderungen (gezählt im Gerätespeicher, nicht in der Anzeige); Anmeldung mit anderem Konto fragt, bevor fremde wartende Änderungen verworfen werden (Ablehnen meldet ab und behält sie).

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
- „Aktuellen Stand laden“ prüft zusätzlich auf eine neue App-Version (#207, `app-update.ts`): `SwUpdate.checkForUpdate()` läuft parallel zum Laden der Einträge und verändert dessen Ergebnis nie; ohne aktiven Service Worker entfällt die Prüfung, eine fehlgeschlagene Prüfung bleibt still. Das Ergebnis erscheint nach dem Laden als Hinweis im Snackbar-/Statuspfad („Neue Version geladen“ bzw. „App ist aktuell“). Die neue Version wirkt per Seiten-Neuladen; automatisch nur, wenn nichts verloren gehen kann (Outbox leer, kein Speichern/unklarer Write, kein Entwurf/Review, kein offener Dialog, kein Rückgängig-Fenster), sonst bleibt das Banner „Neue Version verfügbar“ mit „Neu laden“. Parallele Klicks teilen sich eine Prüfung; späte Ergebnisse nach Logout/Zerstören werden verworfen. „App ist aktuell“ erscheint nur bei vertrauenswürdiger Antwort: online, keine Cache-/unbestätigte Sitzung, Einträge geladen und keine bestehende Meldung; da `checkForUpdate()` bei 503/504/Netzfehler `false` liefert (kein Fehler), bestätigt ein eigener `ngsw.json`-Abruf (`no-store`, `ngsw-bypass`) die Erreichbarkeit, sonst bleibt es still. Beide Hinweise verschwinden nach der Snackbar-Zeit wieder aus `session.message` (nur wenn unverändert). Bei automatischem Neuladen ist „Neue Version geladen“ nicht sichtbar, die Seite lädt sofort neu; ein aktives Rückgängig-Fenster verhindert das automatische Neuladen. Andere Tabs sind nicht abgedeckt: sie behalten die alte Version bzw. fallen auf das bestehende „nicht wiederherstellbar“-Banner zurück; der IndexedDB-`versionchange`-Handler ist das Sicherheitsnetz. Wiederholte Klicks warten, bis alle Ladevorgänge fertig sind, bevor das Ergebnis erscheint. E2E: `e2e/app-update.spec.ts` (echter Service Worker, zwei Versionen).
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
