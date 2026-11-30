# ADR-22 – Automatische Promotion des aktuellen Main-Stands

> **Superseded by (Auslieferungsweg):** [ADR-35](ADR-35-homeserver-amd64-ssh-deploy.md), Accepted am 30. November 2026. Die automatische Main-Promotion und die #118-Quarantäne bleiben bestehen, laufen aber nicht mehr über den `deploy`-Branch und Portainer, sondern per `homelab-ctl deploy dsl-prod <tag>`; zusätzlich deployt `develop` nach Staging.

**Status:** Accepted nach Nils' Entscheidung, integriertem PR #121 und unabhängiger Nachprüfung der Betriebsdokumentation  
**Datum:** 2026-11-04  
**Entscheidungsgrundlage:** Nils: „Main soll immer deployt werden. Das Restrisiko ist egal.“; Release-PR #121, Bug #118  
**Supersedes / Superseded by:** Ersetzt [ADR-19](ADR-19-manual-test-promotion.md) bezüglich der manuellen Promotion; ADR-13/17 und die Digest-/Sicherheitsgrenzen bleiben bestehen.

## Kontext

ADR-19 trennte Integration und Testdeployment durch einen manuellen Dispatch. Nils hob diese Produktentscheidung auf. Der `deploy`-Branch bleibt die einzige Portainer-Quelle; `main` wird wieder automatisch als aktuellster Quellstand zur Veröffentlichung vorgesehen. Die in PR #117 dokumentierte CI-exklusive Pointer-Cancel-Abweichung (#118) soll kein unbegrenzter Releaseblocker sein.

## Entscheidung

Ein Push auf den aktuellen `main` in `Schnielz/dream-stream-list` startet nach erfolgreicher Validierung und ARM64-Build-/Containerprüfung automatisch den bestehenden Publishpfad: getrennte Web-/API-Images, verifizierte Ausgabedigests und ein einziges Compose-Manifest-Update auf `deploy`. `workflow_dispatch` auf dem aktuellen `main` bleibt als Recoveryweg zulässig. PR- und Featurebranch-Läufe veröffentlichen nicht. Nur der bekannte Pointer-Cancel-Real-E2E-Fall #118 läuft separat nicht blockierend; alle übrigen Real-E2E-, Quell-, Build-, Container-, Tag-, Ref-, Digest- und Manifest-Schranken bleiben verpflichtend. Das Risiko innerhalb des isolierten Testfalls ist von Nils ausdrücklich akzeptiert, nicht als behoben behauptet.

„Immer“ bezeichnet den gewünschten automatischen Pfad, **keine** Garantie für jedes einzelne Main-SHA: Ein fehlgeschlagener Gate-Lauf, Queue-Sättigung, ein überholter SHA, Registry-/Tag- oder Deploy-Fehler verhindert die Promotion. Der Workflow ändert nicht selbst den Host; Portainer pollt den aktualisierten Branch.

## Alternativen

- ADR-19s manuellen Dispatch beibehalten: vom Nutzer zugunsten automatischer Main-Promotion verworfen.
- Alle CI-/Releaseprüfungen bei Fehlern ignorieren: gefährdet Daten und Zugangsschutz, nicht beauftragt.
- Direkte Portainer-/Host-API: neue Rechte und zusätzliche Seiteneffekte, nicht beauftragt.

## Konsequenzen

Ein Merge nach `main` kann einen echten Image-Push und ein Testdeployment auslösen, auch bei einem Featurezwischenstand. Die bereits dokumentierten Risiken von Tag-/Ref-Races, Teilpublikation und nicht mit dem CI-Smoke bitgleichen Publishimages bleiben; #118 ist weiter offen. Es gibt keinen automatischen Rollback und kein implizites Datenrollback. Ein erfolgreicher GitHub-Lauf oder aktualisierter `deploy`-Ref beweist noch keinen laufenden Zielcontainer; Backup-/Restore- und Hostprüfung bleiben separate Aufgaben.

## Verifikation

Workflowtests bestätigen Trigger, Einschränkung auf `main`, Quarantäne nur für #118 und unveränderte Releasegates; PR #121 wurde integriert. Die GitHub-Release- und `deploy`-Ref-Nachweise sind getrennt vom Hostzustand zu lesen. Die aktuelle Betriebsanleitung, der ADR-Index und ADR-19 müssen diese Ablösung explizit referenzieren; diese Dokumentkorrektur wird unabhängig überprüft. Neue Releases bestätigen ihre tatsächlichen Digests/Ref durch Rücklesen.

## Referenzen

- [ADR-19](ADR-19-manual-test-promotion.md), [ADR-13](ADR-13-arm64-digest-gitops.md), [Betrieb](../COMPOSE-DEPLOYMENT.md), [Recovery](../release-recovery.md)
- GitHub-PR #121 und Issue #118
