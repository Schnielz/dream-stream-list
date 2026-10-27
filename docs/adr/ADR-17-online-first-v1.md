# ADR-17 – Online-V1 vor vollständiger Offlineversion

- **Status:** Accepted – Nutzerpriorisierung freigegeben; unabhängiges Review und gezielte Korrekturprüfung bestanden (27. Oktober 2026).
- **Datum:** 26. Oktober 2026
- **Supersedes (für V1):** Offline-/Replaypflicht aus ADR-04 bis ADR-09; Worker-/Vollskalierungspflicht aus ADR-11; vollständige GitOps-/Epoch-Recovery-Abnahmereihenfolge aus ADR-13/ADR-14. Keine vollständige Ablösung dieser Vollversionsentscheidungen.

## Kontext

Die ursprüngliche Offline-/Mehrgerätearchitektur und 48 Mikroarbeitspakete verzögern eine nutzbare erste Version. Angular/Fastify/SQLite, Auth, Verträge und Viewport-Vorarbeit sind vorhanden. Nutzerauftrag: zuerst Online-V1, weniger Pflichtlektüre und Prozessaufwand, ohne unbemerkten Verlust von Bedienfunktionen oder Sicherheit.

## Entscheidung

V1 liefert Online-CRUD, Checkbox, visuelle Überschriften, Sortierung, Suche, Login/Logout und Mock-Grundbedienung inklusive fünf Sekunden Undo und Drag. Keine Offline-Outbox, IndexedDB-Konfliktengine, automatisches Replay oder Mehrgeräte-Mergegarantie. Offline sichtbar, „gespeichert“ nur nach Serverbestätigung. Unklarer Requestausgang wird sicher reconciled, nicht blind wiederholt; nicht aufklärbar bleibt sichtbar unbestätigt.

Atomare Revision/Precondition-Ablehnung plus Reload/bewusste Neubearbeitung schützt vor stale Writes; kein Konfliktmerge. Wireverträge, Ergebnisidentität und Online-Undo werden blockweise API-first definiert. Stale-Clients nach Restore und späte Antworten nach Kontowechsel dürfen keine Daten überschreiben oder leaken.

Vier vertikale Funktionsblöcke, je ein Implementierer und ein unabhängiges Review; reine Statusdocs ohne Review. Risk-based TDD (Regression zuerst; kein künstlicher RED für triviales Wiring), fokussierte Tests währenddessen, finale Vollsuite einmal je endgültigem Codeblock. Doku-only strukturelle Checks. Kurzer Taskbrief und gezielte Abschnitte statt vollständiger Baselines je Schritt.

## Alternativen

- Vollständige Offlineversion zuerst: bewahrt den alten Pfad, verschiebt aber reale Nutzbarkeit und erhöht ungetestete Integrationskomplexität.
- Unversioniertes Online-CRUD mit blindem Retry: weniger Aufwand, aber Lost Updates/Doppelwirkung; verworfen.
- Undo/Drag/Sicherheits- oder Betriebsgates streichen: unnötiger Funktions-/Sicherheitsverlust; verworfen.

## Konsequenzen und Kompatibilität

V1 braucht private HTTPS-Origin, Persistenz, Kontentrennung, konsistentes Backup, isolierten Restore und echten Telefon-Smoke, nicht alle 42 historischen ACs. Keine erweiterten Deploymentrechte. Sicheres Hashing/Cookies/CSRF/Autorisierung, parametrisiertes SQL, Strict types/Lint/Build bleiben. DSL-016 bleibt pausiert bewahrt, kein V1-Blocker.

Vorhandene Implementierungen/Schemas bleiben erhalten; Wiederverwendung ist kein Endpunktnachweis. Offline-/Mehrgerätegarantien und vollständiger ursprünglicher Scope bleiben späterer Backlog. Die vier hashgeprüften Baselines bleiben bytegleich als Referenzen, alte Issues werden nicht als erledigt umdeklariert. ADR-01/02/03/10/12/15/16 gelten weiter; ADR-04–09/11/13/14 werden nur im ausdrücklich genannten V1-Umfang überlagert. Die Entscheidung bestätigt den Plan, keine Produktabnahme.

## Verifikation

[V1-AC-01 bis V1-AC-09](../V1-SCOPE.md) und [DSL-Zuordnung](../planning/V1-DSL-MAPPING.md) prüfen. Strukturtests sichern Baselinehashes, vollständige Zuordnung, Referenzen, Rollen und aktive Regeln. Konkrete Code-/Betriebs-/Gerätenachweise folgen in den Blöcken; diese ADR behauptet keine Ausführung.

## Referenzen

- [Aktueller Plan](../IMPLEMENTATION-PLAN.md), [Workflow](../WORKTREE-REVIEW-CONVENTIONS.md), [Baselineindex](../archive/README.md)
- Betroffene Vollversionsentscheidungen: [04](ADR-04-separate-sync-commands.md), [05](ADR-05-current-state-deltas.md), [06](ADR-06-permanent-replay-metadata.md), [07](ADR-07-durable-local-intents.md), [08](ADR-08-held-delete-explicit-undo.md), [09](ADR-09-active-polling.md), [11](ADR-11-worker-search-variable-viewport.md), [13](ADR-13-arm64-digest-gitops.md), [14](ADR-14-manual-backup-restore-epoch.md)
