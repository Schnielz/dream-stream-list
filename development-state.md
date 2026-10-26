# Entwicklungsstand

**Stand:** 25. Oktober 2026 · Laufender Zustand laut GitHub-Issues, PRs und lokalen Worktrees.

## Freigabe und Regeln

- Die Umsetzung **aller Arbeitspakete DSL-001 bis DSL-048 ist freigegeben**.
- Die Freigabe hebt Abhängigkeiten, Akzeptanzkriterien, unabhängiges Review, Geräte-/Betriebsnachweise und Sicherheitsgrenzen nicht auf.
- Externe Änderungen dürfen nur am im jeweiligen Issue bezeichneten Ziel, mit den tatsächlich verfügbaren Berechtigungen, reversibel und mit anschließendem Read-back erfolgen. Kein öffentlicher Cloudflare-Tunnel, kein ungeplanter VPN-Scope und kein Zugriff auf fremde Daten oder Dienste.
- Statusdetails gehören in diese Datei und den GitHub-Tracker, nicht in `README.md`, `AGENTS.md` oder Skills.

## Übersicht

Statuswerte: **erledigt** = GitHub-Issue geschlossen; **in Arbeit** = lokaler Arbeitszweig mit Änderungen; **bereit** = offen und alle im Plan genannten Vorgänger geschlossen; **blockiert** = mindestens ein Vorgänger offen. Das jeweilige Issue samt Kommentaren bleibt für Anforderungen und Entscheidungen verbindlich.

| Paket / Issue                                                                                                         | Status              | Blocker oder Sondervorgabe                                                              |
| --------------------------------------------------------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------- |
| [DSL-000 / #1](https://github.com/Schnielz/dream-stream-list/issues/1) – MVP-Implementierungsplan und Workflow        | **offen / laufend** | Tracking-Issue; bleibt bis zur MVP-Abnahme offen.                                       |
| [DSL-001 / #2](https://github.com/Schnielz/dream-stream-list/issues/2) – Versionierte Projektbaseline und Einstieg    | **erledigt**        | —                                                                                       |
| [DSL-002 / #3](https://github.com/Schnielz/dream-stream-list/issues/3) – TypeScript-Workspace und Testwerkzeuge       | **erledigt**        | —                                                                                       |
| [DSL-003 / #4](https://github.com/Schnielz/dream-stream-list/issues/4) – Root-AGENTS.md und Projektregeln             | **erledigt**        | —                                                                                       |
| [DSL-004 / #5](https://github.com/Schnielz/dream-stream-list/issues/5) – API-, Backend- und Sync-Skills               | **erledigt**        | —                                                                                       |
| [DSL-005 / #6](https://github.com/Schnielz/dream-stream-list/issues/6) – Frontend-, TDD-, Review- und Release-Skills  | **erledigt**        | —                                                                                       |
| [DSL-006 / #7](https://github.com/Schnielz/dream-stream-list/issues/7) – Custom Agents                                | **erledigt**        | —                                                                                       |
| [DSL-007 / #8](https://github.com/Schnielz/dream-stream-list/issues/8) – Agent-Assets und Handoff-Prüfung             | **erledigt**        | —                                                                                       |
| [DSL-008 / #9](https://github.com/Schnielz/dream-stream-list/issues/9) – API-Vertrag und Sync-Schemata                | **erledigt**        | —                                                                                       |
| [DSL-009 / #10](https://github.com/Schnielz/dream-stream-list/issues/10) – Variable Zeilenhöhe und Scroll-Anker       | **erledigt**        | —                                                                                       |
| [DSL-010 / #11](https://github.com/Schnielz/dream-stream-list/issues/11) – Gboard-Eingabeverhalten                    | **bereit**          | Echter Galaxy-S25-/Vivaldi-/Gboard-Nachweis; Emulation reicht nicht.                    |
| [DSL-011 / #12](https://github.com/Schnielz/dream-stream-list/issues/12) – Host-, HTTPS- und Bootstrap-Inventur       | **bereit**          | Zunächst lesend; Änderungen müssen konkret begrenzt und reversibel sein.                |
| [DSL-012 / #13](https://github.com/Schnielz/dream-stream-list/issues/13) – SQLite-Schema und Migrationen              | **erledigt**        | —                                                                                       |
| [DSL-013 / #14](https://github.com/Schnielz/dream-stream-list/issues/14) – Registrierung und Standardstream           | **erledigt**        | —                                                                                       |
| [DSL-014 / #15](https://github.com/Schnielz/dream-stream-list/issues/15) – Login und Cookie-Sitzungen                 | **in Arbeit**       | Worktree `issue/15-login-sessions`; DSL-013 erfüllt.                                    |
| [DSL-015 / #16](https://github.com/Schnielz/dream-stream-list/issues/16) – Autorisierung, CSRF und Login-Begrenzung   | **blockiert**       | DSL-014                                                                                 |
| [DSL-016 / #17](https://github.com/Schnielz/dream-stream-list/issues/17) – Administrativer Passwortreset              | **blockiert**       | DSL-014, DSL-015                                                                        |
| [DSL-017 / #18](https://github.com/Schnielz/dream-stream-list/issues/18) – Create- und Text/Status-Befehle            | **bereit**          | Vorgänger erfüllt.                                                                      |
| [DSL-018 / #19](https://github.com/Schnielz/dream-stream-list/issues/19) – Delete und Undo-Restore                    | **blockiert**       | DSL-017                                                                                 |
| [DSL-019 / #20](https://github.com/Schnielz/dream-stream-list/issues/20) – Manuelle Reihenfolgesnapshots              | **blockiert**       | DSL-017, DSL-018                                                                        |
| [DSL-020 / #21](https://github.com/Schnielz/dream-stream-list/issues/21) – FIFO, atomare Umschläge und Retryschutz    | **blockiert**       | DSL-015 bis DSL-019 gemäß Issue.                                                        |
| [DSL-021 / #22](https://github.com/Schnielz/dream-stream-list/issues/22) – Deltas und Vollsnapshots                   | **blockiert**       | DSL-020                                                                                 |
| [DSL-022 / #23](https://github.com/Schnielz/dream-stream-list/issues/23) – IndexedDB-Speicher und Migrationen         | **bereit**          | Vorgänger erfüllt.                                                                      |
| [DSL-023 / #24](https://github.com/Schnielz/dream-stream-list/issues/24) – Lokale Absichten und Versandumschläge      | **blockiert**       | DSL-017, DSL-019, DSL-022                                                               |
| [DSL-024 / #25](https://github.com/Schnielz/dream-stream-list/issues/25) – Multitab-Koordination                      | **blockiert**       | DSL-023                                                                                 |
| [DSL-025 / #26](https://github.com/Schnielz/dream-stream-list/issues/26) – Registrierungs-, Login- und Reauth-UI      | **blockiert**       | DSL-014, DSL-015, DSL-022                                                               |
| [DSL-026 / #27](https://github.com/Schnielz/dream-stream-list/issues/27) – Streamzeilen, Composer und Details         | **blockiert**       | DSL-010, DSL-023, DSL-025                                                               |
| [DSL-027 / #28](https://github.com/Schnielz/dream-stream-list/issues/28) – Delete/Undo-Lifecycle-UI                   | **blockiert**       | DSL-018, DSL-023, DSL-024, DSL-026                                                      |
| [DSL-028 / #29](https://github.com/Schnielz/dream-stream-list/issues/29) – Client-Sync und Speicherzustände           | **blockiert**       | DSL-021, DSL-024, DSL-025, DSL-027                                                      |
| [DSL-029 / #30](https://github.com/Schnielz/dream-stream-list/issues/30) – Logout und Callback-Fences                 | **blockiert**       | DSL-024, DSL-025, DSL-028                                                               |
| [DSL-030 / #31](https://github.com/Schnielz/dream-stream-list/issues/31) – Streamfensterung und Follow-Modus          | **blockiert**       | DSL-026, DSL-028                                                                        |
| [DSL-031 / #32](https://github.com/Schnielz/dream-stream-list/issues/32) – Long-press-Auswahl                         | **blockiert**       | DSL-026, DSL-030                                                                        |
| [DSL-032 / #33](https://github.com/Schnielz/dream-stream-list/issues/33) – Drag, Papierkorb und virtuelle Dropziele   | **blockiert**       | DSL-019, DSL-027, DSL-030, DSL-031                                                      |
| [DSL-033 / #34](https://github.com/Schnielz/dream-stream-list/issues/34) – Lokaler Suchworker                         | **blockiert**       | DSL-022, DSL-023                                                                        |
| [DSL-034 / #35](https://github.com/Schnielz/dream-stream-list/issues/35) – Suchleiste und Treffernavigation           | **blockiert**       | DSL-030, DSL-033                                                                        |
| [DSL-035 / #36](https://github.com/Schnielz/dream-stream-list/issues/36) – Installierbare PWA-Shell                   | **blockiert**       | DSL-026, DSL-028, DSL-029                                                               |
| [DSL-036 / #37](https://github.com/Schnielz/dream-stream-list/issues/37) – App-/Protokoll-/IndexedDB-Upgrades         | **blockiert**       | DSL-028, DSL-035                                                                        |
| [DSL-037 / #38](https://github.com/Schnielz/dream-stream-list/issues/38) – Recovery nach Serverepochenwechsel         | **blockiert**       | DSL-028, DSL-036, DSL-044                                                               |
| [DSL-038 / #39](https://github.com/Schnielz/dream-stream-list/issues/39) – Mehrclient-Fehlertraces und Sync-Latenz    | **blockiert**       | DSL-028, DSL-029, DSL-032, DSL-036                                                      |
| [DSL-039 / #40](https://github.com/Schnielz/dream-stream-list/issues/40) – Sicherheit, Isolation und Zugänglichkeit   | **blockiert**       | DSL-015, DSL-016, DSL-029, DSL-031, DSL-034, DSL-035                                    |
| [DSL-040 / #41](https://github.com/Schnielz/dream-stream-list/issues/41) – Galaxy-S25-PWA- und Leistungsabnahme       | **blockiert**       | DSL-010, DSL-032, DSL-034 bis DSL-036, DSL-047; echtes Gerät erforderlich.              |
| [DSL-041 / #42](https://github.com/Schnielz/dream-stream-list/issues/42) – Gehärtete ARM64-Images                     | **blockiert**       | DSL-021, DSL-035, DSL-043; echter ARM64-Lauf, kein Host-Docker-Socket.                  |
| [DSL-042 / #43](https://github.com/Schnielz/dream-stream-list/issues/43) – Validierungs-/Publish-CI und deploy-Branch | **blockiert**       | DSL-038, DSL-039, DSL-041; Publish nur mit minimalen Repository-/Registryrechten.       |
| [DSL-043 / #44](https://github.com/Schnielz/dream-stream-list/issues/44) – Private HTTPS-/DNS-01-Konfiguration        | **blockiert**       | DSL-011; keine öffentliche Tunnelroute.                                                 |
| [DSL-044 / #45](https://github.com/Schnielz/dream-stream-list/issues/45) – SQLite-Backup und Restore-Wartung          | **blockiert**       | DSL-020, DSL-021                                                                        |
| [DSL-045 / #46](https://github.com/Schnielz/dream-stream-list/issues/46) – Integrierter Backup-/Restore-/Epochentest  | **blockiert**       | DSL-037, DSL-041, DSL-044                                                               |
| [DSL-046 / #47](https://github.com/Schnielz/dream-stream-list/issues/47) – Betriebs-, Backup- und Rollbackanleitungen | **blockiert**       | DSL-043 bis DSL-045; Notion erst aus geprüften Abläufen aktualisieren und zurücklesen.  |
| [DSL-047 / #48](https://github.com/Schnielz/dream-stream-list/issues/48) – Privates Staging                           | **blockiert**       | DSL-011, DSL-042, DSL-043, DSL-046; Zielzugänge prüfen und bestehende Dienste schützen. |
| [DSL-048 / #49](https://github.com/Schnielz/dream-stream-list/issues/49) – Vollständige MVP-Abnahme                   | **blockiert**       | DSL-038 bis DSL-040 und DSL-045 bis DSL-047; vollständige echte Nachweise erforderlich. |

## Pflege

- Bei Beginn eines Pakets Status auf **in Arbeit** setzen; Branch/Worktree oder PR nennen, wenn das nicht aus GitHub hervorgeht.
- Nach Merge oder Issue-Schließung auf **erledigt** setzen und abhängige Pakete neu bewerten.
- Neue Blocker, ausdrückliche Nutzerentscheidungen und issue-spezifische Restriktionen knapp ergänzen; keine Arbeitschronik oder Testlogs hier ablegen.
- Ausführliche Anforderungen, Tests und Nicht-Ziele bleiben im jeweiligen Issue, in `docs/planning/work-items.json` und den verknüpften Spezifikations-/Architekturdokumenten.
