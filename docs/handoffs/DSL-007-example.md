# Kurzer Handoff – Vorlage, kein Ausführungsnachweis

- Block / Issue / V1-AC / ADR und Freigabe:
- Basis, Worktree/Branch, Diff scope (geänderte Pfade):
- Done-Kriterien aus dem Delegationsbrief: Kriterium → Befehl → tatsächliches Ergebnis.
- Echte Befehle → Exit/Ergebnis; fokussierte Tests und finale Codeblock-Suite oder Doku-Strukturchecks. RED/GREEN nur soweit tatsächlich beobachtet/anwendbar:
- Ein unabhängiges Review (Scope, Qualität/Sicherheit) → `pass` / `request_changes`, Evidenz/Blocker; reine Statusdocs ausgenommen:
- Limits: offene Geräte-/Betriebs-/Produktnachweise und nächste Übergabe:
- Learnings: wiederverwendbare Erkenntnis + Zielskill, sonst keine:
- External writes: no external write by leaf agent; Integration bleibt beim autorisierten Orchestrator.

Model selection: `pure-implementation` uses `claude-sonnet` as default; research, architecture/product planning, and independent review are `orchestrator-selected`. Sonnet über die globale Delegationseinstellung, tatsächliche Auflösung prüfen. Keine Modell-/Truständerung durch Leaf-Agenten.
