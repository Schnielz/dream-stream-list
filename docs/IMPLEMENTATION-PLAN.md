# Online-V1 – kompakter Implementierungsplan

**Ziel:** eine privat nutzbare Onlineversion auf vorhandener Angular/Fastify/SQLite-Basis, danach die ursprüngliche Offline-Vollversion. Maßgeblich: [V1-Scope und Abnahme](V1-SCOPE.md), [ADR-17 (Accepted)](adr/ADR-17-online-first-v1.md), [Arbeitsregeln](WORKTREE-REVIEW-CONVENTIONS.md). Status und Freigaben: [Entwicklungsstand](../development-state.md).

## Vier vertikale Blöcke

Je Block ein Implementierer, ein PR und ein unabhängiges Review; keine PR pro Mikroissue. Verträge zuerst im jeweiligen Block, nicht als große Vorab-Neuentwicklung. Vorhandene Auth-/Storage-/Viewport-Arbeit wiederverwenden.

| Block | Durchgängiges Ergebnis                                                                                                                                             | Abnahme                            | Vorgänger                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- | ----------------------------------------- |
| V1-B1 | Login/Logout und autorisierte Liste vom SQLite-Read bis Angular; Registrierung/Zugang mit vorhandener Kontenbasis, Konto-/Callbacktrennung                         | V1-AC-01, erste Teile 06/07        | vorhandene Basis                          |
| V1-B2 | Erstellen, Lesen, Bearbeiten, Checkbox, Überschriften, Delete und fünf Sekunden Online-Undo; Revision/Precondition und sichere Aufklärung unklarer Ergebnisse      | V1-AC-02, 03, 06, 07               | B1                                        |
| V1-B3 | Mock-Grundbedienung vervollständigen: Auswahl, Einzel-/Mehrfach-Drag, Sortierung, Suche/Treffernavigation, Details, Fokus/Scroll; reales Telefon früh smoke-testen | V1-AC-04, 05, 09                   | B2                                        |
| V1-B4 | Privates nutzbares Release: persistenter Betrieb, HTTPS, Backup/isolierter Restore, kurze Betriebsanleitung und kompletter V1-Smoke                                | V1-AC-08, 09 und Gesamtcheck 01–07 | B3; gesonderte konkrete Betriebsfreigaben |

Lesende Infrastrukturklärung und Gerätesmoke früh in B1/B3 einplanen; B4 darf benötigte Zugänge/Backupplanung nicht erstmals entdecken. Dies erteilt keine Infrastruktur- oder Deploymentfreigabe. Fehlerzustände sind Bestandteil jedes Blocks, kein späteres Zusatzpaket. Finale Vollsuite einmal je endgültigem Codeblock, währenddessen gezielte Tests; Doku-only strukturell prüfen.

## Scope und Abhängigkeiten

- Keine Offline-Outbox, IndexedDB-Konfliktengine, automatisches Replay oder Mehrgeräte-Mergegarantie in V1. Stattdessen ehrlich sichtbarer Netz-/Speicherzustand, atomare Stale-Write-Ablehnung und sichere Reconciliation.
- Undo/Drag und übrige Mock-Grundbedienung bleiben online erhalten; komplexe geräteübergreifende Varianten folgen später. Keine ungefragte UI-Streichung.
- DSL-016 ist pausiert bewahrt, kein V1-Vorgänger. Neue Blockkriterien ersetzen nicht die Erledigungsbedingungen alter Issues.
- [Explizite DSL-Zuordnung](planning/V1-DSL-MAPPING.md): reuse = vorhandene Grundlage, partial = V1-Teilumfang, defer = spätere Vollversion. Das sind Planungslabels, keine GitHub-Statuswerte.

## Historie nur bei Bedarf

[Baseline-/Archivindex](archive/README.md) benennt die unverändert hashgeprüften Vollversionsquellen. Die 42 historischen ACs, der alte 48-Pakete-Graph und der lange [Plan 1.0](archive/IMPLEMENTATION-PLAN-1.0.md) bleiben für später erhalten. Sie sind weder V1-Releasegate noch Pflichtlektüre pro Task. V1-Erfolg ist keine Vollversionsabnahme.
