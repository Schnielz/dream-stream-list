# Private Zwischenversion mit Compose

**Vorbereitung, kein laufendes Deployment.** Kubernetes ist verworfen; PR #71 ist ohne Merge geschlossen. Die Certification Platform und vorhandene Dienste bleiben unverändert. Ein privater B2-Teststand muss nicht auf B3 oder die vollständige B4-Abnahme warten.

## Übernommenes Muster

Referenz ausschließlich lesend geprüft: `Schnielz/certification-learning-platform`, `main` = `e901ee5b485493bc5e2f04fdfe9e2998a2da7a06`, `deploy` = `2a8474996fbc59dc43a851d6e5912b63f6c89c52`. Maßgeblich sind dort `.github/workflows/container.yaml`, `ops/compose.production.yaml`, nginx und Digestupdater; der lokale Checkout war älter. Repositorydateien sind kein Beleg des aktuell laufenden Zielsystems.

1. Feature-/PR-Validierung mit rein lesenden GitHub-Rechten.
2. Tatsächlicher ARM64-Build beider Images und gehärteter Smoke auf isoliertem CI-Docker, **ohne Veröffentlichung**.
3. Veröffentlichung ist derzeit gesperrt: Nach erfolgreicher Validierung und ARM64-Build scheitert der Main-Push-Publish-Job ausdrücklich vor Registry- oder Deploy-Schreibzugriff. Es gibt keinen manuellen Dispatch.
4. Nach gesonderter, geprüfter Wiederaktivierung sollen beide Build-Ausgabedigests gemeinsam in genau `ops/compose.production.yaml` auf separatem `deploy`-Branch festgeschrieben werden.
5. Portainer pollt diesen Branch. Keine Agent-Verbindung zum Host-Docker-Socket, keine Controller-API oder Webhooks.

Die Vorlage enthält bewusst zwei Platzhalter, keine erfundenen Digests. Der getestete Updater ersetzt exakt die erlaubten Imagereferenzen und verweigert ungültige, doppelte oder fehlende Werte. `stable`/SHA-Tags sind keine unveränderlichen Identitäten; der Deploybranch verwendet `@sha256:`. Der Tagguard verweigert derzeit auch fehlende oder unklare Registryantworten; sichere authentifizierte Abwesenheitserkennung ist noch nicht nachgewiesen. Ein Teilpublish aktualisiert `deploy` nicht; ein Wiederanlauf desselben Commits ist wegen des Overwriteguards nicht automatisch garantiert.

## Dream-Stream-spezifisch

- Zwei Images: Angular/nginx (`web`) und Fastify mit nativen Argon2-/SQLite-Modulen (`api`). Basisimages sind durch Registrydigests fixiert, Node/npm entsprechen dem Workspace. Generische Docker-/Port-Konfiguration wurde einzeln aus geprüftem PR #71 übernommen; keine Kubernetesdateien.
- Genau ein API-Writer, dediziertes persistentes `/data` einschließlich SQLite-WAL/SHM. Keine Skalierung und niemals zwei Stacks auf demselben Volume. Das externe Named Volume muss vorher explizit angelegt und für UID/GID 1000 sowie lokale SQLite-WAL-Semantik geprüft werden. Kein fremdes Volume oder Hostpfad.
- API ohne Hostport, nur über internes Compose-Netz erreichbar. `DREAM_STREAM_HOST=0.0.0.0` gilt ausschließlich im API-Container; bestehende lokale Loopback-/Port-0-Defaults bleiben erhalten. Interne Ports 3000/8080 sind Anwendungskonfiguration, keine ermittelten freien Hostports.
- Nichtprivilegierte UID 1000, Read-only Root, alle Capabilities entfernt, no-new-privileges, begrenztes `/tmp`, RAM/CPU/PIDs und Logs. Ressourcenwerte sind Vorschläge, kein Kapazitätsnachweis.
- Private **HTTPS-Origin** für Web und `/v1/` gemeinsam, TLS an einem konkret freizugebenden Proxy. Kein fremder Hostport oder HTTP-Ziel aus der Referenz übernehmen; Secure-Cookies/Origin-/CSRF-Prüfungen bleiben erhalten. nginx aktualisiert Docker-DNS nach API-Neuerstellung.
- nginx entfernt klientseitige Forwardingheader. Ohne gesondert geprüftes Proxytrust-Konzept teilen Nutzer die Rate-Limit-Adresse des Proxys. Das ist konservativ, kann aber gemeinsame Begrenzungen auslösen.
- Das globale JSON-/kontolose Backend der Certification Platform wird **nicht** übernommen; Authentifizierung und Kontoisolation von Dream Stream bleiben maßgeblich.

## Vor erstem Zielstart festzulegen

**GitHub:** Automatische Veröffentlichung ist deaktiviert; ein direkter Push auf `main` führt nach erfolgreicher Validierung und ARM64-Smoke zu einem absichtlich fehlschlagenden Publish-Job, nicht zu einer Veröffentlichung. Pull Requests veröffentlichen ebenfalls nicht. Voraussetzung einer späteren Aktivierung ist eine nachgewiesen zuverlässige authentifizierte GHCR-Tagprüfung für vorhandene und fehlende Tags; Details stehen in [GHCR-Bootstrap](GHCR-BOOTSTRAP.md). `main` wurde zuvor als ungeschützt zurückgelesen: Schreibberechtigte können ohne unabhängige Prüfung Code oder Workflow ändern und damit eine Veröffentlichung auslösen. Branchschutz und unabhängige Prüfung bleiben empfohlen. Der Push-SHA muss vor Veröffentlichung und unmittelbar vor dem Deploy-Ref-Update dem aktuellen Remote-`main` entsprechen; ein bereits vorhandener `deploy`-Branch ist Pflicht und wird nicht angelegt. Zwischen letzter Prüfung und Ref-Update kann `main` dennoch weiterlaufen (Race). Die beiden Registry-Publikationen sind nicht atomar: Bei einem Fehler können einzelne Commit- oder Stable-Tags bereits verändert sein, ohne dass `deploy` aktualisiert wird; vorhandene Commit-Tags blockieren einen erneuten Versuch. Die veröffentlichten Images werden nach dem Smoke-Test neu gebaut und sind daher nicht notwendigerweise bitgleich mit den getesteten Images. Actions benötigt Paket- und Inhaltsschreibrechte; Rulesets können das Update verweigern. Paketprivatsphäre und read-only Git-/Registryzugang des Controllers vor echtem Betrieb prüfen; keine Secrets in Git oder Chat.

Bei einer späteren Wiederaktivierung: Die Publish-Concurrency-Warteschlange (`queue: max`, ohne Abbruch laufender Jobs) fasst höchstens 100 wartende Jobs. Ist sie voll, werden neu eintreffende Jobs abgewiesen; auch der aktuelle `main`-Stand kann dann unveröffentlicht bleiben und muss nach Kapazitätsprüfung bewusst erneut angestoßen werden. Die Reihenfolge richtet sich nach dem Eintritt in die Warteschlange, nicht nach der Commit-Reihenfolge; veraltete Läufe scheitern an der Preflight-Prüfung.

Der Remote-`main` wird vor Veröffentlichung und unmittelbar vor dem Deploy-Ref-Update erneut geprüft. Zwischen letzter Prüfung und Update kann `main` dennoch weiterlaufen: Es gibt keine atomare Kopplung beider Refs. Ein Lauf kann Images veröffentlicht haben, obwohl das spätere Ref-Update scheitert; SHA-Tagguard und Teilpublish erfordern dann eine bewusste Wiederherstellung statt blindem Wiederanlauf. Das API-Update setzt nur einen existierenden `deploy`-Ref und verweigert Nicht-Fast-Forward-Updates; weder Portainer noch der Host werden durch den Workflow direkt verändert. Ein tatsächliches Deployment und dessen weitere Freigaben bleiben offen.

**Portainer:** Zielinstanz/Stack separat bestätigen, Pollingbranch `deploy`, Datei `ops/compose.production.yaml`. Vier verpflichtende Stackvariablen ohne Image-Digestvariablen:

| Variable                           | Erforderliche Zielentscheidung                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------- |
| `DREAM_STREAM_HTTPS_UPSTREAM_BIND` | explizite erreichbare Loopback-/private Bind-IP; keine Wildcard oder öffentliche IP |
| `DREAM_STREAM_HTTPS_UPSTREAM_PORT` | tatsächlich freier, freigegebener Hostport                                          |
| `DREAM_STREAM_APPLICATION_ORIGIN`  | erreichbare private HTTPS-Origin mit gültigem Zertifikat und erhaltenem Hostheader  |
| `DREAM_STREAM_SQLITE_VOLUME`       | dediziertes vorab geprüftes lokales Docker-Named-Volume                             |

Compose verweigert fehlende/leere Werte, ersetzt aber keine Prüfung der administratorgelieferten Zielwerte. Vorlage erst nach CI-Digestersetzung starten. Kein öffentlicher Tunnel, keine neue Freigabe für Infrastruktur-/DNS-/Proxyänderungen.

## Verifikation und Grenzen

- Lokal erfolgreich: `npm run check` (101 API-/Vertrags-, 22 Angular-Tests und 3 Browser-Smokes, dazu Format/Lint/Typen/Builds) sowie sechs Deployment-Artefakttests. `scripts/test_deployment.py` prüft Digestformat, exakte Ersetzung, Idempotenz, unverändertes Ziel bei ungültiger Eingabe und Publishing-/Dateiscoping. Bei langen Worktreepfaden `TMPDIR=/tmp` verwenden; die Playwright-Konfiguration respektiert diesen Override.
- Tatsächlich nachgewiesen für Quellstand `d35b617cd499c3e5451ca9a07140197449510871`: GitHub-Actions-Lauf `40573853778` vollständig erfolgreich, einschließlich Gesamtprüfung, echter HTTPS-/API-/SQLite-Browsertests, beider ARM64-Dockerfile-Targets und gehärtetem Container-Smoke. Der Smoke prüft Hostzugriff auf nginx, HTML/JS/negative 404, anonyme Ablehnung, Origin, native Registrierung und Login nach API-Neuerstellung mit demselben Volume sowie API-Netzmitgliedschaft ohne Hostport. Unabhängiges Quellcode-/Vorbereitungsreview ebenfalls PASS; kein Zielbetriebsnachweis.
- Die erste Laufzeitprüfung fand fehlendes Portpublishing beim rein internen Webnetz. Korrigiert: Nur nginx tritt zusätzlich dem `edge`-Bridge-Netz bei, die API bleibt ausschließlich im internen `application`-Netz. Die tatsächliche korrigierte Topologie wurde im genannten CI-Lauf erfolgreich ausgeführt.
- Dieser Worker hat keinen erlaubten Containerbuilder; die Container-Nachweise stammen ausdrücklich vom isolierten CI-Runner, nicht vom Pi. Kein Actionlint-Nachweis. Zielrouting/TLS, Volumeownership/Kapazität, Ziel-Neustartpersistenz, Backup/Restore und echter Telefon-Smoke bleiben offene Gates. Images wurden nur gebaut/getestet, nicht veröffentlicht. Keine vollständige V1-Abnahme.

## Betrieb und Rückweg nach Zielfreigabe

Start/Stop/Neuerstellung am bestätigten Portainer-Stack. Erst beide Container/Imagedigests prüfen, danach private HTTPS-Startseite, Login, B2-Schreiben/Reload und Neustartpersistenz. API erhält SIGTERM mit 30 Sekunden Frist. Nie `down -v`, keine Volumelöschung oder paralleler Writer.

Vor Nutzdaten WAL-konsistentes Backup und **isolierten Restore in ein anderes Volume** nachweisen: Kontentrennung, gespeicherte Inhalte und alte Write-Token-Ablehnung prüfen. Keine rohe Kopie einer laufenden WAL-Datenbank. Konkrete Backup-/Restorebefehle erst nach bestätigter Zielkonfiguration erstellen und real ausführen.

Vorherige beide Digests/Deploycommit aufbewahren. Ein freigegebener Manifest-Rollback erhält das Volume, setzt aber keine Daten zurück. **Schema 2 hat keine Downmigration**: altes B1-Image ist kein Rückweg. Vor Schemaänderungen kompatibles Vorabbackup und bewiesenen Restore vorhalten.
