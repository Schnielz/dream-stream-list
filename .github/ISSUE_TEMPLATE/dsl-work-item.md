---
name: DSL vertical block
about: Bounded V1 block or documentation change
---

<!-- workflow: online-v1 -->

## Goal and non-goals

- Ziel/Nicht-Ziele, betroffene V1-ACs und Pfade:
- Alte DSL-Teilumfänge (keine automatische Issue-Erledigung):

## Definition of Ready

- [ ] Ein vertikaler Block, ein Branch/Worktree, ein Implementierer.
- [ ] Vorgänger/Freigaben, betroffene Verträge/ADRs und passende Checks benannt; kein vollständiger Baseline-Leseauftrag.
- Model selection: `pure-implementation` uses `claude-sonnet` as default; research, architecture/product planning, and independent review are `orchestrator-selected`. Nach zwei erfolglosen Sonnet-Versuchen plant der Orchestrator neu oder setzt selbst um.
- [ ] Delegationsbrief vollständig: Plan mit Schritten/Dateien, messbare Done-Kriterien (Befehl → erwartetes Ergebnis), Stopbedingungen, Rückgabeformat.
- [ ] Keine zusätzlichen Infrastruktur-/Deployment-/Runtime-/Berechtigungsaktionen impliziert.

## Acceptance criteria and verification

- Beobachtbares Ergebnis und wichtiger Fehlerfall:
- Messbare Done-Kriterien (Befehl/Beobachtung → erwartetes Ergebnis):
- Geplante fokussierte Checks; finale Vollsuite nur am Codeblock, Doku-only strukturell:

## Definition of Done

- [ ] Kriterien und tatsächliche Checks belegt; RED/GREEN nur soweit anwendbar und beobachtet.
- [ ] Ein unabhängiges Review für den Block; reine Statusdocs ausgenommen.
- [ ] Kurzer Handoff mit Diffscope, Grenzen und Learnings; keine fremden Änderungen/Secrets.
- [ ] Leaf-Agenten schließen/mergen/pushen/deployen nicht.
