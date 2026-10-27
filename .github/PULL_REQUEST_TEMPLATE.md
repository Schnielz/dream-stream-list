<!-- workflow: online-v1 -->

## Scope

- Block / V1-AC / ADR, Diff scope und Nicht-Ziele:

## Evidence

- Fokussierte Tests und tatsächliche Ergebnisse:
- RED/GREEN soweit anwendbar; bei trivialem Wiring/Doku kein erfundener RED:
- Finale Vollsuite einmal am endgültigen Codeblock; Doku-only strukturelle Checks:

## Definition of Done

- [ ] Taskbrief, Freigaben und Kriterien erfüllt; keine zusätzlichen Rechte/Deployment-/Truständerungen.
- [ ] Grenzen und Learnings angegeben; kein alter DSL-Abschluss durch V1-Teilumfang.

## Independent review

- [ ] Ein unabhängiger Reviewer prüft Scope und Qualität/Sicherheit; `pass` / `request_changes`.
- Reine Statusdocs: Review nicht nötig; Regel-/Plan-/Architekturänderungen nicht ausgenommen.
- Reviewnachweis/Blocker:

## Handoff and integration

- Worktree/branch:
- Kurzer Handoff: Basis, Diffscope, echte Checks, Grenzen, nächste Übergabe.
- Externe Writes: keine durch Leaf-Agenten; Integration nur durch autorisierten Orchestrator.
