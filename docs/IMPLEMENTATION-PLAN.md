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

## Ergänzende MVP-Tasks nach der angenommenen Online-V1

Die vier Blöcke oben beschreiben die **bereits angenommene Online-V1**; die neuen Anforderungen sind folgende Produktarbeit und ändern deren historische Abnahme nicht rückwirkend. [Issue #1](https://github.com/Schnielz/dream-stream-list/issues/1) hält die Anforderung fest; das visuelle Finish gehört zur bereits laufenden [UI-Arbeit #107](https://github.com/Schnielz/dream-stream-list/issues/107). **#107 kann unabhängig von S1/S2 weiterlaufen:** S1 muss vor S2 abgeschlossen sein, die vorhandene UI wird parallel poliert; die spätere Streamnavigation wird als Erweiterung in denselben Stil integriert, nicht als zweiter Design-Transfer. Die bisherige Ein-Stream-Ansicht und der bestehende Standardstream bleiben bis zur geprüften Erweiterung nutzbar.

1. **MVP-S1 – Mehrere private Streams pro Benutzer (Daten/Vertrag):** Auf Basis der vorhandenen Konto-/Streamstruktur API-first festlegen, wie eigene Streams angelegt, benannt und gelistet werden. Autorisierung für jede Stream- und Eintragsoperation sowie konten- und streamgebundene Revisionen/Ergebnisse prüfen; vorhandenen Standardstream samt Inhalten migrierbar und unverändert halten. Umbenennen/Löschen und den Umgang mit dem letzten Stream vor Umsetzung bewusst festlegen, nicht still voraussetzen. **Abnahme:** Zwei Streams eines Kontos mit getrennten Einträgen über Reload/Neustart; Fremdkonto-Zugriffe und falsch zugeordnete Writes abgewiesen. Kein Sharing. **Vorgänger:** bestehende B1/B2-Basis; Vertrag vor UI-Anbindung.
2. **MVP-S2 – Streamauswahl in der Oberfläche:** Eine leicht erreichbare, mobil bedienbare Liste/Navigation für eigene Streams anbieten, aktiven Stream eindeutig markieren und einen Wechsel ermöglichen. Leere/Lade-/Fehlerzustände und lange Namen berücksichtigen; ausstehende, unklare Mutationen und ungespeicherte Entwürfe dürfen beim Wechsel weder verschwinden noch im falschen Stream landen. **Abnahme:** Streams erstellen/auswählen/wechseln, aktive Auswahl und Daten nach Reload korrekt; Wechsel bei Draft, Netzfehler und ungeklärtem Write sicher und verständlich. **Vorgänger:** S1; bestehender B3-Interaktionsvertrag.
3. **MVP-UI – Visuelles Finish nach [HTML-Prototyp](../mockups/stream-screen.html):** Die vorhandene GUI hinsichtlich Layout, Abständen, Typografie, Farben, Komponenten und Zustandsdarstellung konsistent und ansprechend ausarbeiten; responsive Darstellung, Kontrast, Tastaturfokus und Touchziele erhalten. Bereits funktionierende Interaktionen (Composer, Suche, Auswahl, Drag, Details, Undo) nicht für Optik opfern; neue Streamnavigation in denselben Stil integrieren, sobald S2 vorliegt. **Abnahme:** Vergleich mit dem Prototyp an Desktop- und Mobil-Viewport sowie Bedienprüfung im Browser und auf dem echten Zieltelefon; keine Regression der vorhandenen Funktionen. **Vorgänger:** vorhandene B3-Oberfläche; **kein Warten auf S1/S2 für laufende #107-Arbeit**, S2 nur für die abschließende Integration der Navigation. Arbeit in #107 nicht doppelt planen.
4. **MVP-Abschluss – integrierte Prüfung:** S1/S2 und das visuelle Finish gemeinsam gegen Kontentrennung, Persistenz, Fehler-/Entwurfszustände, Bedienbarkeit und Prototyp prüfen; offene B4-Betriebs- und Gerätenachweise bleiben als solche sichtbar. Das ist ein künftiges Erweiterungsgate, **keine** nachträgliche Aberkennung der Online-V1-Annahme und **keine** automatische Deployment- oder Produktionsfreigabe. **Vorgänger:** S1, S2 und MVP-UI.

## Scope und Abhängigkeiten

- Keine Offline-Outbox, IndexedDB-Konfliktengine, automatisches Replay oder Mehrgeräte-Mergegarantie in V1. Stattdessen ehrlich sichtbarer Netz-/Speicherzustand, atomare Stale-Write-Ablehnung und sichere Reconciliation.
- Undo/Drag und übrige Mock-Grundbedienung bleiben online erhalten; komplexe geräteübergreifende Varianten folgen später. Keine ungefragte UI-Streichung.
- Mehrere eigene Streams und ihre Auswahl sowie das visuelle Finish sind die ausdrücklich hinzugefügten MVP-Aufgaben. Frühere Ausschlüsse der Mehrstream-UI gelten dafür nicht mehr; Sharing und Offline-Sync sind dadurch nicht freigegeben.
- DSL-016 ist pausiert bewahrt, kein V1-Vorgänger. Neue Blockkriterien ersetzen nicht die Erledigungsbedingungen alter Issues.
- [Explizite DSL-Zuordnung](planning/V1-DSL-MAPPING.md): reuse = vorhandene Grundlage, partial = V1-Teilumfang, defer = spätere Vollversion. Das sind Planungslabels, keine GitHub-Statuswerte.

## Historie nur bei Bedarf

[Baseline-/Archivindex](archive/README.md) benennt die unverändert hashgeprüften Vollversionsquellen. Die 42 historischen ACs, der alte 48-Pakete-Graph und der lange [Plan 1.0](archive/IMPLEMENTATION-PLAN-1.0.md) bleiben für später erhalten. Sie sind weder V1-Releasegate noch Pflichtlektüre pro Task. V1-Erfolg ist keine Vollversionsabnahme.
