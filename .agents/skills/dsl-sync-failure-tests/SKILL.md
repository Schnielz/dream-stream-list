---
name: dsl-sync-failure-tests
description: Sync-Fehlerpfade und Replay-Invarianten gezielt testen.
---

# Dream Stream Sync Failure Tests

Dieser Skill prüft Fehlerfolgen mit kontrolliertem Transport, echter lokaler Persistenz und autoritativem Serverzustand. Er liefert keine erfundene Geräte-, Netzwerk- oder Produktionsabnahme und ersetzt nicht die API- oder Backend-Skills.

## Wann verwenden

- **Verwenden bei:** Outbox, Umschlägen, ACK-Verlust, Retry, Tombstone, Undo, Snapshot/Delta, Tab-/Lifecycle-, Logout/Reset- oder Epoch-Änderungen.
- **Verwenden bei:** jeder Änderung, die lokale Absichten, Syncbestätigung oder serverseitige Wiederholungssemantik berührt.
- **Nicht verwenden für:** normale reine UI- oder Einzelfeldtests ohne Persistenz/Transportfolge.
- **Zusätzlich laden:** `dsl-api-first` für Contract-Änderungen und `dsl-backend-dev` bei SQLite- oder API-Mutation.

## Vorbedingungen

1. Root-[Projektregeln](../../../AGENTS.md), [Spezifikation 1.3](../../../docs/SPECIFICATION.md), [Sync-Protokoll 0.2](../../../docs/SYNC-PROTOCOL.md), [Architektur-Instructions](../../../docs/instructions/architecture.md), [ADR-Index](../../../docs/adr/README.md), [ADR-04](../../../docs/adr/ADR-04-separate-sync-commands.md), [ADR-05](../../../docs/adr/ADR-05-current-state-deltas.md), [ADR-06](../../../docs/adr/ADR-06-permanent-replay-metadata.md), [ADR-07](../../../docs/adr/ADR-07-durable-local-intents.md) und [ADR-08](../../../docs/adr/ADR-08-held-delete-explicit-undo.md) lesen.
2. Testdaten deterministisch halten: feste IDs, kontrollierte Servereingangsreihenfolge, kontrollierter Timer/Lifecycle und kein echter Netzwerkzugriff als Ersatz für einen Fehlerfall.
3. Tatsächliche Befehle verwenden: `npm run test:unit`, `npm run typecheck`, `npm run lint` und `npm run check:baseline`; künftige Tests nicht als bereits vorhandene Skripte ausgeben.

## Ablauf

1. **Invariante und Servereingangsfolge benennen.** Schreibe vor Code/Testsetup auf, welche lokale Absicht, welcher gespeicherte Umschlag, welcher Commit, welches verlorene ACK und welche Fremdänderung vorkommen. Gerätezeit darf nie die Gewinnerregel bestimmen.
2. **Dauerhaftigkeit zuerst prüfen.** Lokale Absicht und vollständige Replay-Nutzlast sind vor „lokal gespeichert“ atomar persistiert. Der nächste Umschlag wird vor erstem Senden eingefroren; ein Retry sendet exakt dieselbe Nummer und denselben Digest.
3. **ACK-Verlust als Kette testen.** Committe Umschlag A, verliere dessen Antwort, lasse eine Fremdänderung B committen und retry A. Prüfe den Endzustand: A wirkt genau einmal und der Retry setzt weder alten Text noch altes Delete/Undo erneut durch.
4. **Delete/Undo getrennt testen.** Gehaltenes Delete bleibt bis Timeout/Hintergrund serverseitig unsichtbar und blockiert unabhängige Änderungen nicht. Undo beendet HELD atomar und erzeugt `RESTORE_BATCH`, auch wenn das eigene Delete nie gesendet wurde. Timeout, Hintergrund und Recovery machen HELD genau einmal RELEASED; kein altes Undo-Fenster startet neu.
5. **Snapshot-/Delta-Rennen testen.** Ein Pull/Snapshot ersetzt nur die Serverbasis. Wartende Edit-, Drag-, Create- oder Undo-Absichten, Nutzlasten und ein gespeicherter Umschlag bleiben erhalten; Settlement entfernt nur exakt bestätigte Absichten atomar.
6. **Existenz, Inhalt und Ordnung getrennt testen.** `PUT_CONTENT` ersetzt Text und Checkbox gemeinsam: **kein Feld-Merge**. Ein gewöhnlicher Edit auf Tombstone ist No-op; nur Restore belebt bekannte IDs. `SET_MANUAL_ORDER` kommt nur von Drag, entfernt unbekannte Servereinträge nicht und darf kein **pauschales Stream-Upsert** erzeugen.
7. **Negativfolgen testen.** Prüfe Nummernlücke, gleicher Umschlag mit abweichendem Digest, doppeltes Senden aus zwei Tabs, verspätete Antwort nach Logout/Reset und alte Epoche. Jeder Fall muss eine explizite, nicht destruktive Reaktion haben.
8. **Gezielten Fall und Suite ausführen.** Erst den betroffenen Test, dann `npm run test:unit`; bei TypeScript-Code `npm run typecheck` und `npm run lint`. Dokumentiere RED nur, wenn der neue Test vor der Korrektur tatsächlich wegen der erwarteten Invariante fehlschlug.

## Pflichtmatrix

| Fehlerfolge                                             | Nachweisbarer Sollzustand                                                                          |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Edit commit, ACK verloren, Fremdedit, Retry             | Retry setzt den alten vollständigen Text-/Statusstand nicht erneut durch.                          |
| Delete commit, ACK verloren, fremdes Undo, Retry        | Retry löscht nicht nochmals.                                                                       |
| Undo commit, ACK verloren, fremdes Delete, Retry        | Retry stellt nicht nochmals her.                                                                   |
| Alter Offline-Edit auf Tombstone                        | bestätigter No-op, keine Wiederbelebung.                                                           |
| Offline-Create, Drag, Sync                              | manuelle Position bleibt; unbekannte Neuzugänge bleiben erhalten.                                  |
| HELD Delete plus unabhängiger Edit                      | Edit wird nicht vom Undo-Fenster blockiert.                                                        |
| Fremdes Delete plus lokales Offline-Undo                | ausdrückliches Restore kann als letzter Servereingang wiederherstellen.                            |
| Zwei Tabs, gleichzeitiges Senden, vertauschte Antworten | genau ein Effekt, keine Cursorregression, kein Entfernen eines neueren Umschlags.                  |
| Snapshot mit wartender Queue                            | Basis wird ersetzt, lokale Absichten bleiben erhalten.                                             |
| Reset/Logout/Epochwechsel mit altem Callback            | keine Wiederbefüllung, keine Fremdkontoübertragung und kein blindes Fortsetzen alter Nummerierung. |

## Retry- und Undo-Checkliste

- [ ] **kein TTL-Dedup:** Tombstones, Writer-Watermarks und Replay-Schutz verfallen nicht altersbedingt.
- [ ] Gleiche Nummer + gleicher Digest liefert dieselbe Quittung; gleiche Nummer + anderer Digest mutiert nicht.
- [ ] Retry ist keine neue fachliche Aktion; keine neue Umschlagnummer oder neue Payload für denselben Retry.
- [ ] Text plus Checkbox sind ein vollständiger Stand, **kein Feld-Merge** und kein Server-Toggle.
- [ ] Gewöhnliche Inhalte oder Ordnungs-IDs reaktivieren Tombstones nicht; nur bewusstes Restore kann das.
- [ ] Reihenfolge wird nur bei manuellem Drag übertragen; **kein pauschales Stream-Upsert** und keine Löschung durch fehlende IDs.
- [ ] HELD, UNDONE und RELEASED wechseln atomar; ein Batch besitzt Nutzlast, Referenzreihenfolge und Eigentümer-/Recoveryregeln.
- [ ] Verspätete Antworten prüfen Konto-/Sessiongeneration, Epoche, Umschlagidentität und Cursor, bevor sie lokalen Zustand ändern.

## Pitfalls

- Eine unveränderte zweite Oberfläche beweist nicht, dass ein Delete den Server noch nicht erreicht hat; den Serverzustand bzw. die Mutation selbst prüfen.
- Nur „Retry erfolgreich“ zu testen übersieht die entscheidende intervenierende Fremdänderung nach ACK-Verlust.
- Ein Fake-Timer ohne echte Persistenz beweist keinen Lifecycle-/Recoveryfall. Wo der LocalStore implementiert ist, echte lokale Transaktionen einsetzen.
- Desktopemulation und kontrollierter Transport sind keine Galaxy-S25-, Heimnetz- oder Fünf-Sekunden-Abnahme.

## Verifikation

- `python3 scripts/test-agent-rules.py` prüft die Projekt-Skill-Struktur einschließlich Auswahlbeispiele, Links und Verbote, nicht die spätere Syncimplementierung.
- `npm run test:unit` ist der vorhandene Testbefehl; produktive Syncfälle werden erst mit realer Implementierung ergänzt und dürfen vorher nicht als grün behauptet werden.
- Bei TS-Änderungen `npm run typecheck` und `npm run lint` ergänzen; `npm run check` ist das vollständige vorhandene Gate.
- Handoff listet jede geprüfte Fehlerfolge mit Servereingangsreihenfolge, Persistenz-/ACK-/Retry-Beobachtung, RED/GREEN soweit echt, tatsächlichen Befehlen/Ergebnissen und offenem Geräte-/Betriebsnachweis.
