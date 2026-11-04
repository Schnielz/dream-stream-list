# ADR-19 – Bewusste Promotion in die Testumgebung

**Status:** Superseded by [ADR-22](ADR-22-automatic-main-promotion.md) (historisch Accepted am 4. November 2026; keine reale manuelle Promotion ausgeführt)  
**Datum:** 2026-11-04  
**Entscheidungsgrundlage:** Eine Testumgebung; Entwicklungs-Merges sollen nicht automatisch auf ihr landen.  
**Supersedes / Superseded by:** Präzisierte die V1-Auslieferung nach ADR-17 und das GitOps-Muster aus ADR-13; die manuelle Promotion wurde durch [ADR-22](ADR-22-automatic-main-promotion.md) ersetzt.

## Kontext

Bisher veröffentlicht jeder erfolgreiche `main`-Push Images und schreibt deren Digests nach `deploy`. Portainer liest bereits den vorhandenen `deploy`-Branch. Das koppelt Codeintegration und sichtbares Testdeployment unnötig. Die Testumgebung muss nicht bei jedem Zwischenstand „release-reif“ sein; Sicherheits- und Persistenzgrenzen gelten dennoch.

## Entscheidung

`main` bleibt Entwicklungsstand. Pushes und Pull Requests werden weiterhin validiert und auf ARM64 gebaut, veröffentlichen aber nicht. Eine explizite `workflow_dispatch`-Ausführung auf dem aktuellen `main` führt dieselben Prüfungen aus, publiziert die beiden Images und schreibt **nur nach erfolgreicher Publikation** die digestgepinnte Web-/API-Kombination in einem Manifest-Commit auf `deploy`. Portainer bleibt unverändert Leser dieses Branches. Der Workflow startet keine Hostaktion selbst. Es gibt weiterhin nur eine Testumgebung, keine zweite Produktion.

Die Promotion ist eine bewusste Auswahl des aktuell integrierten `main`-Stands, keine Behauptung der Produkt- oder Geräteabnahme. Bereits vorhandene Registry-Tagprüfung, Main-/Deploy-Preflight, Statusgates und Digest-/Manifest-Härtung bleiben erhalten. Ein historischer SHA oder Featurebranch wird nicht durch den manuellen Dispatch promotet; dafür wäre eine gesondert geprüfte Auswahlentscheidung nötig.

## Alternativen

- Automatische Promotion bei jedem `main`-Push: bisheriges Verhalten, keine getrennte Auswahl für die Testumgebung.
- Code direkt auf `deploy` entwickeln oder Featurebranches dort mergen: vermischt Portainer-Konfiguration und Entwicklungsverlauf; Manifest-Commits würden neue Trigger/Races und möglicherweise Publikationsschleifen erzeugen.
- Zweite Staging-/Produktionsumgebung oder neue CD-Steuerung: nicht vorhanden bzw. nicht beauftragt.

## Konsequenzen

- Ein Main-Merge verändert die laufende Testumgebung nicht mehr. Nach einer bewussten Promotion gilt weiterhin: CI- und Deploy-Ref-Erfolg beweisen nicht, welche Digests auf dem Host laufen. Portainer-Polling und der Betrieb bleiben getrennt zu prüfen.
- `deploy` und `main` sind gegenwärtig ungeschützt; schreibberechtigte Akteure können den Teststand beeinflussen. Der Workflow prüft den aktuellen `main`-Ref vor den Imagepublikationen und dem Deploy-Update, aber die bekannten Race-/Teilveröffentlichungsrisiken bleiben. Kein neues Secret oder Hostrecht wird eingeführt.
- Unfertige UI/Funktionen sind in der Testumgebung zulässig; fehlerhafte Datenmigrationen, Zugriffsschutz und Verlust von Nutzdaten sind es nicht. Vor Promotion Schema-/Rollbackkompatibilität und Backupbedarf prüfen. Kein automatischer Rollback.
- Die Umstellung der Workflowdatei auf `main` selbst soll nur validieren; sie führt noch keinen manuellen Publish aus. Portainer liest weiterhin denselben `deploy`-Branch und dieselbe Compose-Datei.

## Verifikation

Vor Integration: `scripts/test_deployment.py`, `scripts/test_release_guard.py`, YAML-/Workflowprüfung und vollständigen Diff prüfen; unabhängiges Review. Nach Integration: ein `main`-Push darf `publish` nur überspringen und `deploy` nicht bewegen. Einen manuellen Dispatch erst bei konkret gewünschter Test-Promotion ausführen; danach beide Digest-Publikationen, Deploy-Ref und Zielstand getrennt zurücklesen. Ein grüner CI-Lauf allein ist keine Hostabnahme.

## Referenzen

- [ADR-13](ADR-13-arm64-digest-gitops.md), [ADR-17](ADR-17-online-first-v1.md).
- [Compose-/Testbetrieb](../COMPOSE-DEPLOYMENT.md), [Recovery](../release-recovery.md).
- Workflow `.github/workflows/container.yaml`, `scripts/release-preflight.sh`, `scripts/update-deployment-compose.py`.
