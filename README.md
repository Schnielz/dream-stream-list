# Dream Stream

Persönliche Offline-first-Listenanwendung für Aufgaben, Einkäufe und Gedanken. Ein flacher, frei geordneter Stream enthält Einträge und rein visuelle Überschriften.

## Verbindliche Grundlagen

1. [Spezifikation 1.3](docs/SPECIFICATION.md) – Anforderungen und 42 Abnahmeszenarien.
2. [Architektur 0.2](docs/ARCHITECTURE.md) und [Sync-Protokoll 0.2](docs/SYNC-PROTOCOL.md).
3. [Implementierungsplan](docs/IMPLEMENTATION-PLAN.md) und [Agentischer Workflow](docs/AGENT-WORKFLOW.md).
4. [Akzeptierter Mock V3](mockups/stream-screen.html) – visuelle Referenz.
5. [Notion-Ablage](docs/NOTION.md) – konsolidierte Dokumentation.
6. [Entwicklungsstand](development-state.md) – Freigaben, Issue-Status, Blocker und besondere Restriktionen.

Die Baseline ist in `docs/planning/work-items.json` mit SHA-256-Prüfsummen fixiert. Fachliche Spezifikation und versionierte Verträge haben Vorrang vor vereinfachten Mockdarstellungen.

## Produktgrenzen

Nicht zum MVP gehören Bilder, Sharing-/Mehrstream-UI, KI, Erinnerungen, Themes, VPN-Einrichtung oder Hintergrundsynchronisierung. Dream Stream verwendet keinen öffentlichen Cloudflare-Tunnel. Das Datenmodell soll spätere Streams, Mitgliedschaften und Eintragstypen ermöglichen, ohne diese Funktionen vorwegzunehmen.

## Reproduzierbarer Einstieg

Voraussetzungen: **Node.js 24.22.1, npm 11.19.1**, Python 3, GNU `sha256sum` und ein installiertes Chromium. `.nvmrc`, `.node-version`, `engines` und `engine-strict` binden die Runtime; sie installieren oder ändern keine globale Runtime.

```sh
# Node 24.22.1 über den eigenen Versionsmanager/isolierten PATH aktivieren.
node --version   # v24.22.1
npm --version    # 11.19.1
mkdir -p .t
export TMPDIR="$PWD/.t"
export npm_config_cache="$PWD/.scratch/npm-cache"
export NG_CLI_ANALYTICS=false
npm ci
npm run check
```

`npm ci` installiert die drei Workspaces ausschließlich aus `package-lock.json`. Direkte Pakete sind exakt gepinnt; transitive Pakete und Integritäten stehen im Lockfile. Die optionalen Installskripte sind explizit verweigert (`allowScripts`). Keine globalen Installationen, Browserdownloads oder automatischen Deployschritte.

Der gezielte Override `@angular/build@22.2.4` → Vite **8.3.5** ersetzt dessen intern exakt gepinntes, auditbetroffenes Vite 8.3.0. Bei Angular-Build-Updates muss der Override neu geprüft werden. `npm audit --json` prüft den aktuellen Advisorystand, nicht die vollständige Anwendungssicherheit.

| Rootkommando                              | Zweck                                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Baseline, Regeln, Upstreamhashes, Format, Lint, Typen, Build und Tests; stoppt bei Fehler             |
| `npm run test:unit`                       | Unit- und API-Tests                                                                                   |
| `npm run test:web`                        | Angular-Komponententests mit Vitest/jsdom und `TestBed`                                               |
| `npm run test:e2e`                        | Produktionsbuild und Browserprüfungen mit Playwright im lokalen Chromium                              |
| `npm test`                                | Unit-, Angular- und Browsertests nacheinander                                                         |
| `npm run build`                           | Contracts, API und Angular-Produktionsbuild                                                           |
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

Vor Änderungen [AGENTS.md](AGENTS.md), [development-state.md](development-state.md) und das betreffende GitHub-Issue samt Kommentaren lesen. Pro Issue einen eigenen Branch/Worktree verwenden, Verträge zuerst ändern, Tests ausführen und ein unabhängiges Review einholen. Keine Secrets, privaten Roh-Notion-Exporte, `node_modules`, `dist`, `.env` oder temporären Screenshots einchecken.
