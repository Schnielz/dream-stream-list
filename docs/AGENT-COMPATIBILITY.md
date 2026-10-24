# Agent-Kompatibilität und Angular-Quellen

## Hermes: dokumentiertes Verhalten

Nach aktueller offizieller Dokumentation lädt Hermes AGENTS.md im Git-Verzeichnisbaum (Root → Arbeitsverzeichnis), mit spezifischeren Regeln später in der Kette. Beim Zugriff auf Unterverzeichnisse können deren Kontextdateien progressiv hinzukommen. Höher priorisierte Kontextdateien können AGENTS.md verdrängen.

Projekt-Skills werden in `.agents/skills` oder `.hermes/skills` erkannt. Native Nutzung erfordert bewusstes Projektvertrauen (`hermes skills trust`); die Beschreibung wird indiziert, der volle Inhalt bei Bedarf geladen. Diese Vertrauensentscheidung wird hier nicht automatisch gesetzt.

Das ist keine Zusage identischer Behandlung aller Copilot-/Claude-Dateien. Für `.github/agents/*.agent.md`, beliebige Instructions und ADRs verwendet das Projekt ausdrücklich referenzierte Quellen und Rollenübergaben. Bei Delegation die relevante Rolle, Skills und ADRs gezielt mitgeben.

**Nachweisgrenze:** Die Dokumentation wurde geprüft. Hermes-CLI ist im Arbeitscontainer nicht vorhanden; Version, Workspace-/Mountsicht und automatische Discovery des tatsächlich laufenden Controllers sind damit nicht verifiziert. Der Runner-Smoke im Agenten-Arbeitspaket muss diese Unterscheidung beibehalten. Ein bloßer Worker-Checkout beweist kein automatisches Controller-Laden.

## Offizielle Angular-Skills: eingeplanter Import

Offizielle Quelle ist das Angular-Team-Repository `angular/skills`, nicht ein ähnlich benanntes Drittanbieterpaket:

- `angular-developer`: Frameworkwissen und Referenzen für Frontendentwicklung.
- `angular-new-app`: Angular-CLI-Bootstrap und Projektstruktur.

Beide werden beim Workspace-Bootstrap projektspezifisch eingebunden. Upstream-Inhalte einschließlich relativer Referenzen und Lizenz unverändert erhalten, Quelle/Commit und Prüfsummen dokumentieren. Kein globaler Installer, keine neue MCP-Verbindung und keine unkontrollierte Übernahme von `latest`. Projektversion/Lockfile und freigegebene Architektur bestimmen die konkrete Angular-Version.

Der eigene `dsl-frontend-dev`-Skill ergänzt Offline-/Sync-/UI-Regeln; er dupliziert nicht das offizielle Angular-Handbuch. Der Validator muss gültige Upstream-Metadaten unterstützen, statt fremde Skills nach unseren kürzeren Beschreibungsregeln umzuschreiben.

Zum Prüfzeitpunkt betrachteter Upstream-Commit: `913120fea5e1dc734f4836c8aebbf79b551db828`. Die Skills sind dadurch eingeplant, nicht bereits installiert oder nativ geladen.

## Primärquellen

```text
https://hermes-agent.nousresearch.com/docs/user-guide/features/context-files
https://hermes-agent.nousresearch.com/docs/user-guide/features/skills
https://github.com/angular/skills
https://github.com/angular/skills/blob/913120fea5e1dc734f4836c8aebbf79b551db828/README.md
https://github.com/angular/skills/blob/913120fea5e1dc734f4836c8aebbf79b551db828/angular-developer/SKILL.md
```
