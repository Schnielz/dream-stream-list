# V1-B2 Taskbrief

- Basis: `aee8f16`, Branch `feat/v1-b2`, ausschließlich dieser Worktree.
- Ziel: V1-AC-02/03/06/07 durch API/SQLite/Angular: Create, ganze Inhalte bearbeiten (Text/Checkbox), visuelle Überschrift, Delete, fünf Sekunden bestätigtes Online-Undo; atomare Precondition und sichere Ergebnisaufklärung.
- Nicht-Ziele der Implementierung: B3 Drag/Suche/Mehrfachauswahl, Offlineengine, Infrastruktur, Deployment; Root und DSL-016 bleiben unangetastet. Commit/Push/Merge waren aus der Autorarbeit ausgenommen und sind anschließend für die Integration des geprüften B2 ausdrücklich autorisiert.
- Pfade: gemeinsame Verträge, API/Storage, Angular-Adapter/Zustand/UI, echte SQLite/API- und HTTPS-Browsertests.
- Risiken: verlorene Antwort/verspäteter Request, stale Writes und Undo, Sitzungswechsel, Restore alter Revisionen. Ergebnisidentität darf nicht durch Textvergleich ersetzt werden.
- Checks: fokussierte tatsächliche RED/GREEN-Läufe, echte temporäre SQLite-Dateien, HTTPS/Chromium gegen echte API, final `npm run check`; separates unabhängiges Review und reale Geräte-/Betriebsgates bleiben erforderlich.
