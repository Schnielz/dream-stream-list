# V1-B3 – Taskbrief

Basis: `c4c4e786da0e3d0edfa2242a89d1a34a3c343147`, Branch `feat/v1-b3`.

## Ziel und Abnahme

V1-AC-04/05: Mock-V3-Grundbedienung online vervollständigen: getrennte Auswahl/Checkbox, Long-press, Einzel-/Mehrfach-Drag einschließlich Papierkorb, manuelle Sortierung, sichere Suche mit einzelnen Treffern und Navigation ohne Filtern, Details, Inlinebearbeitung und brauchbarer Fokus/Scroll bei variablen Zeilen. Ordnung und Batch-Delete/Undo atomar bestätigen und nach Reload erhalten. V1-AC-06/07 bleiben erhalten: CAS, Konto-/Streamtrennung, keine implizite Wiederholung oder automatische Übernahme eines erhaltenen Entwurfs auf eine neue Basis.

Nicht-Ziele: Deployment/Container/Workflows, Offlineengine, neue Dependencies, historische Vollversionsabnahme. Echter Telefon-Smoke V1-AC-09 bleibt offen und wird nicht durch Desktoptests ersetzt.

## Pfade und Risiken

`packages/contracts`, `apps/api/src/storage/online.ts`, zugehörige API-Tests, Angular-Editor/Session-State und Tests, `e2e-real`, dieser Brief/Handoff und Onlinevertragsdokumentation. Root-Worktree, DSL-016 sowie Release-Dateien bleiben unberührt.

Risiken: fehlende/duplizierte/fremde IDs dürfen keine Löschung bewirken; neue Reihenfolge muss exakte Permutation des lebenden Streams sein. Batch-Delete/Undo darf keinen Teilcommit erzeugen. Verlorenes ACK, Stale-Write und verspätete Antworten dürfen weder optimistisch bestätigte Ordnung noch Konto-Leaks erzeugen. Erhaltene Ordnung braucht explizites Review statt stiller Neubasierung. Pointer-Abbruch darf nicht speichern; Suchtexte bleiben Text, keine HTML-Injektion. Sortierung bedeutet wie im Mock manuelle Reihenfolge, kein erfundener alphabetischer Modus.

## Checks

Pinned Node `24.22.1` / npm `11.19.1` unter `/workspace/projects/.tools/node-v24.22.1-linux-arm64/bin`. Risiko-RED/GREEN: Wire-Schema, echte Fastify-/SQLite-Ordnungs-/Batch-Tests, Client-Recovery/Antwortfencing. Währenddessen fokussierte Vitest/Angular-Checks. Final einmal `npm run check`; zusätzlich `npm run test:e2e:real` als verwalteter Prozess mit echter lokaler HTTPS-API und isolierter SQLite. Kein Commit/Push/Merge; unabhängiges Review erfolgt durch Integrator.
