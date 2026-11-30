# ADR-35 – Deployment auf den Homeserver: amd64, `<branch>-<sha>`-Tags und Deploy per Forced-Command-SSH

**Status:** Accepted (Nils, 30. November 2026)  
**Datum:** 2026-11-30  
**Entscheidungsgrundlage:** Ausfall der USB-Datenplatte des Raspberry Pi 5; Homelab-Migrationsplan (privates Repo, Schritte 3.8, 3.10/3.10b, 4.x); Entscheidungen von Nils vom 30. November 2026: Produktion auf Port 443 mit neuer Origin, Staging mit eigenem MinIO-Bucket, Workflow nach Homelab-Plan (amd64, `<branch>-<sha>`-Tags, SSH-Deploy, neuer Branch `develop` für Staging), CI-Runner mit rootless Docker statt Host-Socket  
**Supersedes / Superseded by:** Löst für den Auslieferungsweg [ADR-13](ADR-13-arm64-digest-gitops.md) (ARM64, Digest-GitOps über Portainer), [ADR-22](ADR-22-automatic-main-promotion.md) (Promotion über den `deploy`-Branch) und [ADR-26](ADR-26-self-hosted-pi-runner.md) (Pi-Runner über `DSL_RUNNER`) ab. Die automatische Main-Promotion aus ADR-22 und die #118-Quarantäne bleiben inhaltlich bestehen, nur über den neuen Weg.

## Kontext

Dream Stream List lief auf dem Raspberry Pi 5 unter `https://dream-stream.example.com:8443`. CI baute ARM64-Images, schrieb das Digestpaar in `ops/compose.production.yaml` auf dem `deploy`-Branch, und Portainer pollte diesen Branch. Der optionale Pi-Runner (ADR-26) lief mit rootless Docker neben den Produktivdiensten.

Die USB-Datenplatte des Pi ist ausgefallen. Die Dienste ziehen auf einen neuen Mini-PC `homeserver` (Debian 13, amd64, LAN 192.168.1.30, Tailscale). Dort sind bereits eingerichtet:

- Caddy mit Let's Encrypt (Cloudflare DNS-01) im externen Docker-Netz `edge`, Routen `dream-stream.example.com` → `dsl-prod-web:8080` und `dream-stream-staging.example.com` → `dsl-staging-web:8080`.
- `homelab-apply <stack>`: rendert `stacks/<stack>/compose.yml` aus dem privaten Repo `Schnielz/homelab-apps` mit `/srv/<stack>/.env` und `.deploy.env`, prüft das Ergebnis gegen eine jq-Policy und deployt nur die gerenderte Konfiguration.
- `homelab-ctl deployer`: Forced Command des SSH-Benutzers `deployer` (nicht in der Gruppe `docker`). Er akzeptiert nur `deploy <dsl-staging|dsl-prod|cert-platform> <tag>` mit Tag `^[a-z0-9._-]+$`, schreibt `IMAGE_TAG=<tag>` und ruft `homelab-apply` auf.
- Ephemere Runner-Container (`myoung34/github-runner`, Labels `self-hosted, Linux, X64, homeserver`) am **rootless** Docker-Daemon des Benutzers `ci-runner`. Geprüft: Sie sehen keine Produktivcontainer. Der Deploy-Schlüssel liegt schreibgeschützt unter `/deployer/id_ed25519`, der gepinnte Hostschlüssel unter `/deployer/known_hosts`.

Ein Teil des bisherigen Weges passt nicht mehr: keine ARM64-Hardware, kein Portainer, kein `deploy`-Branch als Quelle. AGENTS.md und ADR-26 verbieten CI den Zugriff auf den Produktiv-Docker-Socket. Die ersten Runner auf dem Mini-PC hatten genau diesen Socket; Nils hat deshalb rootless Docker für die Runner entschieden.

## Entscheidung

1. **Trigger und Umgebungen:** `push` auf `main` (Produktion, Stack `dsl-prod`, GitHub-Environment `production`) und `develop` (Staging, Stack `dsl-staging`, Environment `staging`), dazu `pull_request` und `workflow_dispatch`. Pull Requests validieren und bauen nur.
2. **Gehostete Prüfung:** `validate` (inklusive Playwright mit `--with-deps`) und `build-amd64` laufen auf `ubuntu-24.04`. `build-amd64` baut beide Images nur für `linux/amd64`, ohne QEMU, mit `load: true`, prüft das Compose-Referenzmodell und startet den gehärteten Smoke-Test (`scripts/smoke-containers.py`). Pull Requests, auch aus Forks, erreichen den self-hosted Runner nie.
3. **Self-hosted nur für `publish`:** nur bei Push/Dispatch auf `main` oder `develop` in `Schnielz/dream-stream-list`, auf `[self-hosted, Linux, X64, homeserver]`. Rechte: `contents: read`, `packages: write`. `concurrency: deploy-<branch>` ohne Abbruch laufender Deployments, mit `queue: max`, damit beim Bauen außer der Reihe kein neuerer Lauf verworfen wird.
4. **Tags:** beide Images als `ghcr.io/schnielz/dream-stream-list:<branch>-<sha>` und `ghcr.io/schnielz/dream-stream-list-api:<branch>-<sha>` (voller 40-stelliger SHA, Kleinbuchstaben, `^[a-z0-9._-]+$`). Keine beweglichen Tags (`latest`, `stable`); das Stack-Manifest verlangt `IMAGE_TAG`.
5. **Deploy:** `scripts/homeserver-release.sh deploy` prüft, dass beide Images in GHCR existieren, liest den Branch-Head erneut und überspringt das Deployment, wenn ein neuerer Commit den Lauf überholt hat. Erst dann ruft es `ssh -i /deployer/id_ed25519 -o IdentitiesOnly=yes -o UserKnownHostsFile=/deployer/known_hosts -o StrictHostKeyChecking=yes -o BatchMode=yes deployer@192.168.1.30 "deploy dsl-<env> <branch>-<sha>"` auf. Der einzige Weg in die Produktion ist damit der Forced Command `homelab-ctl` → `homelab-apply` mit Policyprüfung.
6. **Manifeste:** Die maßgeblichen Deploy-Manifeste liegen in `Schnielz/homelab-apps` (`stacks/dsl-prod`, `stacks/dsl-staging`). `ops/compose.production.yaml` bleibt als geprüftes Härtungs-Referenzmodell (jetzt `linux/amd64`), das CI validiert und aus dem die Stacks abgeleitet sind. Es ist kein Deploy-Manifest mehr.
7. **Stillgelegt:** `deploy`-Branch-Update, Portainer-Weg, `scripts/release-preflight.sh`, die Runnerwahl über `DSL_RUNNER` und der Pi-Runner unter `ops/runner/`. `scripts/guard-release-tags.*` bleibt nur für den lesenden Shadow-Diagnoseworkflow erhalten.

Nicht-Ziele: keine Änderung an `homelab-ctl`, `homelab-apply`, Caddy, DNS oder Host. Kein Datenumzug in diesem PR (der Restore des Backups vom 24. November 2026 ist ein eigener Betriebsschritt). Kein Branchschutz und keine Environment-Regeln; die richtet Nils nach dem Merge ein.

## Alternativen

- **Runner am Root-Docker-Socket des Mini-PC** (erster Stand von Schritt 3.10): einfach, aber CI hätte Root-gleiche Rechte über die Produktivcontainer. Verstößt gegen AGENTS.md und ADR-26. Verworfen.
- **Alles gehostet, Deploy per Tailscale oder offenem SSH aus GitHub:** braucht ein Tailscale-Authkey- oder SSH-Secret in GitHub und eine eingehende Verbindung zum Heimnetz. Größere Angriffsfläche. Verworfen.
- **Alles self-hosted (auch `validate`):** spart Minuten, aber der ephemere Runner-Container hat keine Playwright-Systembibliotheken, und Pull-Request-Code würde auf dem Heimserver laufen. Verworfen.
- **GitOps-Pull wie bisher (Manifest-Branch, Portainer oder Watchtower):** kein Portainer mehr vorhanden, und die Policyprüfung von `homelab-apply` wäre umgangen. Verworfen.
- **ARM64 beibehalten:** keine ARM64-Zielhardware mehr. Verworfen.
- **Digest statt Tag im Deploy-Aufruf:** `homelab-ctl` akzeptiert nur `^[a-z0-9._-]+$`, also keinen Digest mit `:`. `<branch>-<sha>`-Tags werden je Commit einmal geschrieben; der Restfall eines überschriebenen Tags ist unten genannt.

## Konsequenzen

- Die Produktions-Origin wechselt von `https://dream-stream.example.com:8443` auf **`https://dream-stream.example.com`** (Port 443). Staging ist **`https://dream-stream-staging.example.com`**. Neue Origin bedeutet: Cookies, PWA-Installation und Push-Abos der alten Origin gelten nicht weiter; Nutzer melden sich neu an und installieren die PWA neu.
- Staging deployt bei jedem Push auf `develop`, Produktion bei jedem Push auf `main`. Ein Branch `develop` muss existieren, sonst gibt es kein Staging.
- Die Runner-Container teilen sich die Hardware mit der Produktion (Limits im `user-<uid>.slice` von `ci-runner`). Workflow-Code von `main`/`develop` läuft auf dem Heimserver mit GHCR-Schreibrecht für die Dauer des Jobs. Er kann aber nur über den Forced Command deployen und sieht weder Produktivcontainer noch Volumes.
- Gehostete Minuten: `validate` und der amd64-Build bleiben gehostet. Ohne QEMU ist der Build deutlich günstiger als der bisherige emulierte ARM64-Build.
- Restrisiken: Ein erneuter Lauf desselben Commits pusht denselben Tag mit möglicherweise nicht bitgleichem Image neu. Der Tag-Guard aus ADR-22 fällt für diesen Weg weg, weil Reruns sonst unmöglich wären. Ein erfolgreicher Job belegt nur, dass `homelab-apply` erfolgreich zurückkam, nicht die fachliche Gesundheit der App. Kein automatischer Rollback; Rollback heißt, einen älteren Tag per `deploy` erneut auszurollen (bei Schemaänderungen nur mit Backup).
- Rollback dieser Entscheidung: Workflow auf den vorherigen Stand zurücksetzen. Ohne Pi gibt es dafür aber kein Ziel mehr.

## Verifikation

In diesem PR ausgeführt:

- `python3 -m unittest discover -s scripts -p 'test_*.py'`. Neue Guards: gehostetes `validate`/`build-amd64`, self-hosted nur für `publish`, nie für Pull Requests oder Forks, kein Docker-Socket in CI, nur amd64 ohne QEMU, Tagformat, Prüfung auf überholten SHA vor dem Deploy, Deploy nur über den Forced Command (Skript mit gestubbten `git`/`docker`/`ssh` getestet), minimale Rechte (`contents: read`, `packages: write`).
- `npm run check`.
- CI des Pull Requests: `validate` und `build-amd64` auf GitHub-gehosteten Runnern.

Offen, erst nach dem Merge prüfbar:

- Erster `publish`-Lauf auf dem Homeserver-Runner (Push auf `develop` bzw. `main`), Images in GHCR, `homelab-apply` erfolgreich, App unter beiden Origins erreichbar.
- GitHub-Environments `production`/`staging` und Branchschutz für `main`/`develop` (Nils).
- Repository-Variable `DSL_RUNNER` löschen.

## Referenzen

[ADR-13](ADR-13-arm64-digest-gitops.md), [ADR-22](ADR-22-automatic-main-promotion.md), [ADR-26](ADR-26-self-hosted-pi-runner.md), [ADR-10](ADR-10-private-https-origin.md) (eine stabile Origin), [Betrieb: Self-hosted Runner](../operations/SELF-HOSTED-RUNNER.md), [Compose-Deployment](../COMPOSE-DEPLOYMENT.md). Privat: `Schnielz/homelab-apps` (`stacks/dsl-prod`, `stacks/dsl-staging`), Homelab-Migrationsplan Schritte 3.8 (`homelab-ctl`), 3.10b (rootless Runner), 4.7 (Caddy-Routen).
