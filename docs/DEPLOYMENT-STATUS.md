# Privater Deploymentstand – 31. Oktober 2026

> **Historisch (Pi-Deployment).** Seit [ADR-35](adr/ADR-35-homeserver-amd64-ssh-deploy.md) (30. November 2026) läuft die App auf dem Homeserver unter `https://dream-stream.example.com` (Staging: `https://dream-stream-staging.example.com`), ausgerollt per `<branch>-<sha>`-Tag über `homelab-ctl`. Die Tabellen unten beschreiben den alten `deploy`-Branch-/Portainer-Stand.

Diese Bestandsaufnahme trennt Repository-/CI-Nachweise von Betreiberangaben. Nils hat V1 am 31. Oktober 2026 ausdrücklich angenommen. Diese Produktannahme belegt keine offenen Geräte- oder Betriebsprüfungen und erteilt keine neue Infrastrukturfreigabe. [Entwicklungsstand](../development-state.md), [Betriebsanleitung](COMPOSE-DEPLOYMENT.md), [Recovery und Restrisiken](release-recovery.md).

> **Nachtrag 10. November 2026:** Reload-/Sitzungstest, Neustartpersistenz und Telefon-Smoke hat Nils am 9. November 2026 bestanden (über Tailscale). Offen ist nur Backup/isolierter Restore; maßgeblich ist der Abschnitt „Offen bei Nils“ im [Entwicklungsstand](../development-state.md). Ältere Aussagen unten sind historisch.

## Verifizierter Release- und Manifeststand

Am 31. Oktober 2026 aus GitHub zurückgelesen:

| Nachweis               | Exakter Stand                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Releasequelle / `main` | `9c3ffeffe31da6bae10f48e303ea7f298d19917e`                                                                                   |
| Aktivierung            | PR [#81](https://github.com/Schnielz/dream-stream-list/pull/81), gemergt am 31. Oktober 2026 um 07:05:39 UTC                 |
| Releaseworkflow        | Lauf [41179221698](https://github.com/Schnielz/dream-stream-list/actions/runs/41179221698), `success`, identischer Quell-SHA |
| `deploy`-Ref           | `fe3215b1a563718e78dddf0bad13d640fa2096f9`                                                                                   |
| Manifest               | `ops/compose.production.yaml` auf `deploy`, beide nachstehenden Digests zurückgelesen                                        |

Veröffentlichte Imageidentitäten laut erfolgreichen Push-Logs/Buildausgaben und Deploymanifest:

```text
web: ghcr.io/schnielz/dream-stream-list@sha256:ed138fa26f9a345279cba5d1a9b786bc37fbea467c157f0490f239bd88440033
api: ghcr.io/schnielz/dream-stream-list-api@sha256:b44f0ab71be4b035a61b0078a03de7ac2f485d4ed98d1bb4d8929b717c3d18bc
```

Der Lauf umfasst Quellprüfungen, echte HTTPS-/API-/SQLite-Browsertests, ARM64-Builds und gehärteten Container-Smoke, authentifizierte Tagprüfung, beide Publikationen und das Deploy-Ref-Update mit Read-back. Die Tagprüfung meldet für beide Pakete belegte Abwesenheit der neuen Commit-Tags. Der lokale persönliche GH-Token hat kein `read:packages`; ein unabhängiges Registry-Read-back mit diesem Token ist daher **nicht** nachgewiesen. Push-Logs/Buildausgaben und Gitmanifest sind keine unabhängige Prüfung der auf dem Host tatsächlich laufenden Digests. Der Publishjob baut nach dem Smoke erneut: Bitgleichheit mit den getesteten Images ist nicht belegt.

## Betreiberbericht zum privaten Ziel

Nils meldete am 31. Oktober 2026 nach dem Update **beide Container healthy**. Das ist ein Betreiberbericht, keine unabhängige Hostprüfung durch den Agenten; tatsächliche Laufzeitdigests wurden nicht vom Host zurückgelesen.

Im bisherigen Betreiber-/Gerätetest berichtet:

- Private Origin `https://dream-stream.example.com:8443`; Android/Vivaldi zeigte sie im privaten Tab als sicher an. Kein öffentlicher Cloudflare-Tunnel.
- Privater Proxy-Upstream `192.168.1.40:8641`; dediziertes Named Volume `dream-stream-list-data`, Eigentümer `1000:1000`. Dies dokumentiert den gemeldeten Zielstand, keine erneute Prüfung von Routing, Kapazität oder WAL-Dateisystemsemantik.
- Registrierung, Login und gespeicherte Einträge wurden zuvor am Ziel getestet. Das belegt weder Ziel-Neustartpersistenz noch den vollständigen Telefon-Smoke.
- Login nach Reload war zuvor defekt. PR [#77](https://github.com/Schnielz/dream-stream-list/pull/77) ist seit dem 31. Oktober 2026 um 00:53:10 UTC gemergt (`11c68aa1fd885cc4d8cede7e5f6c3befaa65841a`) und im Release enthalten. **Ein erneuter erfolgreicher Reload-/Sitzungstest nach diesem Update ist noch nicht bestätigt.**

## Freigabe, Restrisiken und offene Nachweise

Nils akzeptierte am 31. Oktober 2026 vor Integration von PR #81 die dokumentierten kleinen Restrisiken für fortlaufende/autonome Releases. Die ausdrückliche V1-Annahme ist davon zu unterscheiden. Beide beseitigen keine technischen Risiken und belegen keine offenen Prüfungen:

- Tagprüfung und Push sind nicht atomar; andere Registrywriter können dazwischen schreiben. Die Workflow-Concurrency schützt nicht vor externen Writern.
- Web/API und ihre `stable`-Tags werden getrennt publiziert. Teilpublish, veraltete/gemischte Tags und blockierte Wiederholungen bleiben möglich; Deploy verwendet ausschließlich das Digestpaar.
- Prüfungen von `main` und Update von `deploy` sind nicht atomar gekoppelt. Die Publishwarteschlange ist begrenzt; [Recovery](release-recovery.md) statt blindem Retry.
- Branchschutz, Paketprivatsphäre und minimale Controller-/Registryrechte nicht aus einem grünen Lauf ableiten. Vorherige Befunde und Betriebsanforderungen stehen in der [Compose-Anleitung](COMPOSE-DEPLOYMENT.md).

Für V1-B4 / [V1-AC-08/09](V1-SCOPE.md) bleiben die folgenden Nachweise als zukünftige Arbeit offen; sie sind kein globaler Blocker der ausgesprochenen V1-Annahme:

1. Reload-/Sitzungswiederherstellung am aktualisierten privaten Ziel bestätigen; danach vollständigen V1-Produkt-Smoke durchführen.
2. Gespeicherte Daten über kontrollierten Ziel-Neustart/Neuerstellung mit demselben Volume nachweisen; `healthy` allein genügt nicht.
3. WAL-konsistentes Backup und isolierten Restore in ein anderes Volume real prüfen, einschließlich Kontentrennung und Ablehnung alter Write-Tokens. Kein Datenrollback durch Imagewechsel.
4. Vollständigen echten Galaxy-S25-/Vivaldi-/Gboard-Smoke ausführen: Login, Eingabe, Checkbox, Überschrift, Delete/Undo, Drag, Suche, Reload, Netzverlust/Recovery und Logout. Der bisherige sichere private Tab ist nur ein Teilnachweis.

Die V1-Annahme ist keine Offline-/Mehrgeräteabnahme und kein Nachweis der oben offenen Tests. Historische Vorbereitungs- und B2/B3-Handoffs bleiben Nachweise ihrer jeweiligen Quellstände, nicht Behauptungen über den heutigen Betrieb. Diese Aktualisierung betrifft Repositorydokumente; ein Notion-Abgleich ist nicht nachgewiesen.
