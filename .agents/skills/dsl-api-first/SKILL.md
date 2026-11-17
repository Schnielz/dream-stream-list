---
name: dsl-api-first
description: API-Verträge vor Server- und Clientänderungen prüfen.
---

# Dream Stream API-first

## Wann verwenden

**Verwenden bei:** Wire-Änderungen oder konsumierenden Server-/Clientänderungen. **Nicht verwenden für:** interne Refactorings ohne Vertragsauswirkung. Taskbrief und betroffene Abschnitte des [V1-Scope](../../../docs/V1-SCOPE.md) lesen; keine vollständige historische Spezifikation laden.

## Ablauf

1. Route, Request/Response, Fehler, Autorisierungsgrenze und V1-AC bestimmen. Schema, abgeleitete Typen und positive/negative Beispiele zuerst in `packages/contracts`; keine DTO-Kopien.
2. Revision/Precondition, atomare Ablehnung stale Writes, Reload sowie sichere Reconciliation unklarer Ergebnisse API-first festlegen. Keine implizite Retry-/Idempotenzgarantie; Commitidentität und Fehlervertrag müssen nachweisbar sein.
3. Inhalt, Existenz und Ordnung getrennt halten; kein pauschales Stream-Upsert. Online-Undo/Drag nicht streichen. Konkrete Wireverträge erst im zugehörigen Block entscheiden; vorhandene `PUT_CONTENT`-/Syncschemas sind weder implementierte API noch Offlineauftrag.
4. Schema-/Negativtests und Drift prüfen, dann Server/Client mit denselben Exporten. Risikobasiert testen; für Auth, stale Writes und unbekannte Ergebnisse zuerst Regression/Fehlerfall. Servernachweis mit realer Mutation/Autorisierung, nicht nur Schema.

## Pitfalls

Keine „gespeichert“-Anzeige ohne Serverbestätigung. Kommt ein Feld bewusst in ein Schema mit gepinntem Hash (z. B. `sharing-contracts.test.ts`), den Pin nicht neu setzen, sondern genau dieses Feld vor dem Hashen entfernen: Der alte Hash beweist dann, dass sonst nichts driftet. Kein blindes Retry nach verlorener Antwort; uneindeutige Fälle bleiben unbestätigt. Historische Replay-/Snapshotregeln erst bei ausdrücklich beauftragter Vollversionsarbeit aus [Sync-Protokoll](../../../docs/SYNC-PROTOCOL.md) laden.

## Verifikation

Währenddessen fokussierte Tests über tatsächliche Runner; `npm run test:unit` enthält Vertrags-/API-Tests. Finale `npm run check` einmal je endgültigem Codeblock, Doku-only strukturell gemäß [Workflow](../../../docs/WORKTREE-REVIEW-CONVENTIONS.md). Kurzer Handoff mit Vertrags-/Fehlergrenzen, echten Ergebnissen und offenen Nachweisen.
