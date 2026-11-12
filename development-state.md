# Entwicklungsstand

**Stand:** 12. November 2026 · `main` bei `ceca951` (PR #183); letzter Main-Lauf inklusive Publikation erfolgreich (ADR-22: jeder Main-Merge wird automatisch auf `deploy` promotet). Online-V1 wurde am 31. Oktober 2026 von Nils angenommen. Was Nils noch tun muss, steht ausschließlich unter „Offen bei Nils“; alles andere ist bestätigt oder Agentenarbeit.

## Jetzt dran (Reihenfolge)

Entscheidungen vom 7. November 2026 siehe [Plan](docs/IMPLEMENTATION-PLAN.md#entscheidungen-7-november-2026); aktuelle Issues im Meilenstein [MVP – aktuell](https://github.com/Schnielz/dream-stream-list/milestone/6).

1. **MVP-S1 #119** erledigt: API zum Anlegen, Umbenennen und bestätigten Löschen integriert (PR #135, Schema 3).
2. **VPN-Zugang #136** erledigt: Tailscale läuft seit 8. November 2026 (Betrieb: Notion „Raspi 5 → Tailscale“, [Anleitung](docs/operations/VPN.md)).
3. **MVP-S2 #138** erledigt (von Nils am 9.11. auf dem Telefon abgenommen): Streamverwaltung in der UI (`StreamAdmin`, siehe [Web-README](apps/web/README.md)); Wechsel und Verwaltung teilen eine Sperre (`SessionState.canSwitch`/`streamsEditable`). Zustand je Stream bleibt zurückgestellt.
   3a. **Streamliste statt Picker** erledigt (PR #149, von Nils am 9.11. auf dem Telefon abgenommen).
4. **UI-Finish #107** erledigt (PR #146, #148; Issue am 9.11. nach Abnahme durch Nils geschlossen).
5. **B4-Nachweise** ([#45](https://github.com/Schnielz/dream-stream-list/issues/45)): Reload, Neustartpersistenz und Telefon-Smoke von Nils am 9.11. bestanden. Backup-Skript und [Anleitung](docs/operations/BACKUP.md) gemergt (PR #155); von Nils eingerichtet, erster nächtlicher Lauf am 12.11. erfolgreich. Offen: isolierter Restore-Test (siehe unten).
6. **Minimales Offline** ([#137](https://github.com/Schnielz/dream-stream-list/issues/137), [ADR-24](docs/adr/ADR-24-minimal-offline-outbox.md)): Phase 1 (PR #157) von Nils am 10.11. auf dem Telefon bestätigt; Phase 2 (Warteschlange, `apps/web/src/app/outbox.ts`) mit PR #159 gemergt, von Nils am 11.11. auf dem Telefon bestätigt; #137 geschlossen.
7. Flakes: #113 und #134 am 12.11. geschlossen (seit PR #161 nicht wieder aufgetreten). #130/#173 (Bearbeiten per Tastatur nach Escape) mit PR #183 geschlossen (Testrace); #118 offen (in CI per `--grep-invert` ausgenommen). Auth-Untersuchung #104 auf Nils' Entscheidung am 11.11. geschlossen.
8. **Kurze Links & Vorschau** ([#126](https://github.com/Schnielz/dream-stream-list/issues/126), [ADR-25](docs/adr/ADR-25-link-preview.md), von Nils am 11.11. freigegeben): Teil 1 kurze Links ausgeliefert und von Nils am 11.11. bestätigt; Teil 2 Vorschau (Vorschau-Container `preview`, PR #165/#166) am 11.11. von Nils freigegeben und ausgeliefert (`deploy` bei `Deploy 1951b57b00bb`); von Nils am 11.11. auf dem Telefon abgenommen; #126 geschlossen. Danach: Dark Mode [#164](https://github.com/Schnielz/dream-stream-list/issues/164) erst nach Freigabe.
9. **Suche über alle Streams** ([#179](https://github.com/Schnielz/dream-stream-list/issues/179), [ADR-27](docs/adr/ADR-27-cross-stream-search.md)): Lese-Endpunkt `GET /v1/search`, Ausschnitt/Markierung im Client, offline im Lesecache. Unabhängig reviewt, mit PR #181 ausgeliefert und von Nils am 12.11. auf dem Telefon abgenommen; #179 geschlossen.
10. **Agenten-Schnittstelle** ([#180](https://github.com/Schnielz/dream-stream-list/issues/180)): [ADR-28](docs/adr/ADR-28-agent-tokens-mcp.md) als Proposed nach unabhängigem Review; Umsetzung erst nach Nils' Entscheidungen.
11. **Filter „Abgehakte anzeigen“** ([#184](https://github.com/Schnielz/dream-stream-list/issues/184)): Checkbox direkt im Stream (Standard an, pro Gerät und Konto, global für alle Streams), erweiterbare Filterlogik (`stream-filter.ts`), Animation beim Aussortieren (`row-motion.ts`) und beim Umsortieren (`row-flip.ts`). Rein clientseitig, kein API-/Vertragswechsel. Unabhängig reviewt (fünf Runden); Initial-Bundle rund 528 kB über der 500-kB-Warnschwelle, akzeptiert. Telefonabnahme offen.

## Offen bei Nils

Einzige Quelle für Aufgaben, die nur Nils erledigen kann. Erledigtes wird hier gelöscht, nicht nur in Issues vermerkt.

- **ADR-28 entscheiden** ([#180](https://github.com/Schnielz/dream-stream-list/issues/180), [ADR-28](docs/adr/ADR-28-agent-tokens-mcp.md#offene-entscheidungen-für-nils)): sieben offene Entscheidungen (je mit Empfehlung) zu Agenten-Tokens und MCP-Server; danach Freigabe für Phase 1.
- **Filter „Abgehakte anzeigen“ auf dem Telefon prüfen** ([#184](https://github.com/Schnielz/dream-stream-list/issues/184)): Checkbox aus → Eintrag abhaken (Haken kurz sichtbar, Zeile klappt zu), Hinweis „N abgehakte ausgeblendet · Anzeigen“, Neuladen behält die Einstellung; Eintrag per Ziehen und per Pfeiltasten verschieben (Zeilen gleiten, Liste springt nicht).
- **Isolierten Restore-Test auf dem Pi ausführen** ([#45](https://github.com/Schnielz/dream-stream-list/issues/45), [Anleitung › Restore](https://github.com/Schnielz/dream-stream-list/blob/main/docs/operations/BACKUP.md#restore-isoliert-nie-über-die-live-datei)): neuestes Backup in ein Testverzeichnis kopieren, `PRAGMA integrity_check` und Streamzahl melden, Testkopie löschen. Hermes hat keinen Hostzugriff auf den Pi.

## Aktuelle Priorität und Freigabe

- Freigegeben ist **Online-V1 vor vollständiger Offline-/Mehrgerätebearbeitung**. Einstieg: [V1-Plan](docs/IMPLEMENTATION-PLAN.md), [V1-Scope/Abnahme](docs/V1-SCOPE.md), [Workflow](docs/WORKTREE-REVIEW-CONVENTIONS.md).
- B1/B2 und **B3 (PR #73)** sind integriert. Compose/GHCR/Portainer ersetzt den verworfenen Kubernetesansatz; PR #71 wurde ohne Merge geschlossen. PR #81 aktiviert die geprüfte automatische Main-Veröffentlichung; Releaseworkflow `41179221698` ist erfolgreich. Die frühere Deaktivierung ist historisch, kein aktueller Blocker.
- Nils akzeptierte am 31. Oktober 2026 vor PR #81 die dokumentierten kleinen Restrisiken für fortlaufende/autonome Releases. Tag-/Ref-Races, getrennte Imagepublikationen und Smoke/Publish-Neubau bleiben technische Grenzen; [Recovery](docs/release-recovery.md). Keine daraus abgeleiteten zusätzlichen Host-/DNS-/Proxyrechte.
- **B4-Nachweise:** Reload-/Sitzungstest, Ziel-Neustartpersistenz und Telefon-Smoke von Nils am 9. November 2026 bestanden. Nächtliches Backup läuft seit 12.11.; offen ist nur der isolierte Restore-Test (siehe „Offen bei Nils“).
- ADR-17 ist **Accepted**; [ADR-18](docs/adr/ADR-18-online-mutation-results.md) ebenfalls, jeweils nach unabhängigem Review und gezielter Nachprüfung. Entscheidungen und lokale Tests ersetzen keine offenen Betriebs-/Gerätenachweise. Trackeränderungen schließen keine historischen Issues allein durch V1-Teilumfänge.
- Die frühere DSL-001–048-Freigabe bleibt Vollversionsbacklog. [Paketzuordnung](docs/planning/V1-DSL-MAPPING.md) trennt reuse/partial/defer; kein historisches Issue wird allein durch einen V1-Teilumfang geschlossen.

## Integrierte Produktblöcke und Grenzen

- **B1 (PR #69):** Registrierung, Login/Logout, kontogebundene Stream-/Eintragsanzeige und Recovery bei fehlendem CSRF-Cookie. Unabhängiges Review einschließlich Recovery-Fix bestanden.
- **B2 (PR #70):** Online-Create/Edit/Checkbox/Überschrift/Delete und fünf Sekunden Undo, atomarer Stream-CAS, konto-/streamgebundene Ergebnisidentität und Absenzbarriere. Lost-Update-Pfad beim Reload mit Entwurf im Blockreview korrigiert und unabhängig nachgeprüft. [Onlinevertrag](docs/ONLINE-MUTATIONS.md), [historischer B2-Handoff](docs/V1-B2-HANDOFF.md).
- **B3 (PR #73, gemergt am 28. Oktober 2026):** Auswahl/Long-press, Einzel-/Mehrfach-Drag/Papierkorb, atomare Reihenfolge/Batch-Delete/Undo, sichere Suche/Treffernavigation, Details und Inline-Fokus/Scroll. Review-P1 zu unzugänglichen Entwürfen extern gelöschter Inlineziele mit Recoverypanel behoben und unabhängig nachgeprüft. [Historischer B3-Handoff](docs/V1-B3-HANDOFF.md) hält RED/GREEN-, Review- und kombinierte Testergebnisse fest; kein vollständiger Telefon- oder Betriebsnachweis daraus.
- **Reload-Sitzungsfix (PR #77):** seit 31. Oktober 2026 integriert und im aktuellen Release enthalten; Erfolg am privaten Ziel nach dem Update noch nicht bestätigt. Registrierung/Login und gespeicherte Einträge wurden zuvor durch Nils getestet, beide Container jetzt als healthy gemeldet; Details und Nachweisgrenzen im [Deploymentstand](docs/DEPLOYMENT-STATUS.md).
- Schema 2 hat keine Downmigration; ein altes B1-Binary ist kein Rollback. Writerstart invalidiert alte Write-Tokens auch nach Restore. Zielbackup und isolierter Restore sind dennoch real zu prüfen.
- Unbestätigte Entwürfe liegen nur im Tab-Speicher; noch keine Offlinequeue (ADR-24 Phase 2). Seit Phase 1 (#137): installierbare App (Service Worker nur für die App-Hülle) und Lesecache je Konto, offline sichtbar als veraltet und nur lesbar. Bekannte B1-Grenzen verspäteter `Set-Cookie`-Header nach unklarem Login/Logout bleiben offen; Details im [Onlineadapter](apps/web/README.md).

## Erhaltene Arbeit und Rechte

- **DSL-016 pausiert:** Passwortreset im Worktree `dsl016` bleibt unangetastet und ist kein V1-Blocker. Fremde Bootstrapänderungen im Root und andere Worktrees bleiben erhalten.
- Keine Erweiterung bestehender Deploymentrechte, keine neuen Infrastruktur-/DNS-/Proxy-/Hoständerungen, kein öffentlicher Cloudflare-Tunnel; VPN nur gemäß [ADR-23](docs/adr/ADR-23-vpn-first-minimal-offline.md), Einrichtung durch Nils. Externe Writes nur am konkret freigegebenen Ziel mit exaktem Read-back.
- [Historischer Stand](docs/archive/development-state-before-v1.md), [Plan 1.0](docs/archive/IMPLEMENTATION-PLAN-1.0.md) und `docs/planning/work-items.json` bleiben Backlogreferenzen; keine Vollversionsabnahme durch B1–B3. Kein bestätigter Notion-Abgleich durch dieses Repositoryupdate.

## CI-Minuten (Stand 12. November 2026)

Free-Plan, privates Repo: 2.000 gehostete Minuten pro Monat. Ein Merge kostete ca. 35–40 Minuten (PR-Lauf ca. 14: `validate` 6 + `build-arm64` 8; main-Lauf ca. 22: `validate` 6 + `build-arm64` 10 + `publish` 6). Maßnahmen: `build-arm64` läuft in Pull Requests nur bei image-relevanten Änderungen (Dockerfile, `ops/`, `scripts/`, `.github/`, `apps/api/`, Paketdateien), auf `main` immer; Layer-Cache (`type=gha`) von `build-arm64` auf `main` an `publish` und spätere PRs. Dauerhaft: Self-hosted Runner auf dem Pi gemäß [ADR-26](docs/adr/ADR-26-self-hosted-pi-runner.md) (Issue #150). **Seit 11. November 2026 aktiv:** Runner `pi5-dsl` von Nils eingerichtet ([Anleitung](docs/operations/SELF-HOSTED-RUNNER.md)), Variable `DSL_RUNNER` gesetzt; PR-, Main- und Publish-Läufe laufen ohne gehostete Minuten auf dem Pi (Messung in #150). Zurück zu GitHub: Variable löschen. Offen: instabiler UI-Test #173. Falscher Read-back-Fehler beim Deploy (#175) behoben: bis zu fünf Read-backs im Abstand von 2 s, danach weiterhin geschlossenes Scheitern; im Main-Lauf 43168300428 bestätigt, Issue geschlossen. Auf dem wiederverwendeten Pi-Checkout scheiterte „Update deployment branch“ an einer verwaisten Deploy-Worktree-Registrierung (Lauf 43120778671, #174 nicht ausgerollt); der Schritt räumt sie jetzt vor und nach dem Lauf auf. Budget in den GitHub-Billing-Einstellungen setzt Nils.
