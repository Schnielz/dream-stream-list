# Entwicklungsstand

**Stand:** 26. Oktober 2026 · Planungsbasis `main` bei `d644862`; kein neuer Produktnachweis durch diese Dokumentänderung.

## Aktuelle Priorität und Freigabe

- Freigegeben ist die Prozessverschlankung und **Online-V1 vor vollständiger Offline-/Mehrgerätebearbeitung**. Einstieg: [V1-Plan](docs/IMPLEMENTATION-PLAN.md), [V1-Scope/Abnahme](docs/V1-SCOPE.md), [Workflow](docs/WORKTREE-REVIEW-CONVENTIONS.md).
- Die frühere Freigabe DSL-001 bis DSL-048 bleibt für die spätere Vollversion erhalten, ist aber keine Pflichtreihenfolge für V1. [Paketzuordnung](docs/planning/V1-DSL-MAPPING.md) trennt reuse/partial/defer; keine alte AC oder Issue gilt dadurch als erledigt.
- ADR-17 ist **Accepted**, nach unabhängigem Review und gezielter Nachprüfung. Die Nutzerentscheidung zur Priorisierung ist kein technischer Abnahmenachweis.
- Änderung von `AGENTS.md` ausdrücklich zusätzlich freigegeben und umgesetzt; strukturelle Abschlussprüfung und unabhängiges Review bestanden.
- Aktuelle Trackeränderungen folgen separat durch den autorisierten Orchestrator. GitHub-Status wurde hier nicht neu abgefragt; [bisherige Übersicht](docs/archive/development-state-before-v1.md) ist nur historische Referenz.

## Erhaltene Arbeit und Grenzen

- Angular/Fastify/SQLite, Verträge, Registrierung, Login, Autorisierung/CSRF und Viewport-Vorarbeit aus der Basis wiederverwenden, nicht neu bauen.
- **DSL-016 pausiert:** unfertiger Passwortreset in Worktree `dsl016` bleibt unangetastet und ist kein V1-Blocker. Keine Übernahme oder Löschung ohne neuen Auftrag.
- Fremde lokale Bootstrapänderungen im Root-Worktree bleiben unangetastet. Dokumentarbeit nur in `online-first-plan` auf `docs/online-first-plan`; kein Produktcode, Commit, Push oder Merge in diesem Auftrag.
- Keine Erweiterung bestehender Deploymentrechte. Private HTTPS-/Persistenz-/Backup-/Restore- und echte Gerätenachweise sind vor privatem Release nötig; die vollen 42 historischen ACs nicht.
- Externe Änderungen nur mit konkretem freigegebenem Ziel, reversibel und Read-back. Kein öffentlicher Cloudflare-Tunnel, kein ungeplanter VPN-Scope, kein Zugriff auf fremde Daten/Dienste.

Status, Freigaben und Blocker hier kurz pflegen; keine Testchronik. Der [historische Plan](docs/archive/IMPLEMENTATION-PLAN-1.0.md) und `docs/planning/work-items.json` bleiben Backlogreferenzen, nicht täglicher Lesepflichtkontext.
