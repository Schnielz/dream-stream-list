# Dream Stream List

[![Lizenz: Apache-2.0](https://img.shields.io/badge/Lizenz-Apache--2.0-blue.svg)](LICENSE)
![Angular](https://img.shields.io/badge/Angular-22-dd0031.svg)
![Node.js](https://img.shields.io/badge/Node.js-26-339933.svg)
![SQLite](https://img.shields.io/badge/SQLite-Fastify-003b57.svg)

Persönliche Listen-App für Aufgaben, Einkäufe, Wünsche und Gedanken, gebaut als installierbare Web-App (PWA). Ein Stream ist eine frei geordnete Liste aus Einträgen und rein visuellen Überschriften.

> **Selbst hosten:** Es gibt keine öffentliche Instanz. Wer Dream Stream List nutzen will, betreibt sie selbst (Docker-Images aus dem `Dockerfile`, Beispiel-Compose unter [`ops/`](ops/compose.production.yaml)).

## Funktionen

- Mehrere Streams, Ordner, Icons (Emoji, Farbe oder eigenes Bild)
- Einträge mit Abhaken, Überschriften, Drag & Drop, Mehrfachauswahl und Rückgängig
- Streams teilen und gemeinsam bearbeiten (Einladung mit Zustimmung)
- Preise mit Summen je Überschrift, Fälligkeiten und Erinnerungen per Web Push
- Bilder an Einträgen (S3-kompatibler Speicher, z. B. MinIO), Linkvorschauen
- Teilen-Menü von Android: Links direkt in eine Liste übernehmen
- Hell, Dunkel oder System; minimaler Offlinebetrieb mit Warteschlange
- Agenten-Schnittstelle: API-Tokens mit Rechten und ein [MCP-Server](packages/mcp-server/README.md)

## Lizenz und Weiterverwendung

Apache License 2.0, siehe [LICENSE](LICENSE) und [NOTICE](NOTICE). Wer den Code weitergibt oder darauf aufbaut, muss Lizenz und `NOTICE` mitliefern und geänderte Dateien deutlich als geändert kennzeichnen. Sicherheitslücken bitte nach [SECURITY.md](SECURITY.md) melden, Beiträge siehe [CONTRIBUTING.md](CONTRIBUTING.md).

## Entwicklung

Die folgenden Abschnitte beschreiben Entwicklung und Betrieb im Detail. Viele Dokumente sind Arbeitsstände eines persönlichen Projekts und auf Deutsch.

## Kurzer Einstieg

1. [Online-V1-Scope](docs/V1-SCOPE.md) – kompakte Abnahme der ersten nutzbaren Version.
2. [V1-Plan](docs/IMPLEMENTATION-PLAN.md) und [aktueller Workflow](docs/WORKTREE-REVIEW-CONVENTIONS.md).
3. [Historische Baselines](docs/archive/README.md): [Spezifikation](docs/SPECIFICATION.md), Architektur, Sync und [AGENT-WORKFLOW](docs/AGENT-WORKFLOW.md) sind Referenzen für später, keine V1-Pflichtlektüre.
4. [Akzeptierter Mock V3](mockups/stream-screen.html) – visuelle Referenz.
5. [Entwicklungsstand](development-state.md) – Freigaben, Issue-Status, Blocker und besondere Restriktionen.
6. [Historischer Deploymentstand](docs/DEPLOYMENT-STATUS.md) und [Compose-Betriebsanleitung](docs/COMPOSE-DEPLOYMENT.md) – Releasebelege, Betreiberangaben und verbleibende Betriebs-/Gerätegates.

Die historische Baseline bleibt in `docs/planning/work-items.json` mit SHA-256-Prüfsummen fixiert. Für V1 gelten der abgegrenzte Scope und API-first definierte Verträge; Mock-Grundbedienung inklusive Undo/Drag bleibt online erhalten.

## Produktgrenzen

Nicht zu V1 gehören Offline-Outbox, IndexedDB-Konfliktengine, automatisches Replay oder Mehrgeräte-Mergegarantien; ebenso wenig Bilder, Sharing-/Mehrstream-UI, KI, Erinnerungen, Themes, VPN-Einrichtung oder Hintergrundsynchronisierung (VPN seit 7. November 2026 vorgezogen, siehe [ADR-23](docs/adr/ADR-23-vpn-first-minimal-offline.md)). Dream Stream verwendet keinen öffentlichen Cloudflare-Tunnel. Das Datenmodell soll spätere Streams, Mitgliedschaften und Eintragstypen ermöglichen, ohne diese Funktionen vorwegzunehmen.

## Reproduzierbarer Einstieg

Voraussetzungen: **Node.js 26.13.0 LTS, npm 11.20.0**, Python 3, GNU `sha256sum` und ein installiertes Chromium. `.nvmrc`, `.node-version`, `engines` und `engine-strict` binden die Runtime; sie installieren oder ändern keine globale Runtime.

```sh
# Node 26.13.0 über den eigenen Versionsmanager/isolierten PATH aktivieren.
node --version   # v26.13.0
npm --version    # 11.20.0
mkdir -p .t
export TMPDIR="$PWD/.t"
export npm_config_cache="$PWD/.scratch/npm-cache"
export NG_CLI_ANALYTICS=false
npm ci
npm run check
```

`npm ci` installiert die vier Workspaces (`apps/api`, `apps/web`, `packages/contracts`, `packages/mcp-server`) ausschließlich aus `package-lock.json`. Direkte Pakete sind exakt gepinnt; transitive Pakete und Integritäten stehen im Lockfile. Die optionalen Installskripte sind explizit verweigert (`allowScripts`). Keine globalen Installationen, Browserdownloads oder automatischen Deployschritte.

Der gezielte Override `@angular/build@22.2.4` → Vite **8.3.5** ersetzt dessen intern exakt gepinntes, auditbetroffenes Vite 8.3.0. Bei Angular-Build-Updates muss der Override neu geprüft werden. `npm audit --json` prüft den aktuellen Advisorystand, nicht die vollständige Anwendungssicherheit.

| Rootkommando                              | Zweck                                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Baseline, Regeln, Upstreamhashes, Format, Lint, Typen, Build und Tests; stoppt bei Fehler             |
| `npm run test:unit`                       | Unit-, API- und MCP-Tests (baut vorher Contracts und MCP-Server)                                      |
| `npm run test:web`                        | Angular-Komponententests mit Vitest/jsdom und `TestBed`                                               |
| `npm run test:e2e`                        | Produktionsbuild und Browserprüfungen mit Playwright im lokalen Chromium                              |
| `npm test`                                | Unit-, Angular- und Browsertests nacheinander                                                         |
| `npm run build`                           | Contracts, API und Angular-Produktionsbuild                                                           |
| `npm run build:mcp`                       | Contracts und MCP-Server für Agenten ([packages/mcp-server](packages/mcp-server/README.md))           |
| `npm run typecheck`                       | Strict TypeScript einschließlich Tests/Tools und Angular-Templateprüfung                              |
| `npm run lint`                            | Typinformiertes ESLint für TypeScript und Regeln für JavaScript-Konfigurationen                       |
| `npm run format:check` / `npm run format` | Prettier prüfen / anwenden                                                                            |
| `npm run check:baseline`                  | Baseline-, Agenten-, Profil-, Skill-, Referenz- und Handoff-Regeln prüfen                             |
| `npm run check:agent-assets`              | Profile, Skill-Frontmatter, Namen, relative Referenzen, Pflichtabschnitte und Handoffs prüfen         |
| `npm run check:upstream`                  | Unveränderte Angular-Upstreamdateien einschließlich Lizenz anhand ihrer SHA-256-Prüfsummen bestätigen |

### Lokale Server und Browser

`npm run test:e2e` nutzt standardmäßig `/usr/bin/chromium`. Alternativ:

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/absoluter/pfad/chromium npm run test:e2e
```

Playwright startet ausschließlich für den Testlauf einen lokalen Server auf `127.0.0.1:4173`, akzeptiert keinen vorhandenen Server und beendet den eigenen Prozess anschließend. Ein belegter Port ist ein Fehler und kein Anlass, fremde Prozesse zu beenden. Temporäre Browserdaten liegen unter `.t/`.

Die technische CDK-Scroll-Diagnose mit 10.000 synthetischen Einträgen ist explizit über `/?diagnose=scroll` erreichbar. Sie ist keine Produktfunktion und der URL-Schalter ist kein Zugriffsschutz. Ohne diesen Parameter wird die Diagnose nicht angezeigt.

Optional interaktiv, jeweils mit `Ctrl+C` beenden:

```sh
npm run build:api
npm run start -w @dream-stream/api
# Bindet nur an 127.0.0.1 auf einem freien Port.

npm run build:contracts
npm run start -w @dream-stream/web
# Angular-Entwicklungsserver auf 127.0.0.1:4200.
```

## Mitarbeit

Vor Änderungen [AGENTS.md](AGENTS.md), [development-state.md](development-state.md) und das betreffende GitHub-Issue samt Kommentaren lesen. Pro vertikalem Funktionsblock einen eigenen Branch/Worktree verwenden, Verträge zuerst ändern, risikobasiert testen und ein unabhängiges Review einholen (reine Statusdocs ausgenommen). Keine Secrets, privaten Roh-Notion-Exporte, `node_modules`, `dist`, `.env` oder temporären Screenshots einchecken.

Die Produktübersicht ist die bestehende [Featureliste „Dream Stream List“](docs/FEATURE-LIST.md), nicht eine generierte Momentaufnahme. Pflege bei Anforderung, Arbeitsbeginn, Integration und Abnahme; stündlicher Hermes-Abgleich als Sicherheitsnetz. `npm run check:feature-list` prüft Pflegepflicht und verhindert die Rückkehr aktiver Altartefakte.
