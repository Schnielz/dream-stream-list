# ADR-26 – Self-hosted CI-Runner auf dem Pi 5 mit rootless Docker

> **Superseded by (Auslieferungsweg):** [ADR-35](ADR-35-homeserver-amd64-ssh-deploy.md), Accepted am 30. November 2026. Der Pi-Runner und die Variable `DSL_RUNNER` sind stillgelegt. Der Grundsatz „rootless Docker, kein Zugriff auf den Produktiv-Socket“ gilt weiter für die ephemeren Runner auf dem Homeserver; dort läuft nur noch `publish`.

**Status:** Accepted (Nils, 11. November 2026: Runner auf dem Pi vorbereiten). Aktivierung erst nach Einrichtung durch Nils über die Repository-Variable `DSL_RUNNER`  
**Datum:** 2026-11-11  
**Entscheidungsgrundlage:** Issue #150; Nils: Die freien GitHub-Minuten reichen für die Entwicklung nicht; „bereite das so vor“  
**Supersedes / Superseded by:** –; ergänzt [ADR-13](ADR-13-arm64-digest-gitops.md) und [ADR-22](ADR-22-automatic-main-promotion.md), ohne deren Publish-, Digest- oder Promotionsgrenzen zu ändern

## Kontext

Das private Repo nutzt den Free-Plan mit 2.000 gehosteten Minuten pro Monat. Ein Merge kostet etwa 35–40 Minuten. Am teuersten ist der ARM64-Imagebuild, weil er auf x86-Runnern per QEMU emuliert wird. Das Zielsystem ist ein Raspberry Pi 5 (ARM64, 8 GB RAM, 4 Kerne, SSD), auf dem bereits Produktivdienste laufen. Issue #150 verlangt Isolation vom Produktiv-Docker, Ausschluss fremder PRs, einen Fallback per Variable, Lastbegrenzung und eine Vorher/Nachher-Messung.

## Entscheidung

1. Der Workflow `container.yaml` wählt den Runner über die Repository-Variable `DSL_RUNNER`, eine JSON-Labelliste. Ohne Variable bleibt `ubuntu-24.04`. Pull Requests aus Forks verwenden laut Workflow `ubuntu-24.04`. Das ist nur eine Komfortregel, denn ein Fork-PR bringt eigenen Workflow-Code mit. Die tatsächliche Kontrolle sind das private Repo und die deaktivierte Einstellung „Run workflows from fork pull requests“. Beide müssen so bleiben. Alle drei Jobs bekommen `timeout-minutes: 60`, damit ein hängender Job den einzigen Runner nicht stundenlang blockiert.
2. QEMU wird nur auf Nicht-ARM64-Runnern eingerichtet. Playwright installiert Systempakete (`--with-deps`) nur auf GitHub-gehosteten Runnern. Auf dem Pi installiert sie das Setupskript einmalig.
3. Auf dem Pi läuft der Runner als eigener unprivilegierter Benutzer mit **eigenem rootless Docker-Daemon** als systemd-User-Dienste. Der Benutzer ist nicht in der Gruppe `docker` und hat keinen Zugriff auf den Produktiv-Socket.
4. Alle Prozesse des Benutzers liegen in `user-<uid>.slice` mit CPU-, RAM-, Swap- und I/O-Grenzen. Ein Job-Hook räumt den CI-Docker-Speicher auf und meldet GHCR ab.
5. Die GHCR-Diagnoseworkflows bleiben auf GitHub-gehosteten Runnern; ihre Dokumentation setzt deren Vertrauensmodell voraus.

Nicht-Ziele: kein Deployment über den Runner, keine Änderung an Portainer, `deploy`-Branch, Digest- und Tag-Schutz oder Branchschutz. Kein Zugriff von Hermes auf den Pi-Host.

## Alternativen

- **GitHub Pro (3.000 Minuten):** schnell, aber kostenpflichtig. Es bleibt bei emulierten ARM64-Builds und das Kontingent reicht bei aktueller Frequenz knapp. Als Puffer jederzeit zusätzlich möglich.
- **Runner in der Docker-Gruppe des Hosts:** einfacher, entspricht aber Root auf dem Pi und kann Produktivcontainer sehen. Verworfen.
- **Docker-in-Docker-Container (privileged):** privilegierter Container ist ebenfalls fast Root. Verworfen.
- **Ephemerer Runner (pro Job neu registriert):** Kein Restzustand zwischen Jobs, braucht aber dauerhaft ein PAT oder eine GitHub-App mit Administrationsrecht auf dem Pi, um Registrierungstokens zu erzeugen. Für ein privates Ein-Personen-Repo zurückgestellt. Stattdessen persistenter Runner mit Aufräumhook.
- **Zweiter Host:** beste Isolation, aber keine Hardware vorhanden.

## Konsequenzen

- Keine gehosteten Minuten für aktive Jobs. ARM64-Images werden nativ statt emuliert gebaut. Jobs laufen nacheinander auf einem Runner.
- Workflow-Code aus `main` und eigenen PR-Branches läuft auf dem Heimserver. Er kann lesen, was für alle Benutzer lesbar ist, und hat Netzwerkzugriff. Das GHCR-Schreibrecht des Publishjobs ist für die Laufzeit des Jobs auf dem Pi vorhanden.
- Während eines CI-Laufs teilen sich CI und Produktivdienste die Hardware. Die Grenzen dämpfen das, verhindern es aber nicht.
- Rollback: Variable löschen. Danach läuft sofort alles wieder auf GitHub. Der Runner kann laut Betriebsdoku vollständig entfernt werden.
- Eine globale Hoständerung: `user@.service.d/delegate.conf` erlaubt allen Benutzer-Sessions die cgroup-Delegation (nötig für Containerlimits in rootless Docker).

## Verifikation

Ausgeführt in diesem PR:

- `scripts/test_runner.py` (Runnerwahl, Fork-Ausschluss, QEMU-/Playwright-Bedingungen, Skriptgrenzen)
- bestehende Workflow-Tests
- `bash -n`, `shellcheck`, `actionlint` (nur vorbestehende Hinweise zu `queue:` und Zeile 9 des Deploy-Skripts)

Offen, nur auf dem Pi prüfbar:

- Skriptlauf auf dem Host
- Runner „Idle“ in GitHub
- ein PR- und ein Main-Lauf mit gesetzter Variable inklusive Publish
- `docker info` zeigt rootless
- Slice-Grenzen greifen
- Laufzeitmessung vorher/nachher in Issue #150

## Referenzen

Issue #150, PR #151, [ADR-13](ADR-13-arm64-digest-gitops.md), [ADR-22](ADR-22-automatic-main-promotion.md), [Betriebsdoku](../operations/SELF-HOSTED-RUNNER.md), GitHub-Dokumentation „Self-hosted runners“ und Docker „Rootless mode“.
