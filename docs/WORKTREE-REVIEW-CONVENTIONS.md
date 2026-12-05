# Aktueller Workflow – vertikale Blöcke

Gilt für neue Arbeit am [Online-V1-Plan](IMPLEMENTATION-PLAN.md); [AGENT-WORKFLOW 1.0](AGENT-WORKFLOW.md) ist historische Referenz. Keine Änderung von Rechten, Branchschutz oder automatischer Integration.

## Worktree convention

- **Ein Funktionsblock, ein Branch/Worktree, ein Implementierer.** Mehrere alte DSL-Teilumfänge können in einem Block/PR zusammenkommen; kein eigenes Mikroissue je Schicht. Fremde Worktrees und lokale Änderungen bleiben unangetastet.
- **Model selection:** `pure-implementation` uses `claude-sonnet` as default; research, architecture/product planning, and independent review are `orchestrator-selected`. Sonnet ist global über `delegation.model` gesetzt (Entscheidung Nils); Repository-Rollen pinnen kein Modell. Nach zwei erfolglosen Sonnet-Versuchen plant der Orchestrator neu oder setzt selbst um; tatsächliche Auflösung prüfen.
- Leaf-Agenten pushen/mergen/deployen nicht, schließen keine Issues und ändern weder Rechte noch globale Runtime-/Trustkonfiguration. Integration bleibt beim autorisierten Orchestrator.

## Taskbrief und Lesebudget

Taskbrief in wenigen Zeilen: Ziel/Nicht-Ziele, V1-ACs, Pfade/Vertragsgrenzen, Vorgänger/Freigaben und passende Checks. Zuerst [AGENTS](../AGENTS.md), [Entwicklungsstand](../development-state.md), kurzer Plan; dann nur einschlägige Abschnitte, Issue-Kommentare und Fachskills. Kein komplettes work-items JSON oder lange Spezifikation je Schritt. Unabhängige Reads bündeln, zusammengehörige Änderungen gesammelt statt Einzeilenpatch-Schleifen. Archiv nur für konkrete Fragen.

## Delegationsbrief

Der Delegationsbrief erweitert den Taskbrief um Plan, Done-Kriterien, Stopbedingungen und Rückgabe. Der Orchestrator delegiert erst, wenn der Brief ohne Rückfragen umsetzbar ist. Pflichtteile:

1. **Ziel und Nicht-Ziele** mit V1-AC/ADR-Bezug.
2. **Plan:** nummerierte Schritte mit betroffenen Dateien, Vertragsgrenzen und Reihenfolge (z. B. Contract → Test RED → Server → Client).
3. **Messbare Done-Kriterien:** je Kriterium ein ausführbarer Befehl oder eine konkrete Beobachtung mit erwartetem Ergebnis, etwa `npm test -- apps/api/test/x.test.ts` → Exit 0 und der neue Test war vorher rot. Formulierungen wie „funktioniert“ oder „sauber“ sind keine Kriterien.
4. **Stopbedingungen:** wann der Subagent abbricht und zurückmeldet statt zu improvisieren, etwa bei Spezifikationslücke, Architekturfrage, Scopekonflikt oder fehlender Berechtigung.
5. **Rückgabe:** Handoff mit Kriterium → Befehl → tatsächliches Ergebnis, Diffscope und offenen Punkten.

Der Orchestrator führt die Done-Kriterien nach Rückgabe selbst erneut aus und prüft Diffscope und Diffstat. Bei Auth-, Sync-/Persistenz-, Migrations- und Sicherheitsänderungen liest er den Diff zusätzlich zum unabhängigen Review zeilenweise selbst.

## Checks und ein unabhängiges Review

- Risikobasiertes TDD: Regressionen zuerst; beobachtetes RED → GREEN → REFACTOR für riskante Fach-/Auth-/Persistenz-/Nebenläufigkeitslogik. Triviales Wiring ohne künstlichen RED-Zwang, aber mit passendem Nachweis.
- Während Umsetzung fokussierte Tests. Finale Vollsuite `npm run check` einmal am endgültigen Codeblock; nach nachträglichem Codefix relevante Tests und finale Suite erneut. Strict types/Lint/Build bleiben Gates. Reviewer nutzt passende Checks, dupliziert nicht routinemäßig die Vollsuite.
- Doku-only: `npm run check:baseline`, `npm run check:upstream`, passende Format-/Linkprüfung und `git diff --check`; kein Produktbuild.
- **Ein unabhängiger Reviewer pro Block:** in einem Review zuerst specification fidelity, danach quality and safety. Kein zweiter Reviewer oder zweiter separater Freigabeprozess nötig. Autor reviewt niemals denselben Diff unabhängig.
- Reine Statusdocs brauchen kein Review. Regel-, Skill-, Plan-/Architekturänderungen brauchen weiterhin unabhängiges Review. Fehlende Evidenz für die betroffenen Kriterien ergibt `request_changes`, sonst `pass`.
- Korrekturen nur gezielt; At most six correction rounds/attempts. Danach ungeklärte Scope-/Architektur-/Hardware-/Rechtefragen an Nils eskalieren.

## Kurzer Abschluss

Handoff: Basis/Worktree + Diffscope, AC/ADR-Bezug, tatsächlich ausgeführte Befehle/Ergebnisse, Reviewurteil oder begründete Statusdoc-Ausnahme, Grenzen und nächste Übergabe. Learnings nur bei wiederverwendbarer Erkenntnis in eigenem Projektskill festhalten, sonst keine neuen Learnings. Keine Testchronik in Statusdateien, keine behauptete Telefon-/Betriebsabnahme aus Emulation/CI. Kein alter DSL-Abschluss allein durch einen fertigen V1-Teilumfang.
