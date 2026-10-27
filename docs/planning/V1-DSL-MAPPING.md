# DSL-Pakete → Online-V1

Planungszuordnung, **kein Statuswechsel und keine Erledigung alter Issues**. `reuse` nutzt vorhandene Basis (im Block verifizieren); `partial` übernimmt nur den genannten V1-Anteil, Rest bleibt Vollversionsbacklog; `defer` ist kein V1-Vorgänger. DSL-000 bleibt Gesamttracker. Historische Details nur gezielt aus [work-items.json](work-items.json) lesen. [Vier V1-Blöcke](../IMPLEMENTATION-PLAN.md) statt Mikroissue-PRs.

| Paket   | Zuordnung | V1-Nutzung / späterer Rest                                                                   |
| ------- | --------- | -------------------------------------------------------------------------------------------- |
| DSL-001 | reuse     | Basis/Referenzen; aktueller Einstieg ist V1                                                  |
| DSL-002 | reuse     | Angular/Fastify/Toolchain                                                                    |
| DSL-003 | partial   | Projektregeln verschlanken, Sicherheitsgrenzen bewahren                                      |
| DSL-004 | partial   | API/Backend-Skills online ausrichten; Offlinefälle später                                    |
| DSL-005 | partial   | Frontend/Test/Review/Release-Skills risikobasiert                                            |
| DSL-006 | partial   | Rollen für Blockarbeit statt Mikroissues                                                     |
| DSL-007 | partial   | Strukturgates behalten, kurze Handoffs                                                       |
| DSL-008 | partial   | Vertragswerkzeuge/Auth wiederverwenden; Online-Wireverträge API-first, Syncschemas später    |
| DSL-009 | reuse     | Variable Zeilen/Scroll-Vorarbeit B3                                                          |
| DSL-010 | partial   | Gboard-Smoke B3/B4; volle Geräteabnahme später                                               |
| DSL-011 | partial   | Lesende private Ziel-/HTTPS-/Persistenzklärung früh                                          |
| DSL-012 | reuse     | SQLite/Migrationen/Kontenmodell                                                              |
| DSL-013 | reuse     | Registrierung/Standardstream                                                                 |
| DSL-014 | reuse     | Login/Cookie-Sitzungen                                                                       |
| DSL-015 | reuse     | Autorisierung/CSRF/Rate-Limit                                                                |
| DSL-016 | defer     | Passwortreset pausiert bewahrt, kein V1-Blocker                                              |
| DSL-017 | partial   | Online-CRUD/Text/Checkbox B2; Offlinebefehle später                                          |
| DSL-018 | partial   | Online-Delete/Undo B2; Mehrgeräte-Restore später                                             |
| DSL-019 | partial   | Online-Reihenfolge B3; Mergevarianten später                                                 |
| DSL-020 | partial   | Atomare Mutation/unklarer Ausgang sicher B2; FIFO/Replayengine später                        |
| DSL-021 | partial   | Autoritatives Lesen/Reload B1/B2; Delta-Sync später                                          |
| DSL-022 | defer     | IndexedDB/Migrationen für Offline                                                            |
| DSL-023 | defer     | Durable Intents/Outbox/Envelopes                                                             |
| DSL-024 | partial   | Stale-Antworten/Sessiongrenzen B1/B2; Multitab-Outbox später                                 |
| DSL-025 | partial   | Auth-UI B1; Offline-Reauth später                                                            |
| DSL-026 | partial   | Mock-Grundbedienung B2/B3; lokale Projektion später                                          |
| DSL-027 | partial   | Fünf Sekunden Online-Undo B2; durable Lifecycle-Queue später                                 |
| DSL-028 | partial   | Ehrliche Online-/Offline-/Speicherzustände B1/B2; Settlement später                          |
| DSL-029 | partial   | Bestätigtes Logout/Callback-Fences B1; Outboxbehandlung später                               |
| DSL-030 | partial   | Scroll/Follow/Zeilenbedienung B3; volle Leistungsskala später                                |
| DSL-031 | partial   | Auswahl/Long-press B3; Offlinevarianten später                                               |
| DSL-032 | partial   | Einzel-/Mehrfach-Drag/Papierkorb B3; Mehrgerätevarianten später                              |
| DSL-033 | partial   | Suche in bestätigtem Stand B3; Offlineindex/Workeroptimierung später                         |
| DSL-034 | partial   | Suchleiste/Markierung/Treffernavigation B3; Vollabnahme später                               |
| DSL-035 | defer     | Installierbarkeit/Offline-PWA-Shell                                                          |
| DSL-036 | defer     | Protokoll-/IndexedDB-/Queue-Upgrades                                                         |
| DSL-037 | partial   | Restore darf stale Clients nicht akzeptieren B4; Offline-Epoch-Recovery später               |
| DSL-038 | partial   | Requestverlust/stale Clients B2; volle Mehrclient-Replaytraces später                        |
| DSL-039 | partial   | Sicherheit/Isolation/bedienbare UI B1–B4; vollständige historische Matrix später             |
| DSL-040 | partial   | Echter Telefon-Smoke B3/B4; volle PWA-/Offline-/Leistungskriterien später                    |
| DSL-041 | partial   | Reproduzierbarer sicherer Zielbetrieb B4, echtes ARM64 falls Ziel; volle Paketabnahme später |
| DSL-042 | partial   | Bestehende Checks nutzen; Publish/GitOps nur separat freigegeben, kein V1-Automatismus       |
| DSL-043 | partial   | Private HTTPS-Origin vor Release B4; genaue Infrastruktur separat freigeben                  |
| DSL-044 | partial   | Konsistentes Backup/Restore B4; Offline-Replay-Recovery später                               |
| DSL-045 | partial   | Isolierter echter Restore + Stale-Client-Schutz B4; volle Epoch-/Queue-Matrix später         |
| DSL-046 | partial   | Kurze geprüfte Betriebs-/Restore-/Rollbackanleitung B4                                       |
| DSL-047 | partial   | Konkretes freigegebenes privates Ziel für B4; keine neuen Rechte                             |
| DSL-048 | defer     | Vollständige 42-AC-Abnahme; V1 hat eigene neun Kriterien                                     |

Keine historische Abhängigkeit auf ein `defer`-Paket wird automatisch V1-Gate. Neue Abhängigkeiten stehen ausschließlich im kurzen Blockplan. Wiederverwendung behauptet weder neue Tests noch vollständige Produktintegration.
