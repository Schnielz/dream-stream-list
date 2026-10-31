# GHCR-Bootstrap und laufende Veröffentlichung

**Stand 31. Oktober 2026:** Bootstrap abgeschlossen, temporäre Ausnahme entfernt, automatische Main-Veröffentlichung durch PR #81 aktiviert und mit Releaseworkflow [41179221698](https://github.com/Schnielz/dream-stream-list/actions/runs/41179221698) erfolgreich ausgeführt. [Aktueller Deploymentstand](DEPLOYMENT-STATUS.md) enthält Quell-/Deploy-SHAs, Digests und Nachweisgrenzen; [Recovery](release-recovery.md) bleibt bei Teilfehlern maßgeblich.

## Historischer Bootstrap und Deaktivierung

Der einmalige Bootstrap-Lauf `41023898107` zu `dcdf1340f9b9533a11867b3e95f01944089f9ef8` meldete erfolgreiche Veröffentlichung. Anschließend wurden der temporäre manuelle Dispatch und die Ausnahme für unklare Registryfehler entfernt. In dieser Zwischenphase war automatische Veröffentlichung ausdrücklich deaktiviert; erfolgreiche Validierung allein veröffentlichte nichts. Diese Sperre beschreibt **nicht** mehr den aktuellen Workflow.

## Aktueller Tagguard und Berechtigungsnachweis

Vor jeder Veröffentlichung prüft der Workflow mit seinen tatsächlichen Berechtigungen beide privaten Pakete authentifiziert. Ein bekannter Ankertag muss lesbar sein; für den neuen Commit-Tag akzeptiert der Guard ausschließlich `404` mit eindeutigem `MANIFEST_UNKNOWN`. Vorhandene Tags, Authentifizierungs-/Berechtigungsfehler, Netz-/Rate-Limit-Fehler und sonstige mehrdeutige Antworten sperren die Veröffentlichung. Keine manuelle Bestätigung als Ersatz und kein blindes Retry.

Im erfolgreichen Lauf `41179221698` meldete der Guard `Both commit tags absent under authenticated GHCR probes.`; danach wurden beide Images veröffentlicht und der Deploy-Ref aktualisiert und zurückgelesen. Damit ist der frühere Aktivierungsblocker für die Workflow-Berechtigungen ausgeräumt. Der verfügbare persönliche GH-Token hat weiterhin kein `read:packages`; frühere 403-Antworten mit diesem Token sind kein Gegenbeleg zur Workflowprüfung und kein unabhängiger Registry-Nachweis. Die aktuellen Digests sind durch Push-Logs/Buildausgaben und das zurückgelesene Gitmanifest belegt, nicht durch einen zusätzlichen lokalen Registry-Read-back oder eine Hostprüfung.

## Freigabe und verbleibende Grenzen

Nils akzeptierte am 31. Oktober 2026 vor PR #81 die dokumentierten kleinen Restrisiken für fortlaufende/autonome Releases. Die Freigabe ist nicht mehr auf den einmaligen Bootstrap beschränkt; technische Grenzen bleiben bestehen.

GHCR-Tags sind veränderbar: Auch eine korrekte Prüfung und ein nachfolgender Push sind nicht atomar und schützen nicht gegen konkurrierende Schreiber. Ein Teilpublish kann Tags verändert haben, ohne `deploy` zu aktualisieren; bei unklarem Ausgang beide Pakete, Digests und Deploy-Ref unabhängig prüfen und eine gesondert autorisierte Recovery planen. Smoke und Veröffentlichung bauen getrennt; Bitgleichheit ist nicht belegt. Kein automatisches Image- oder Datenrollback und keine vollständige V1-Abnahme behaupten.
