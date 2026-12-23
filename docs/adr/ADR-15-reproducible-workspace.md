# ADR-15 – Reproduzierbarer npm-Workspace und minimale Toolchain-Smokes

**Status:** Accepted (unabhängiges Review bestanden)  
**Datum:** 2026-10-24  
**Entscheidungsgrundlage:** DSL-002 / GitHub #3, Manifestscope M0, expliziter Nutzerauftrag  
**Supersedes / Superseded by:** präzisiert ADR-01 und die Toolchainvorbereitung; der damalige Node-/npm-Pin ist durch [ADR-21](ADR-21-node-26-toolchain.md) abgelöst, die übrigen Entscheidungen bleiben gültig.

## Kontext

DSL-002 benötigt einen installierbaren, strikt typisierten Entwicklungsstand mit echten kleinen Nachweisen statt leerer Tests. Architektur 0.2 §§3/4/10 wählt Angular 22, Fastify 5 und Node 24; ADR-01 trennt Browser und Backend. Gerätetests, Fachlogik, Persistenz und Deployment bleiben spätere Aufgaben. Native Hermes-Discovery und globale Installation sind nicht freigegeben.

## Entscheidung

- Ein privater npm-Workspace mit `apps/api`, `apps/web`, `packages/contracts`, ohne zusätzlichen Monorepo-Orchestrator. ESM und explizite browserneutrale Packageexports mit JavaScript und Deklarationen; keine TS-Pfadaliase, die einen fehlenden Paketbuild verdecken. Abhängige Rootskripte bauen Contracts zuerst.
- Exakte Runtime Node **24.22.1** / npm **11.19.1**, `engine-strict`, Lockfile und exakte direkte Pakete. Angular Core/Compiler/Compiler-CLI **22.2.3**, CLI/Build **22.2.4**, TypeScript **6.0.3** erfüllen den tatsächlich geprüften Peerbereich `>=6.0 <6.1`; Angular-Build erlaubt Vitest `^4.0.8 || ^5.0.0` und hier **5.0.5**. Weitere Pins stehen im Package- und Lockfile.
- Gezielter Security-Override nur für `@angular/build@22.2.4` auf `vite: 8.3.5`: Angular pinnt intern exakt das auditbetroffene Vite 8.3.0; das bereits vorhandene Root-Vite 8.3.5 von Vitest beseitigte diese verschachtelte Auflösung nicht. Der Patchwechsel innerhalb Vite 8.3 bleibt exakt gebunden; Angular wird nicht auf den von npm vorgeschlagenen Stand 22.1.9 zurückgestuft. Ein frischer Installationsbaum löst für Angular und Vitest ausschließlich Vite 8.3.5 auf; `npm audit --json` meldet dabei keine bekannte Vulnerability. Nachweise und Grenzen im [Handoff](../handoffs/DSL-002.md); bei einem Angular-Build-Update Override erneut prüfen. **Nachtrag 23.12.2026:** Der Override ist entfallen; Angular Core/Compiler **22.3.4**, CLI/Build **22.3.2** bringen Vite 8.3.8 ohne bekannte Meldung mit (#367).
- Striktes TS mit `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, getrennten Node-/DOM-Libraries, Angular `strictTemplates`, typinformiertem ESLint und Prettier. Keine Node-Typen im Contracts-Produktionsbuild oder Web-App-Build. Lint für TypeScript/JS; noch kein Angular-Template-ESLint-Plugin, Templatekompilierung bleibt separat strikt.
- Offizieller Angular-CLI-Generator mit `--ai-config=none`, kein geschütztes Agentendokument erzeugt. Unveränderte offizielle Skills inklusive Referenzen, exportierter BUILD_INFO, MIT-Lizenz vom korrespondierenden Angular-Quellcommit, Provenienz und Hashmanifest. Sie sind keine Vertrauens-/Runnerkonfiguration.
- Unit-Smokes über Vitest, Angular-TestBed über den offiziellen `@angular/build:unit-test`-Builder (Vitest/jsdom), Playwright **1.64.1** im vorhandenen echten Chromium auf dem Produktionsbundle. Kein `--passWithNoTests`. E2E direkt konfiguriert statt zusätzliches Community-Schematic; dadurch kein weiterer Adapter/Installer.
- Der einzige Wire-Bootstrap ist `{ status: 'ok' }` für `GET /health`; das Paket ist browserneutral und wird von API und Shell tatsächlich importiert. Keine Readiness-/DB-/Syncgarantie und keine fachlichen Endpunkte oder vorweggenommenen DSL-008-Schemata.
- E2E-Dateiserver nur temporär auf `127.0.0.1:4173`, keine Wiederverwendung vorhandener Listener. Playwright verwaltet und beendet ausschließlich seinen eigenen Prozess. Kurzes lokales `.t/` für Chromium-Profile/Sockets, kein globales Temp-/Hostsetup. Keine automatischen Browserdownloads.
- npm verweigert die vier optionalen Installskripte ausdrücklich; geprüfte Registry-Prebuilds funktionieren ohne sie. Historische Baseline und unveränderte Vendorassets sind explizit vom Formatter ausgenommen; neue Dateien werden geprüft.

## Alternativen

- Node 26 und bewegliche Paketbereiche: widersprechen der freigegebenen gebundenen Runtime/Reproduzierbarkeit.
- Eigenes Angular-Vite/Vitest-Plugin oder Karma: unnötig; der offizielle generierte Adapter funktioniert mit Angular 22 und Vitest 5.
- Reine Konfiguration ohne Browserlauf oder `passWithNoTests`: weist weder Bootstrap noch Ausfallverhalten nach.
- Community-Skillinstaller, globales CLI/MCP, neue Agentendateien: überschreiten den Auftrag und verbessern diese Nachweise nicht.
- Produktionsauslieferung im Fastify-Smoke, SQL, Serviceworker oder vollständige UI: vorgezogene Produkt-/Betriebsimplementierung; in eigenen Paketen zu prüfen.

## Konsequenzen

Kleine explizite Buildreihenfolge und vier reale JavaScript-/Angular-/Browser-Smokes; zusätzlich bestehende Dokumentprüfungen. Rootskripte brechen bei Fehlern ab. Keine migrierten Nutzdaten oder neue Protokollkompatibilität; DSL-008 kann den Contractsinhalt anschließend kontrolliert erweitern. Ein Toolchainwechsel braucht aktualisierte Pins, Lockfile und dieselben Nachweise. Der branchweise Rückbau betrifft nur neue Entwicklungsdateien, keine Produktionsdaten.

Das System-Chromium ist bewusst nicht durch das npm-Lockfile reproduziert: Pfad und geprüfte Version werden dokumentiert; andere Browserstände sind erneut zu testen. ARM64-Linux ist geprüft, andere Betriebssysteme/Architekturen nicht. Lange Checkoutpfade können das Chromium-Unix-Socketlimit überschreiten. Der Python-Dateiserver ist weder privates HTTPS noch produktive Assetauslieferung. Keine zusätzlichen Infrastruktur- oder Veröffentlichungsrechte.

## Verifikation

Tatsächlich ausgeführt: sauberes `npm ci`, `npm run check`, Productionbuild, echte `Fastify.inject`-Antwort, TestBed und echter Chromiumlauf; Details, Testzahlen, Laufzeiten sowie RED/Negativnachweise im [Handoff](../handoffs/DSL-002.md). Alle Vendorhashes und vier unveränderlichen Baselinehashes geprüft. Das unabhängige Review hat den finalen Stand bestanden; keine Feature-/Geräte-/Deploymentabnahme behauptet.

## Referenzen

- [Architektur-Instructions](../instructions/architecture.md), [ADR-01](ADR-01-modular-monolith.md), [ADR-11](ADR-11-worker-search-variable-viewport.md), [ADR-13](ADR-13-arm64-digest-gitops.md).
- [Architektur 0.2](../ARCHITECTURE.md) §§3/4/10, [Manifest](../planning/work-items.json) DSL-002, [Spezifikation 1.3](../SPECIFICATION.md) (keine Feature-AC-Abnahme).
- GitHub #3: `Schnielz/dream-stream-list`, Issue und die zum Abrufzeitpunkt vorhandenen Kommentare lesend über REST.
- Primärbelege: Angular-CLI 22.2.4 `ng new --help` und generierter `@angular/build:unit-test`-Builder; npm-Registry-Metadaten `@angular/build@22.2.4` / `@angular/compiler-cli@22.2.3` (`npm view … peerDependencies --json`).
- [Offizielle Angular-Skills/Provenienz](../../.agents/upstream/angular-skills/PROVENANCE.md), [README mit ausführbaren Kommandos](../../README.md).
