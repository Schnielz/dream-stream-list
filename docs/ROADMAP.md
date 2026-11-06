# Feature-Roadmap und Entwicklungsstand

**Stand der Momentaufnahme:** 6. November 2026 · Grundlage: [aktueller Implementierungsplan](IMPLEMENTATION-PLAN.md), [Tracking-Issue #1](https://github.com/Schnielz/dream-stream-list/issues/1), [V1-Abnahme](V1-SCOPE.md), [offener MVP-S1-Vertrag #119](https://github.com/Schnielz/dream-stream-list/issues/119), [Post-MVP-Ergänzung](POST-MVP-FEATURES.md) und live gelesene GitHub-Issue-Zustände. Die [Ansicht in der Anwendung](../apps/web/src/app/roadmap.html) ist ein **versionierter Snapshot** dieses Plans, keine Live-Synchronisierung mit GitHub. Sie enthält keine persönlichen Einträge, Zugangsdaten oder internen Hostdetails. Die fünffache Profilgeste ist kein Zugriffsschutz; im gebauten Browserbundle sind die Roadmap-Daten lesbar.

## Lesart

- **Integriert** heißt: Funktionsblock im Code/`main` vorhanden, nicht automatisch alle historischen Issue-Abnahmekriterien erfüllt.
- **In Arbeit** heißt: offenes Issue bzw. Draft-PR/Teilumsetzung; kein Abschluss.
- **Nachweis offen** heißt: Teilfunktion/Release vorhanden, aber benannter Geräte-, Backup- oder Betriebsnachweis fehlt.
- **Geplant** heißt: Backlog; keine Implementierungsaussage. **Pausiert** bleibt ausdrücklich pausiert.
- Kein prozentualer Fortschritt aus geschlossenen Issues: Die ursprünglichen DSL-Issues enthalten teilweise zusätzliche Offline-/Vollversionsreste. Ein offenes Issue wird nicht allein wegen einer V1-Teilimplementierung als fertig gewertet.

## Epic 01 · Privat nutzbare Online-V1 — am 31. Oktober 2026 angenommen

| Feature                               | Stand          | Beleg/Grenze                                                                                                                      |
| ------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Konto und private Streamansicht       | Integriert     | B1, [V1-Plan](IMPLEMENTATION-PLAN.md); historische Restanforderungen bleiben offen.                                               |
| Einträge, Bearbeitung, Checkbox, Undo | Integriert     | B2; Online-CAS und unklare Ergebnisse mit sichtbarer Aufklärung.                                                                  |
| Suche, Auswahl, Drag, Details         | Integriert     | B3 und UI-Fixes; echter Zieltelefon-Smoke weiterhin offen.                                                                        |
| Privates Release und Betriebsabnahme  | Nachweis offen | V1 angenommen und Releasepipeline vorhanden; Ziel-Neustart, Backup/Restore und vollständige Telefonprüfung nicht durch CI belegt. |

## Epic 02 · Ergänzendes MVP — noch offen

| Feature                                             | Stand     | Beleg/Grenze                                                                                                                                                                                                                         |
| --------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Visuelles UI-Finish                                 | In Arbeit | [#107](https://github.com/Schnielz/dream-stream-list/issues/107) offen; integrierte Teilkorrekturen sind kein Gesamtabschluss.                                                                                                       |
| Mehrere private Streams: Anlegen/Umbenennen/Löschen | In Arbeit | [#119](https://github.com/Schnielz/dream-stream-list/issues/119), Draft-[PR #120](https://github.com/Schnielz/dream-stream-list/pull/120); Standardstream nie löschen, andere nur nach Bestätigung, strikten Listenvertrag erhalten. |
| Streamauswahl und Wechsel                           | Geplant   | MVP-S2 nach S1; unklare Writes/Entwürfe beim Wechsel sicher behandeln.                                                                                                                                                               |
| Gemeinsame MVP-Abnahme                              | Geplant   | UI/S1/S2 und echte Geräte-/Betriebsgrenzen; keine rückwirkende Aberkennung der Online-V1-Annahme.                                                                                                                                    |

## Epic 03 · Konten- und Betriebszuverlässigkeit

| Feature                             | Stand          | Beleg/Grenze                                                                                                                                                                                                                                          |
| ----------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sichere Auth-Recovery               | In Arbeit      | [#104](https://github.com/Schnielz/dream-stream-list/issues/104) ist eine Untersuchung, kein behaupteter Fix.                                                                                                                                         |
| Backup, isolierter Restore, Betrieb | Nachweis offen | [#45](https://github.com/Schnielz/dream-stream-list/issues/45) und zugeordnete [#12](https://github.com/Schnielz/dream-stream-list/issues/12), [#42–48](https://github.com/Schnielz/dream-stream-list/issues/42) (einzelne Teilfunktionen vorhanden). |
| Administrativer Passwortreset       | Pausiert       | [#17](https://github.com/Schnielz/dream-stream-list/issues/17) bleibt ohne stilles Wiederaufnehmen erhalten.                                                                                                                                          |

## Epic 04 · Durchgängige Offline-Bearbeitung und Synchronisierung

Führend [#29](https://github.com/Schnielz/dream-stream-list/issues/29), historische Checklisten #18–26, #28 und #30. **Geplant** für die Vollversion: dauerhafte lokale Absichten, Serverbefehle/Deltas, Multitab-/Konto-Fences, sichere Reconciliation und Undo ohne Datenverlust. Der Online-Adapter ist kein Offline-Outbox-Nachweis. Vor Start vertikale Teilresultate und das pausierte #17-Gate klären; keine neuen V1-Gates daraus ableiten.

## Epic 05 · Große Streams, Suche und installierbare App

- **Geplant:** flüssige Fensterung, Auswahl/Drag und Suche für große Datenmengen ([#31](https://github.com/Schnielz/dream-stream-list/issues/31), #32–35). Onlinefunktionen nicht doppelt bauen.
- **Geplant:** installierbare Offline-PWA, Updates ohne Queueverlust und Epoch-Recovery ([#36](https://github.com/Schnielz/dream-stream-list/issues/36), #37–38). Abhängig von Offlinebasis und nutzbarer Backupfähigkeit; keine Zyklusbarriere auf den gesamten Backupblock.

## Epic 06 · Qualität, Geräte- und Vollabnahme

**Geplant/Nachweis offen:** [#49](https://github.com/Schnielz/dream-stream-list/issues/49) bündelt echte Geräte-, Leistungs-, Sicherheits- und Sync-Abnahme mit #11 und #39–41. Der bestehende V1-Gerätesmoke und die neue Vollversionsprüfung sind verschieden; ein synthetisches Chromium-Viewport ist kein Galaxy-/Vivaldi-/Gboard-Test. Die CI-Bugs [#113](https://github.com/Schnielz/dream-stream-list/issues/113) und [#118](https://github.com/Schnielz/dream-stream-list/issues/118) bleiben separat P2.

## Epic 07 · Weitere Produktideen nach dem ergänzenden MVP

- [#125 Fälligkeitsdatum und optionale Uhrzeit](https://github.com/Schnielz/dream-stream-list/issues/125) und [#126 kompakte URLs/Webseitenvorschau](https://github.com/Schnielz/dream-stream-list/issues/126): **geplant**, Anforderungen in [POST-MVP-FEATURES](POST-MVP-FEATURES.md).
- Historische LATER-01–05, 07–08: Bilder mit Captions, hell/dunkel, Hintergründe, KI-Vorschläge, Erinnerungen, gemeinsame Streams, VPN-Betrieb; **geplant**, jeweils ohne zusätzliche Freigabe. LATER-06 (mehrere eigene Streams) wurde inzwischen ins ergänzende MVP vorgezogen, **nicht** hier doppelt eingeplant.

**Pflege und Aktualisierung (wöchentlich, montags 09:00 Europe/Berlin):** Der geplante Hermes-Job „Dream Stream – Roadmap-Snapshot prüfen“ prüft `main`, die zugeordneten Issues samt Kommentaren, PR-/CI-Ergebnisse und vorhandene Geräte-/Betriebsnachweise. Er vergleicht `apps/web/src/app/roadmap-data.ts`, diesen Text und den [Implementierungsplan](IMPLEMENTATION-PLAN.md). Ein Issue-Abschluss allein ist kein Funktionsnachweis; bei fehlenden oder widersprüchlichen Belegen bleibt der bisherige Status stehen und die offene Frage wird gemeldet. Bei begründeten Änderungen aktualisiert er Datum, Texte und Status **gemeinsam** im isolierten Worktree und stellt sie als PR mit Tests/Review zur Integration bereit. Ist ein PR offen, wird zuerst dessen Zustand geklärt, statt doppelte PRs zu eröffnen. Der Job hat ein kurzes Laufzeitfenster und garantiert keinen sofortigen Merge: Änderungen werden erst nach geprüftem Merge und neuem App-Build in der Anwendung sichtbar. Auch wenn nichts verändert wurde, wird das Prüfergebnis gemeldet; das Datum der versionierten Momentaufnahme wird nur nach tatsächlich geprüftem Abgleich verändert. Historische Hash-Baselines, einzelne DSL-Issues und ihre Abnahmekriterien bleiben unverändert.
