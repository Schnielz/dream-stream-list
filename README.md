# Dream Stream

Persönliche Offline-first-Listenanwendung für Aufgaben, Einkäufe und Gedanken. Ein flacher, frei geordneter Stream enthält Einträge und rein visuelle Überschriften.

## Verbindliche Grundlagen

1. [Spezifikation 1.3](docs/SPECIFICATION.md) – Anforderungen und 42 Abnahmeszenarien.
2. [Architektur 0.2](docs/ARCHITECTURE.md) und [Sync-Protokoll 0.2](docs/SYNC-PROTOCOL.md).
3. [Implementierungsplan](docs/IMPLEMENTATION-PLAN.md) und [Agentischer Workflow](docs/AGENT-WORKFLOW.md).
4. [Akzeptierter Mock V3](mockups/stream-screen.html) – visuelle Referenz, keine persistierende Anwendung.
5. [Notion-Ablage](docs/NOTION.md) – konsolidierte Dokumentation.

Die Baseline ist in `docs/planning/work-items.json` mit SHA-256-Prüfsummen fixiert. Architektur-/Protokolltexte sind historische Entwürfe: Ausführbare Verträge und Implementierungsnachweise werden ausdrücklich zusätzlich versioniert; sie sind keine bereits getesteten Produktfunktionen.

## Aktuell freigegebener Umfang

Nils hat am 24. Oktober 2026 die Umsetzung **DSL-001 bis DSL-008** freigegeben: Projektbaseline, Entwicklungswerkzeuge, AGENTS.md, Projekt-Skills, Custom Agents, ihre Prüfungen und API-Verträge. Weitere Produktfunktionen und nachfolgende Issues sind noch nicht gestartet.

**Kein Deployment** und keine Infrastruktur-/DNS-/Proxy-/Rechteänderung. Die App wird nicht über den öffentlichen Cloudflare-Tunnel veröffentlicht. VPN-Einrichtung, Hintergrundsync, Bilder und gemeinsame Streams gehören nicht zum MVP-Auftrag.

## Reproduzierbarer Einstieg

Voraussetzungen: **Node.js 24.22.1, npm 11.19.1**, Python 3, GNU `sha256sum` und ein installiertes Chromium. Getestet: Linux ARM64, Python 3.13.16, `/usr/bin/chromium` 155.0.8059.79. `.nvmrc`, `.node-version`, `engines` und `engine-strict` binden die Runtime; sie installieren oder ändern keine globale Runtime. Node 26 ist nicht die Projekttoolchain.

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

`npm ci` installiert die drei Workspaces ausschließlich aus `package-lock.json`. Direkte Pakete sind exakt gepinnt; transitive Pakete und Integritäten stehen im Lockfile. Die vier optionalen Installskripte sind explizit verweigert (`allowScripts`); die Registry-Prebuilds genügen in der geprüften Umgebung. Keine globalen Installationen, Browserdownloads oder automatischen CI-/Deployschritte.

Der gezielte Override `@angular/build@22.2.4` → Vite **8.3.5** ersetzt dessen intern exakt gepinntes, auditbetroffenes Vite 8.3.0; kein Angular-Downgrade und kein globaler Vite-Override. Bei Angular-Build-Updates neu prüfen. Audit-/Auflösungs-RED und erneute Clean-Install-/Gesamtprüfungen sind im [Handoff](docs/handoffs/DSL-002.md) dokumentiert; `npm audit --json` prüft den aktuellen Advisorystand, nicht die vollständige Anwendungssicherheit.

| Rootkommando                              | Tatsächlicher Umfang                                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Baseline/Regeln, Upstreamhashes, Format, Lint, Typen, Build, alle folgenden Tests; stoppt bei Fehler    |
| `npm run test:unit`                       | Zwei Vitest-Smokes: öffentlicher Contracts-Export und echtes `Fastify.inject` für `GET /health`         |
| `npm run test:web`                        | Angular `@angular/build:unit-test` mit Vitest/jsdom und echtem `TestBed`; kein Community-Angularadapter |
| `npm run test:e2e`                        | Baut Produktion und prüft die gestartete Shell mit Playwright im echten lokalen Chromium                |
| `npm test`                                | Unit-, Angular- und Browser-Smokes nacheinander                                                         |
| `npm run build`                           | Contracts → API (TypeScript) und Contracts → Angular-Produktionsbuild                                   |
| `npm run typecheck`                       | Strict TS inklusive Tests/Tools und Angular-Templateprüfung via `ngc`                                   |
| `npm run lint`                            | Typinformiertes ESLint für TypeScript; JS-Konfigurationen mit ESLint-Regeln                             |
| `npm run format:check` / `npm run format` | Prettier prüfen / formatieren; historische Baseline und Upstreamassets explizit ausgenommen             |
| `npm run check:baseline`                  | Bestehende Baseline-/Agentenregelprüfungen plus Validator für Profile, Skills, Referenzen und Handoffs  |
| `npm run check:agent-assets`              | Prüft Profile/Skill-Frontmatter, Namen, relative Referenzen, Pflichtabschnitte und Handoffs             |
| `npm run check:upstream`                  | SHA-256 aller 48 unveränderten Angular-Upstreamdateien einschließlich Lizenz                            |

### Lokale Server und Browser

`npm run test:e2e` nutzt standardmäßig `/usr/bin/chromium`. Alternativ `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/absoluter/pfad/chromium npm run test:e2e`. Kein Browser wird automatisch installiert. Playwright startet nur für den Lauf einen Python-Dateiserver auf **127.0.0.1:4173**, akzeptiert keinen vorhandenen Server (`reuseExistingServer: false`) und stoppt seinen eigenen Prozess auch bei Testfehlern. Ein belegter Port ist ein Fehler, kein Anlass fremde Prozesse zu beenden. Temporäre Browserdaten liegen unter `.t/`; der kurze Pfad vermeidet das Unix-Socket-Längenlimit von Chromium. Bei erheblich längeren Checkoutpfaden kann dieses Limit erneut greifen: einen kürzeren eigenen Checkout wählen, keine Host-/DNS-Workarounds.

Optional interaktiv (jeweils mit Ctrl+C beenden):

```sh
npm run build:api
npm run start -w @dream-stream/api
# Nur 127.0.0.1, zufälliger freier Port; Ausgabe nennt den Port. GET /health.
npm run build:contracts
npm run start -w @dream-stream/web
# Angular-Entwicklungsserver nur auf 127.0.0.1:4200, nicht der E2E-Produktionsserver.
```

### Grenzen und Weiterarbeit

Dies ist eine **Entwicklungsgrundlage**, keine fertige Listenanwendung: ein isolierter Health-Smoke ohne Readiness-/Datenbankgarantie und eine statische Angular-Bootstrap-Shell. Ihr `data-toolchain-health`-Attribut zeigt nur den browserseitig importierten Bootstrapvertrag, keinen Netzwerk- oder Syncstatus. Keine Authentifizierung, Synchronisierung, SQL, produktive API-Verträge, Stream-UI, PWA/Serviceworker oder Bereitstellung. Die Shell ruft keine API auf; spätere Wire-Schemata sind DSL-008. Der temporäre Python-Server ist kein Produktionsserver und kein privater HTTPS-/Gerätenachweis. Chromium läuft im vorhandenen Container ohne Browser-Sandbox; keine Sicherheits-/Telefonabnahme daraus ableiten.

Die beiden offiziellen Angular-Skills sind mit allen Referenzen unverändert projektlokal vorhanden: [Provenienz und Lizenz](.agents/upstream/angular-skills/PROVENANCE.md). Das beweist keine native Agent-Discovery. Eigene Projekt-Skills und Agentvalidator folgen in separaten Paketen. Dauerhafte Toolingentscheidung: [ADR-15](docs/adr/ADR-15-reproducible-workspace.md), ursprünglich Proposed und nach zwei positiven unabhängigen Reviews Accepted. Tatsächliche RED/GREEN-, Negativ- und Clean-Install-Nachweise: [DSL-002-Handoff](docs/handoffs/DSL-002.md).

Vor Änderungen Root-AGENTS.md und Issue samt Kommentaren lesen; ein eigener Branch/Worktree pro Issue, Verträge zuerst, Tests und unabhängiges Review vor Integration. Der initiale Baselinecommit gehört zu **DSL-001 / GitHub #2**. Keine Secrets, privaten Roh-Notion-Exporte, `node_modules`, `dist`, `.env` oder temporären Screenshots importieren.
