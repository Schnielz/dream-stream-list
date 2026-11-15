# Featureliste pflegen

Die Produktübersicht ist der vorhandene Dream-Stream-Stream **„Dream Stream List“**, Eigentümer **Nils**, ID **`stream-c8497a5b-05b6-4461-9f5d-126d3c0722d7`**. Die drei vorhandenen Überschriften heißen exakt **„Fertige Features“**, **„Laufende Entwicklung“**, **„Geplante Features“**. Keine zweite Liste, kein generierter Repository-Snapshot und keine Produktübersicht hinter dem Profilbild.

## Verbindliche Entwicklungsübergänge

Der autorisierte Orchestrator pflegt die Liste per bestehendem Dream-Stream-MCP bei **neuer Anforderung**, **Arbeitsbeginn**, **Integration** und **Abnahme**; Implementierer und Reviewer geben die nötigen Fakten im Handoff mit. Leaf-Agenten ändern keine externen Listen oder Hermes-Jobs. GitHub-Issue/Kommentare, tatsächlich integrierter Main-Commit/PR und Nils' explizite Abnahme sind die Nachweise, nicht ein altes Planungslabel. `development-state.md` dokumentiert technische Grenzen und offene Aufgaben bei Nils, ersetzt aber nicht die Featureliste.

- **Fertige Features:** integriert und ausdrücklich angenommen. Quellen (Issue/PR, gegebenenfalls Abnahmedatum) erhalten.
- **Laufende Entwicklung:** tatsächlich begonnene Arbeit; integrierte Features mit offener Telefonabnahme kurz **„Abnahme offen“** kennzeichnen, nicht als angenommen darstellen. Die Einzelheiten stehen im verlinkten Issue („Telefonabnahme offen“).
- **Geplante Features:** akzeptierte, noch nicht begonnene Anforderungen und späterer Vollversionsbacklog. Pausiertes ausdrücklich **„pausiert“** nennen. Historische DSL-Pakete sind kein laufendes MVP; V1-Teilumfang schließt kein Vollversions-Issue automatisch.

Vor dem Schreiben den exakten Zielstream und alle vorhandenen Einträge lesen. Bestehende Eintrags-IDs, fremde Ergänzungen und Quellen erhalten; vorhandenes Feature anhand seiner Quellen zuordnen statt doppelt anlegen. Nur begründete Status-/Text-/Positionsänderungen und neue Anforderungen schreiben, keine stillen Löschungen und keine Änderungen an fremden Streams. Bei unklarer Zuordnung Nils fragen. Nach jedem Schreiben den **exakten Zielstream zurücklesen** und Inhalt/Reihenfolge kontrollieren. Keine private Listeninhalte als Repository-Fixture oder Log kopieren.

Pro Feature nur einen prägnanten Funktionstitel mit **bevorzugt 3–4, maximal 8 Wörtern ohne URL**, dazu genau einen passenden direkten GitHub-Link. Keine Beschreibungssätze oder Fortschrittsabsätze. Status möglichst durch den Abschnitt ausdrücken; nur entscheidende Kurzlabels wie „pausiert“ oder „Abnahme offen“ innerhalb der acht Wörter ergänzen. Technische Details, CI-Nachweise und Chronik gehören ins Issue. Nach dem Read-back URLs entfernen und Wortzahl per Whitespace-Trennung programmatisch prüfen; auch der stündliche Abgleich darf das Limit nicht überschreiten.

## Stündlicher Sicherheitsabgleich

Der bisherige Hermes-Snapshot-Job wird **ersetzt, nicht dupliziert**: stündlich die obigen drei Abschnitte gegen GitHub/Main/Abnahmen abgleichen. Übergangspflege bleibt primär; der Job ist nur der Sicherheitsabgleich, kein Echtzeitdienst. Die Konfiguration und ihr Read-back gehören zum autorisierten Orchestrator außerhalb des Repositories. Kein neuer Token, keine erweiterten Rechte und keine Secrets im Repository. Fehlt Zugriff, Abgleich als **blockiert** melden; bei unklarem Schreibausgang zuerst gezielt zurücklesen, kein blindes Retry und keine falsche Erfolgsmeldung. Ein Job-Exit allein belegt keinen erfolgreichen Listenabgleich.

## Historie und Regressionen

Issue [#219](https://github.com/Schnielz/dream-stream-list/issues/219) ersetzt die frühere Roadmap-UI, Datenmodule, Generator und deren Checks. Historische ADRs werden nur mit einem Ablösungshinweis ergänzt; die hashgeprüften [Baseline-/Archivquellen](archive/README.md) bleiben bytegleich. `npm run check:feature-list` verhindert aktive Wiedereinführung der entfernten Artefakte/Kommandos und prüft diese Pflegepflicht. Historische Erwähnungen in ADRs und Archiven sind ausdrücklich erlaubt. Produktstände stehen nicht in Skills oder Rollen.
