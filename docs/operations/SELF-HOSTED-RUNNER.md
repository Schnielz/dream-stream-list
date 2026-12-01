# Self-hosted Runner auf dem Pi 5

> **Stillgelegt am 30. November 2026 ([ADR-35](../adr/ADR-35-homeserver-amd64-ssh-deploy.md)).** Der Pi-Runner (`ops/runner/`) und die Repository-Variable `DSL_RUNNER` werden nicht mehr verwendet; die Variable kann gelöscht werden. CI-Prüfung läuft GitHub-gehostet, nur `publish` läuft auf ephemeren Runner-Containern auf dem Homeserver (Labels `self-hosted, Linux, X64, homeserver`) am rootless Docker-Daemon des Benutzers `ci-runner`, ohne Zugriff auf den Produktiv-Socket. Deren Einrichtung ist im privaten Homelab-Repo dokumentiert. Der Text unten ist historisch.

Grundlage: [ADR-26](../adr/ADR-26-self-hosted-pi-runner.md), Issue #150. Einrichtung auf dem **Pi-Host** macht Nils. Hermes hat dort keinen Zugriff und keinen Docker-Socket.

## Was entsteht

- Benutzer `gha-runner` mit Home `/mnt/usb1/github-runner` (SSD, `chmod 750`). Er ist **nicht** in der Gruppe `docker`.
- Ein eigener **rootless Docker-Daemon** für diesen Benutzer (`/run/user/<uid>/docker.sock`). Damit kommt CI nicht an die Container, Images und Volumes des Produktivstacks (Portainer, Immich, Hermes, Dream Stream …).
- GitHub-Actions-Runner (`linux-arm64`, SHA-256 gegen die Release-Notes geprüft) als systemd-**User**-Dienst `github-runner.service`. Labels: `self-hosted`, `Linux`, `ARM64`, `dsl-pi`.
- Lastgrenze für alles, was der Runner-Benutzer startet (Runner, Builds, Testcontainer) über `user-<uid>.slice`: max. 3 von 4 Kernen, ab 3 GB gedrosselt, hart bei 4 GB, höchstens 2 GB Swap. Dazu `Nice=10` und niedrigere I/O-Priorität.
- Hook vor und nach jedem Job: Er räumt Smoke-Container, alte Build-Caches und den GHCR-Login auf. Bei weniger als 10 GB freiem Speicher wird der gesamte CI-Docker-Speicher geleert. Das betrifft nur den rootless Daemon.
- Chromium-Systembibliotheken für Playwright werden einmalig installiert; Jobs laufen ohne `sudo`.

## Voraussetzungen

- Raspberry Pi OS / Debian (arm64), Docker aus dem Docker-Repo inkl. `docker-ce-rootless-extras`, `compose`- und `buildx`-Plugin.
- Mindestens 15 GB frei auf der SSD. Stand 11. November 2026 waren 25 GB frei, also vorher aufräumen.
- Swap: mindestens 2 GB, empfohlen 4 GB. Der Pi hat 8 GB RAM, davon sind im Betrieb rund 5 GB belegt.
- Ports `127.0.0.1:4173` und `:4174` frei (E2E-Tests).
- cgroup v2 mit Memory-Controller (das Skript prüft das).

Swap auf Raspberry Pi OS Bookworm (`dphys-swapfile`) zum Beispiel:

```bash
sudo sed -i 's/^#\?CONF_SWAPFILE=.*/CONF_SWAPFILE=\/mnt\/usb1\/swapfile/; s/^#\?CONF_SWAPSIZE=.*/CONF_SWAPSIZE=4096/; s/^#\?CONF_MAXSWAP=.*/CONF_MAXSWAP=4096/' /etc/dphys-swapfile
sudo systemctl restart dphys-swapfile && free -h
```

Unter Trixie (zram/`rpi-swap`) stattdessen die dortige Konfiguration nutzen.

## Einrichtung

```bash
git clone https://github.com/Schnielz/dream-stream-list.git ~/dream-stream-list   # oder vorhandenes Checkout aktualisieren
cd ~/dream-stream-list
sudo bash ops/runner/install-pi-runner.sh --check   # nur Prüfungen, ändert nichts
sudo bash ops/runner/install-pi-runner.sh           # fragt nach dem Registrierungstoken
```

Den Token gibt es unter GitHub → Repo → Settings → Actions → Runners → **New self-hosted runner**. Er ist einmal verwendbar und etwa eine Stunde gültig. Das Skript fragt ihn verdeckt ab und speichert ihn nicht. Erneutes Ausführen behält Registrierung und Dateien. Der systemd-User-Manager von `gha-runner` wird dabei nur neu gestartet, wenn sich die cgroup-Delegation oder das Lingering geändert hat; das würde einen laufenden Job abbrechen. Deshalb nicht während eines CI-Laufs ausführen.

Anpassbar per Umgebungsvariable: `RUNNER_BASE`, `RUNNER_NAME`, `CI_CPU_QUOTA`, `CI_MEMORY_HIGH`, `CI_MEMORY_MAX`, `CI_SWAP_MAX`, `MIN_FREE_GB`.

## Aktivieren und zurückschalten

Der Workflow nutzt den Pi erst, wenn die Repository-Variable gesetzt ist:

```bash
gh variable set DSL_RUNNER -R Schnielz/dream-stream-list --body '["self-hosted","Linux","ARM64","dsl-pi"]'
gh variable delete DSL_RUNNER -R Schnielz/dream-stream-list   # zurück zu GitHub-gehosteten Runnern
```

Ohne Variable bleibt alles wie bisher (`ubuntu-24.04`). Der Workflow schickt Fork-PRs zusätzlich auf gehostete Runner. Das ist aber keine Sicherheitsgrenze: Ein Fork-PR bringt seine eigene Workflow-Datei mit. Die eigentliche Sperre ist die Repo-Einstellung **Settings → Actions → General → „Run workflows from fork pull requests“: aus** (Stand 11. November 2026 aus). Sie muss aus bleiben, ebenso darf das Repo nicht öffentlich werden. Die GHCR-Diagnoseworkflows bleiben bewusst auf GitHub-gehosteten Runnern.

Ist der Runner offline, warten Jobs bis zu 24 Stunden in der Queue. Wer nicht warten will, löscht die Variable und startet den Lauf neu.

## Betrieb

```bash
U=$(id -u gha-runner)
sudo -u gha-runner XDG_RUNTIME_DIR=/run/user/$U systemctl --user status github-runner docker
sudo -u gha-runner XDG_RUNTIME_DIR=/run/user/$U journalctl --user -u github-runner -n 100
systemctl status user-$U.slice          # aktuelle CI-Last gegen die Grenzen
sudo -u gha-runner DOCKER_HOST=unix:///run/user/$U/docker.sock docker system df
```

- **Updates:** Der Runner aktualisiert sich selbst. Rootless Docker kommt mit den normalen Docker-Paketupdates.
- **Playwright-Update:** Nach einer neuen Playwright-Version im `package-lock.json` das Setupskript auf aktuellem `main` erneut ausführen, damit passende Chromium-Systembibliotheken installiert sind (außerhalb eines CI-Laufs).
- **Messung (Issue #150):** Laufzeiten vorher/nachher aus `gh run list` in das Issue übernehmen.

## Entfernen

```bash
U=$(id -u gha-runner)
gh variable delete DSL_RUNNER -R Schnielz/dream-stream-list
sudo -u gha-runner XDG_RUNTIME_DIR=/run/user/$U systemctl --user disable --now github-runner docker
# Token für "remove" ebenfalls unter Settings → Actions → Runners (Runner → Remove)
sudo -u gha-runner bash -c 'cd /mnt/usb1/github-runner/runner && ./config.sh remove --token "$0"' '<TOKEN>'
sudo loginctl disable-linger gha-runner
sudo rm -rf /etc/systemd/system/user-$U.slice.d /etc/systemd/system/user@.service.d/delegate.conf
sudo userdel -r gha-runner && sudo systemctl daemon-reload
```

`user@.service.d/delegate.conf` gilt für alle Benutzer-Sessions auf dem Pi und schaltet nur die cgroup-Delegation frei. Wird sie entfernt, bleiben andere Dienste unberührt.

## Grenzen

- Kein vollständiger Sandbox-Ersatz: Workflow-Code läuft als `gha-runner` auf dem Heimserver und kann lesen, was für alle Benutzer lesbar ist. Das Skript warnt bei solchen Verzeichnissen neben `RUNNER_BASE`. Das Netzwerk ist nicht eingeschränkt.
- Der Runner ist persistent, nicht ephemer: Arbeitsverzeichnis und Caches bleiben zwischen Jobs. `actions/checkout` säubert den Arbeitsbaum, der Hook säubert Docker.
- Während eines CI-Laufs teilen sich CI und Produktivdienste CPU, RAM und SSD; die Slice-Grenzen begrenzen das, verhindern es nicht.
