# V1-B2 – Review-Handoff

**Historischer Blocknachweis:** Die folgenden Ergebnisse und Grenzen beziehen sich auf den damaligen B2-Stand. B2 ist integriert; aktueller Release-/Betriebsstand und noch offene Gates stehen im [Entwicklungsstand](../development-state.md) und [Deploymentstand](DEPLOYMENT-STATUS.md). Spätere Veröffentlichung oder Betreiberberichte ändern die hier dokumentierten damaligen Testumfänge nicht.

## Ergebnis und Diffscope

- Basis `b471eeb`, Worktree `/workspace/projects/dream-stream-list-worktrees/v1-b2`, Branch `feat/v1-b2`. Autorarbeit ohne externe Writes; Commit/Push/PR/Integration anschließend ausdrücklich autorisiert. Exakten Integrationsstatus zeigt der Feature-PR. Root-/DSL-016-Worktrees und Infrastruktur unangetastet.
- V1-AC-02/03/06/07: gemeinsame Onlineverträge, atomare SQLite-Mutationen/Ergebnisidentität, Angular-Bedienung für Create/Edit/Checkbox/visuelle Überschrift/Delete/Online-Undo. [Taskbrief](V1-B2-TASK.md), [Vertrag](ONLINE-MUTATIONS.md), [ADR-18 (Accepted)](adr/ADR-18-online-mutation-results.md).
- Autorisierung/Sitzungsgeneration/Write-Rolle/CAS/Mutation/Receipt im selben Lock. Stale Writes laden neu und erhalten den Entwurf zur ausdrücklichen Prüfung. Kein Merge, blindes Retry, Stream-Upsert oder Offlinequeue.
- Ergebnisaufklärung versiegelt auch abwesende IDs atomar. Ein später Originalrequest kann danach nicht mehr schreiben. Browser bestätigt nur identifizierte Serverergebnisse; native Checkbox zeigt bei unklarem Ausgang weiter den bestätigten Wert, der beabsichtigte Wert bleibt im Entwurf.
- Migration 2: Stream-Precondition und minimale, konten-/streamgebundene Ergebnisse mit Requestdigest. Startup-Fencing auch bei Restore identischer numerischer Revision. Keine Downmigration; ältere B1-Binaries sind kein Schema-2-Rollback.

## Nachweise

Tatsächliche RED/GREEN-Zyklen wurden beobachtet:

- Create/CAS: fehlende Route `404 → 200`, zweiter stale Client `409`, keine Doppelwirkung.
- Edit/Checkbox/Überschrift: fehlendes Edit `409 → 200`, Identität bleibt erhalten.
- Delete/Undo: fehlendes Delete `409 → 200`; 4999 ms zulässig, 5000 ms und Zwischenmutation abgelehnt.
- Aufklärung: fehlende Resolverroute `404 → 200`; ACK-Verlust und Absenzbarriere einschließlich später Originalsendung.
- Angular: nach Herstellung der Testoberfläche tatsächlich fehlende Unknown-/Review-/Clear-Logik als Assertions beobachtet, danach grün. Vorherige Compilerfehler sind **kein** RED-Nachweis.
- Browser: fehlender Composer und später fälschlich bestätigte native Checkbox sowie fehlende sichtbare Undo-Fristmeldung tatsächlich rot beobachtet und korrigiert.
- Schema: String-Checkbox wurde durch AJV unzulässig konvertiert (`200` statt `400`); Typkonvertierung abgeschaltet, derselbe Negativtest grün.

Ursprünglicher Autorabschluss am 27. Oktober 2026, vor dem Reviewfix:

| Befehl                  | Tatsächliches Ergebnis                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run check`         | Exit 0: Baseline/Agentregeln/Assets und Angular-Upstreamhashes, Format/Lint/Strict Types, API-/Web-Build, 83 API-/Vertragstests, 21 Angular-Tests und 3 statische Browser-Smokes bestanden |
| `npm run test:e2e:real` | Exit 0: 8 HTTPS-/Chromiumtests gegen echte Fastify-/SQLite-Instanz bestanden; darunter fünf B2-Browsertests                                                                                |
| `git diff --check`      | Exit 0                                                                                                                                                                                     |

Der vollständige finale `check`-Log liegt lokal unter `/tmp/dsl-v1-b2-check.log`; die Befehle sind im Worktree reproduzierbar. Vorherige Gateanläufe fanden Format-/Testtypfehler und eine veraltete B1-Mockfixture ohne das neue Pflichtfeld `precondition`; diese wurden korrigiert. Die Mockfixture ist nur ergänzender UI-Smoke, kein API-Nachweis. Die echte HTTPS-Suite ersetzt sie nicht durch erfundene Responses.

Fokussierte SQLite/API-Tests schließen einen isolierten SQLite-Backup-Restore mit identischer numerischer Revision, Writerneustart und erhaltenen Receipt-/Inhaltsdaten ein. Nach diesem ersten Gate wurde der im Review gefundene Entwurf-Reload-Fehler korrigiert: Ein Reload darf den Schreibtoken eines erhaltenen Entwurfs nicht still aktualisieren und damit fremde Änderungen überschreiben. Der Entwurf benötigt nun ausdrücklich erneute Prüfung; Regressionen decken Zustand und echte Browserbedienung ab.

## Review und Integrationsnachweis

- Unabhängiges vollständiges Blockreview: einziger Blocker war der Entwurf-Reload-Lost-Update-Pfad. Gezielte unabhängige Nachprüfung `deleg_3956e46b`: **pass**, 22 Storage-, 22 Angular- und 9 echte HTTPS-Browsertests. ADR-18 damit Accepted; keine Erweiterung der Architekturentscheidung.
- Integratorabschluss am 27. Oktober 2026 auf **Linux/ARM64, Node 24.22.1 und npm 11.19.1** (beide exakt gepinnt; Defaultumgebung zuvor Node 26.11.1/npm 11.20.0). `npm run check`: Exit 0, Baseline/Agentregeln/Assets, Upstreamhashes, Format/Lint/Strict Types, API-/Web-Build, **84 API-/Vertrags-, 22 Angular- und 3 statische Browser-Smokes** bestanden. `npm run test:e2e:real`: Exit 0, **9 echte HTTPS-/Chromiumtests** bestanden. Logs lokal: `/tmp/v1-b2-integration-pinned-check.log` und `/tmp/v1-b2-integration-pinned-real.log`. Der erste Integrationslauf stoppte an zwei Statusdoc-Formulierungen, die bestehende Baselinechecks wörtlich erwarten; nur die Formulierungen wurden korrigiert, keine Test-/Produktcodeänderung.
- Nur Dokumentationsstatus wird bei Integration ergänzt. Keine ausführbare Featureänderung nach der Nachprüfung; historische Issues bleiben offen. Keine neuen wiederverwendbaren Learnings aus der reinen Integration, daher keine bedeutungslosen Skilländerungen.

## Unabhängiger Reviewfokus

1. ADR-18 (Accepted nach Review): konservativer Stream-CAS statt Feldmerge, permanent gespeicherte Cancellationbarriere, Restore-/Startup-Fencing.
2. Undo ausschließlich aus serverseitigem Delete-Bezug, fünf Sekunden Serverfrist, jede Zwischenmutation/Neustart sperrt Restore; keine Wiederbelebung durch Edit.
3. Aufklärung vor verzögertem Original und ACK-Verlust nach Commit; historische Receipt darf keine aktuellen Daten ersetzen.
4. Sitzungswechsel während Read/Write/Resolve; alte Callbacks dürfen weder Einträge noch Entwürfe/Erfolg in einer neuen Sitzung setzen.
5. Schema-2-/Rollbackgrenzen und Speicherwachstum durch permanente Ergebnisse; kein Infrastrukturumbau.

## Grenzen und Übergabe an Parent

- Unabhängiges Review einschließlich gezielter Korrekturprüfung bestanden; keine vollständige V1-, Geräte- oder Betriebsabnahme.
- B3 (Drag, Mehrfachauswahl, Suche, Details und vollständige Mock-Bedienung) bleibt eigener Block. Vorhandener CDK-Risikospike bleibt unverändert erhalten.
- Lokale HTTPS-/Chromiumtests nutzen echte API und isolierte synthetische SQLite-Testdaten. Kein echter Galaxy-S25-/Vivaldi-/Gboard- und kein privater Zielbetriebsnachweis. Der isolierte SQLite-Backup-Restore ist kein B4-Betriebsbackup-/Restore-Gate.
- Entwürfe nur im Tab-Speicher, mit `beforeunload`-Warnung; keine Crash-Durability oder Offlineengine. Logout/Kontowechsel entfernt private Entwürfe bewusst. Bereits bekannte B1-Grenzen später `Set-Cookie`-Header bleiben im Web-README sichtbar.
- E2E-Testserver erhöht nur sein isoliertes Registrierungslimit für synthetische Konten; Produktionslimit unverändert.
- Deploymentvorbereitung ausschließlich durch Parent; dieser Agent hat keine Infrastruktur geändert und erteilt keine zusätzliche Freigabe.
