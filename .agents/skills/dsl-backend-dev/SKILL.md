---
name: dsl-backend-dev
description: Backend- und SQLite-Änderungen invariantenfest umsetzen.
---

# Dream Stream Backend Development

Dieser Skill führt serverseitige Änderungen in Fastify-, Domain- und SQLite-Grenzen aus. Er verlangt reale temporäre SQLite- und Fastify-Injection-Tests statt einer vollständig gemockten Datenbank; er implementiert selbst keine neue Produktanforderung.

## Wann verwenden

- **Verwenden bei:** Änderungen unter `apps/api`, SQL-Repositories, Migrationen, Authentifizierung, Streamautorisierung, Sync-Mutation oder Delta-/Snapshot-Lesen.
- **Verwenden bei:** jeder Persistenz- oder Sync-Arbeit zusammen mit `dsl-sync-failure-tests`.
- **Nicht verwenden für:** reine Vertragsdefinitionen ohne Serververhalten; zuerst `dsl-api-first` verwenden.
- **Nicht verwenden für:** Host-, Docker-, DNS-, Proxy- oder Deploymentänderungen; diese sind nicht durch diesen Skill freigegeben.

## Vorbedingungen

1. Root-[Projektregeln](../../../AGENTS.md), [Architektur-Instructions](../../../docs/instructions/architecture.md), [ADR-Index](../../../docs/adr/README.md), [ADR-02](../../../docs/adr/ADR-02-sqlite-wal.md), [ADR-03](../../../docs/adr/ADR-03-streams-memberships.md), [ADR-04](../../../docs/adr/ADR-04-separate-sync-commands.md), [ADR-05](../../../docs/adr/ADR-05-current-state-deltas.md), [ADR-06](../../../docs/adr/ADR-06-permanent-replay-metadata.md) und [ADR-12](../../../docs/adr/ADR-12-cookie-auth-security.md) lesen.
2. Für eine Wire-Änderung zuerst `dsl-api-first` anwenden: Schema, Beispiele und Fehlervertrag in `packages/contracts` vor Servercode.
3. `package.json` prüfen. Echte Befehle sind derzeit `npm run test:unit`, `npm run typecheck`, `npm run lint`, `npm run build:api` und `npm run check:baseline`.

## Ablauf

1. **Modulgrenze festlegen.** HTTP-Handler validieren und übersetzen; Fachlogik kennt weder Fastify-Request noch SQL; Storage-Repositories kapseln parametrisiertes SQL. `GET /health` bleibt ein öffentlicher Health-Smoke und beweist keine Readiness, Persistenz oder Autorisierung.
2. **RED mit realer Grenze schreiben.** Für Serververhalten `Fastify.inject` verwenden; für Storage/Migration eine temporäre SQLite-Datei mit echten Transaktionen. Der RED-Fall muss die erwartete fachliche Verletzung zeigen, nicht eine fehlende Testeinrichtung.
3. **Schema und Migration prüfen.** Migrationen sind versioniert, transaktional und vor Readiness vollständig. Aktivieren von WAL und Foreign Keys, Schema-/Migrationsfehler und Wiederöffnen gezielt prüfen. Kein ORM-/Paket- oder Infrastrukturrefactoring ohne Auftrag.
4. **Schreibtransaktion eng halten.** In derselben kurzen Schreibtransaktion Streammitgliedschaft, Sitzung-/Authentifizierungsgeneration, Umschlagfortschritt und Payload-Digest erneut prüfen; dann Mutation, Revision, Watermark und Quittung gemeinsam committen. Bei Fehler rollback ohne Fortschrittsänderung.
5. **Keine Arbeit unter Schreiblock verstecken.** Vor einer DB-Schreibtransaktion Requestgröße, Schema und teure Vorarbeit prüfen; nach Commit antworten. Es gibt **keine Hash-/Netzwerkarbeit unter DB-Schreiblock** und keine zweite unabhängige Writerinstanz.
6. **Fachliche Datenregeln bewahren.** Streams und Mitgliedschaften sind eigene Entitäten; jede Lese-/Schreiboperation autorisiert Konto, Stream und Entry-Zugehörigkeit. IDs, Typ, Stream und `createdAt` bleiben unveränderlich. SQL ist parametrisiert; Eintragstexte, Passwörter, Cookies und Tokens erscheinen nicht in Logs oder Fixtures.
7. **Sync-Mutationen getrennt implementieren.** `PUT_CONTENT` ersetzt Text plus Checkbox gemeinsam, nie als Feld-Merge oder Toggle. Tombstones bleiben für bekannte gelöschte IDs; nur `RESTORE_BATCH` darf sie wieder aktivieren. `SET_MANUAL_ORDER` hängt unbekannte aktive IDs hinten an und darf Abwesenheit nicht als Delete lesen. Es gibt **kein pauschales Stream-Upsert**.
8. **GREEN und Regressionen prüfen.** Zuerst den gezielten Test, dann `npm run test:unit`; bei TS/API-Code `npm run typecheck`, `npm run lint` und bei Bedarf `npm run build:api` ausführen. Nur reale Ausgabe berichten.

## SQLite- und Transaktionscheckliste

- [ ] WAL und Foreign Keys sind in echter temporärer SQLite-Prüfung aktiviert; Live-DB liegt nicht auf einem Netzwerkdateisystem.
- [ ] Registrierung erzeugt Benutzer, Standardstream und Eigentümer-Mitgliedschaft atomar.
- [ ] Jeder mutierende Sync-Commit prüft Authentifizierungsgeneration und Berechtigung innerhalb derselben Transaktion.
- [ ] `n = h + 1` mutiert und schreibt Zustand/Revision/Watermark/Digest/Quittung zusammen; `n = h` mit gleichem Digest gibt dieselbe Quittung zurück; Lücken und Digestabweichungen mutieren nicht.
- [ ] Fachliche No-ops werden bewusst bestätigt; fehlerhafte Umschläge rollen vollständig zurück.
- [ ] Keine Hash-/Netzwerkarbeit unter DB-Schreiblock; SQL ist parametrisiert und Transaktionen kurz.
- [ ] Snapshot/Delta liest einen konsistenten Stand; lokales Queue-Settlement gehört nicht in den Serverpull.

## Pitfalls

- Ein 200er von `GET /health` beweist weder SQLite-Readiness noch ein funktionierendes Sync-Protokoll.
- Vorab geprüfte Sitzung oder Mitgliedschaft genügt nicht: Passwort-Reset und Rechtewechsel müssen innerhalb der Mutation erneut geprüft werden.
- Eine fehlende ID in einer Ordnungsfolge ist kein Delete; ein normaler Edit auf Tombstone ist kein Restore.
- Eine neue Backendwriterinstanz, ein pauschales Stream-Upsert oder ein zeitlich ablaufender Wiederholungsschutz ändern die entschiedene Architektur und benötigen eine neue Entscheidung.

## Verifikation

- `python3 scripts/test-agent-rules.py` prüft die strukturelle Handlungsfähigkeit dieses Skills, nicht das künftige Backend.
- `npm run test:unit` ist der vorhandene Unit-/Fastify-Smoke; ergänzte Backendtests müssen echte temporäre SQLite-Transaktionen und `Fastify.inject` verwenden.
- Für geänderten TypeScript-/API-Code `npm run typecheck`, `npm run lint` und `npm run build:api` ausführen; `npm run check` deckt das volle vorhandene Gate ab.
- Handoff enthält Migration/Rollbackauswirkung, Transaktions- und Autorisierungsnachweis, RED/GREEN soweit tatsächlich beobachtet, Befehle/Ergebnisse und ausstehende ARM64-/Host-/Gerätenachweise.
