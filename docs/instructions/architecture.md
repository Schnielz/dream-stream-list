# Architektur-Instructions

Diese Regeln gelten für Architektur-, Schnittstellen-, Persistenz-, Sicherheits- und Betriebsentscheidungen. Vor einer entsprechenden Änderung diese Datei, den [ADR-Index](../adr/README.md) und die betroffenen ADRs lesen. Für neue Arbeit gilt der abgegrenzte [V1-Scope](../V1-SCOPE.md); die lange Spezifikation bleibt Vollversionsreferenz. Eine ADR ist keine Erlaubnis, Anforderungen oder Berechtigungsgrenzen zu ändern.

## Wann ein ADR erforderlich ist

Eine neue ADR oder eine ausdrücklich verknüpfte Ablösung ist erforderlich bei einer dauerhaften Entscheidung über:

- Komponenten-/Modulgrenzen, Runtime, Frameworks oder relevante neue Abhängigkeiten;
- Wire-Verträge, Schemadialekt, Protokollversionierung und Kompatibilität;
- Datenmodell, Migrationen, Synchronisierung, Konflikt-/Retry-/Recoveryregeln;
- Authentifizierung, Autorisierung und Sicherheitsgrenzen;
- einen Leistungsansatz mit architektonischen Folgen;
- Deployment, persistente Daten, Sicherung oder Wiederherstellung.

Triviales Wiring, reine Fehlerkorrekturen, lokale Umbenennungen und gewöhnliche Bibliotheksnutzung benötigen keine künstliche ADR, solange sie eine dokumentierte Entscheidung nicht verändern. Bei unklarer Tragweite begründen, warum eine ADR erforderlich ist oder nicht.

## Inhalt und Lebenszyklus

1. Nächste freie fortlaufende ID im Index bestimmen; vorhandene IDs niemals umnummerieren.
2. `docs/adr/template.md` verwenden und als `docs/adr/ADR-NN-kurzer-titel.md` ablegen.
3. Kontext und relevante Spec-/AC-Referenzen nennen. Alternativen, Begründung, Konsequenzen, Risiken, Verträglichkeit und nötige Verifikation konkret beschreiben.
4. Neue Entscheidungen zunächst `Proposed`; nach der im Auftrag zulässigen Entscheidung und unabhängigem Review `Accepted`. Zusätzliche Rechte, schwierige Infrastruktur-/Hardwaregrenzen oder wesentliche Randfallkomplexität vorher mit Nils klären.
5. Eine entschiedene ADR nicht stillschweigend in eine gegenteilige Entscheidung umschreiben. Neue ADR mit `Supersedes` anlegen und Vorgänger mit `Superseded by` verknüpfen. Sachliche Klarstellungen dürfen mit erhaltener Historie ergänzt werden.
6. Index, betroffene Architektur-/Vertragsdokumente und PR-/Issueverweise aktualisieren. Planung, Entscheidung und tatsächlich bestandene technische Abnahme klar trennen.
7. Reviewer prüft Widersprüche zu Spezifikation, bestehenden ADRs, Migrations-/Rollbackfolgen und den tatsächlich ausgeführten Nachweisen.

Die aus Architekturentwurf 0.2 übernommenen ADRs behalten ihren ausdrücklich bezeichneten Entwurfsentscheidungsstatus. Das Erfassen ihrer Begründung behauptet weder eine neue Produktfreigabe noch bestandene Betriebs-/Gerätetests. Die ursprüngliche Baseline bleibt unverändert prüfbar.

## Zugang für Agenten

- Root-AGENTS.md verweist ausdrücklich auf diese Datei und den ADR-Index. Das ist der portable Einstieg.
- ADRs sind Markdownwissen für die gezielte Lektüre, nicht implizit vollständig injizierter Systemkontext.
- Bei Delegation relevante ADRs/Instructions ausdrücklich lesen und mit dem Issuekontext übergeben; Unteragenten erben nicht automatisch das gesamte gelesene Wissen.
- Zusätzliche `.github/instructions`-/`CLAUDE.md`-Adapter dürfen später auf dieselben Quellen verweisen; keine konkurrierenden Kopien der Architekturregeln pflegen und keine plattformübergreifend identische Discovery behaupten.

## Definition of Done

Bei architekturrelevanten Änderungen ist die ADR samt Verweisen aktuell und reviewt. Außerdem prüfen, ob wiederverwendbare Learnings entstanden sind: Arbeitsabläufe/Pitfalls in den passenden SKILL.md-Dateien, dauerhafte projektweite Regeln knapp in AGENTS.md ergänzen oder präzisieren. Keine Statuschronik, Taskprotokolle oder redundante Kopien erzeugen. Wenn keine erwähnenswerte Erkenntnis entstanden ist, dies im PR-Handoff vermerken statt Dateien nur zum Abhaken zu verändern.
