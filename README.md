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

## Einstieg

- Reproduzierbare Zielruntime: Node.js 24 (Patchversion wird im Workspace-Bootstrap festgehalten); Python 3 für die Baselineprüfung.
- Vor jeder Änderung Root-AGENTS.md und das betreffende Issue lesen. Solange der Workspace nicht eingerichtet ist, werden keine fiktiven npm-Kommandos vorausgesetzt.
- Baseline prüfen: `python3 scripts/check-baseline.py`.
- Ein eigener Branch/Worktree pro Issue; Verträge zuerst, Tests und unabhängiges Review vor Integration.
- Weitere tatsächlich vorhandene Build-/Testkommandos werden mit DSL-002 ergänzt.

Der initiale Baselinecommit gehört zu **DSL-001 / GitHub #2**. Keine Secrets, privaten Roh-Notion-Exporte, Dependencyverzeichnisse oder temporären Screenshots werden importiert.
