# ADR-37 – Develop-Push übernimmt die Prüfung eines bereits getesteten PR-Stands

**Status:** Accepted (Nils, 11.12.2026) – Merge von #318 und danach #319 nach grüner CI freigegeben.  
**Datum:** 2026-12-11  
**Entscheidungsgrundlage:** Auftrag von Nils (gehostete GitHub-Minuten senken, #317); Messung der Läufe vom 9. bis 11. Dezember 2026; Auswertung der Merges nach `develop` seit 25. November 2026  
**Supersedes / Superseded by:** ergänzt [ADR-35](ADR-35-homeserver-amd64-ssh-deploy.md), Punkt 1 (Push auf `develop` validiert immer vollständig)

## Kontext

Das private Repo hat im Free-Plan 2.000 gehostete Minuten pro Monat. Ein Lauf kostet rund 28 bis 33 abgerechnete Minuten:

- `validate`: 13 bis 18 Minuten.
- Beide `real-e2e`-Builds: je 6 Minuten.
- `build-amd64`: 3 bis 4 Minuten.

Ein Feature kostet damit zwei volle Läufe: den PR-Lauf und danach den Push-Lauf auf `develop`. Den Release-PR nimmt #317 (Schritt 1) bereits heraus.

Von den letzten 20 Merges nach `develop` hatten 12 exakt den Dateibaum (Git-Tree) des gemergten PR-Kopfs. Der PR-Branch enthielt also schon das aktuelle `develop`. Der Push-Lauf hat dann genau den Code erneut geprüft, den der PR-Lauf schon bestanden hatte.

## Entscheidung

- **Neuer Job `reuse`:** läuft nur bei einem Push auf `develop`, GitHub-gehostet, mit den Rechten `contents: read` und `checks: read`. Er setzt `tested=true` genau dann, wenn alle drei Bedingungen gelten:
  1. Der gepushte Commit ist ein Merge-Commit (`HEAD^2` existiert).
  2. Sein Tree ist identisch mit dem Tree von `HEAD^2`, also dem PR-Kopf.
  3. Die jeweils letzten Check-Runs von GitHub Actions auf diesem PR-Kopf für `validate`, `real-e2e (diagnostic)` und `real-e2e (production)` sind alle `success`.
- **Übersprungene Jobs:** Bei `tested=true` entfallen `validate` und `real-e2e`.
- **`build-amd64` läuft immer.** Es füllt auf Pushes den Layer-Cache für `publish`, und sein Smoke-Test prüft das gehärtete Image.
- **Gate für `publish`:** `publish` läuft nur, wenn `build-amd64` erfolgreich war und
  - entweder `validate` und `real-e2e` erfolgreich waren
  - oder, nur auf `develop`, beide übersprungen wurden und `reuse` `tested=true` gemeldet hat.
    Jedes andere Ergebnis blockiert das Deployment.
- **Fail-safe:** Jeder Zweifel ergibt `tested=false`, und alles läuft: kein Merge-Commit, ein anderer Tree, ein fehlender, fehlgeschlagener oder neu angestoßener Check, ein API-Fehler oder ein ausgefallener `reuse`-Job.
- **Nicht-Ziele:** `main` (Produktion), Pull Requests und `workflow_dispatch` validieren weiterhin immer vollständig. Squash- und Rebase-Merges haben keinen zweiten Elternteil und laufen deshalb vollständig.

## Alternativen

- **Dokumentation per `paths-ignore` überspringen:** verworfen. Unter den letzten 25 PRs war keiner rein dokumentarisch, es gäbe also keine Ersparnis.
- **`validate` auf den Homeserver-Runner verlegen (#317, Schritt 2):** zurückgestellt (Nils, 10.12.2026).
  - Der Celeron N5105 ist deutlich langsamer als die gehosteten Runner.
  - Prod, Staging, Immich und Cert erreichten gemeinsam bereits 6,7 GB Spitzenverbrauch bei 8 GB RAM.
  - PR-Code würde auf dem Heimserver laufen (ADR-35).
- **Nur auf `develop` pushen und PRs nicht prüfen:** verworfen. Fehler würden erst nach dem Merge sichtbar und gingen direkt nach Staging.
- **„Require branches to be up to date“ erzwingen, damit jeder Merge den Tree wiederverwenden kann:** Im Free-Plan gibt es für private Repos keinen Branchschutz. Freiwillig hilft es trotzdem: Ein PR, der vor dem Merge auf das aktuelle `develop` gebracht wird, kostet einen PR-Lauf, aber keinen zweiten Push-Lauf.

## Konsequenzen

- **Ersparnis:** etwa 25 bis 26 Minuten bei jedem wiederverwendbaren Merge (gemessen 12 von 20). Staging steht dann nach rund 5 statt rund 20 Minuten bereit.
- **Mehrkosten:** Der Job `reuse` kostet auf jedem `develop`-Push eine abgerechnete Minute.
- **Restrisiko:**
  - Flakes, die der PR-Lauf zufällig bestanden hat, werden auf `develop` nicht ein zweites Mal gewürfelt.
  - Testergebnisse, die vom Merge-Zeitpunkt statt vom Code abhängen, werden nicht neu ermittelt.
  - `main` validiert vor der Produktion weiterhin vollständig.
- **Rechte:** Neu ist nur `checks: read` für den Job `reuse`. Er liest Check-Runs, startet nichts und schreibt nichts. `actions: read` bleibt verboten.
- **Rückweg:** den Job `reuse` entfernen und `needs: reuse` aus `validate` und `real-e2e` streichen. Die Guard-Tests beschreiben beide Zustände eindeutig.

## Verifikation

- **Ausgeführt:**
  - Das Prüfskript lief lokal gegen echte Merges: `759805a` (#316, gleicher Tree, PR grün) ergab `true`, `0fb4cf2` (#309, anderer Tree) und ein Nicht-Merge-Commit ergaben `false`.
  - Guard-Tests in `scripts/test_runner.py`, `scripts/test_release_guard.py` und `scripts/test_deployment.py` sichern Bedingung, Rechte, Pflicht-Checks und das `publish`-Gate ab. Alle fünf Script-Suiten sind grün.
- **Ausstehend:**
  - Ein echter `develop`-Push mit wiederverwendbarem Tree: `reuse` meldet `true`, `validate` und `real-e2e` sind übersprungen, `publish` deployt Staging.
  - Ein Push mit anderem Tree: Alles läuft.
  - Danach die gehosteten Minuten pro Merge messen.

## Referenzen

- [ADR-35](ADR-35-homeserver-amd64-ssh-deploy.md)
- [ADR-26](ADR-26-self-hosted-pi-runner.md)
- Issue #317; PRs #309, #312, #318
- `.github/workflows/container.yaml` (Jobs `reuse`, `validate`, `real-e2e` und `publish`)
