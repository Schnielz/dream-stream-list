# Entwicklungsstand

**Stand:** 9. November 2026 · `main` bei `51a1e15` (PR #146); letzter Main-Lauf inklusive Publikation erfolgreich (ADR-22: jeder Main-Merge wird automatisch auf `deploy` promotet). Online-V1 wurde am 31. Oktober 2026 von Nils angenommen; offene Geräte-/Betriebsnachweise stehen im [Deploymentstand](docs/DEPLOYMENT-STATUS.md) (dort letzter verifizierter Stand 31. Oktober). Feature-Status je Epic: [Roadmap](docs/ROADMAP.md) (aus `roadmap-data.ts` erzeugt).

## Jetzt dran (Reihenfolge)

Entscheidungen vom 7. November 2026 siehe [Plan](docs/IMPLEMENTATION-PLAN.md#entscheidungen-7-november-2026); aktuelle Issues im Meilenstein [MVP – aktuell](https://github.com/Schnielz/dream-stream-list/milestone/6).

1. **MVP-S1 #119** erledigt: API zum Anlegen, Umbenennen und bestätigten Löschen integriert (PR #135, Schema 3).
2. **VPN-Zugang #136** erledigt: Tailscale läuft seit 8. November 2026 (Betrieb: Notion „Raspi 5 → Tailscale“, [Anleitung](docs/operations/VPN.md)).
3. **MVP-S2 #138:** Streamverwaltung in der UI (Anlegen, Umbenennen, bestätigtes Löschen; `StreamAdmin`, siehe [Web-README](apps/web/README.md)); Wechsel und Verwaltung teilen eine Sperre (`SessionState.canSwitch`/`streamsEditable`, auch in `select()` erzwungen, Test `stream-switch.spec.ts`). Das Aufteilen von `session-state.ts` in Zustand je Stream ist zurückgestellt: Solange der Wechsel bei Entwurf, laufender oder ungeklärter Speicherung und offener Prüfung gesperrt ist, kann nichts im falschen Stream landen. Neu bewerten, falls Mehrstream-Entwürfe gewünscht werden.
   3a. **Streamliste statt Picker** (Entscheidung Nils 9.11.): durchsuchbare Liste, Zurück-Pfeil und Geräte-Zurück führen zur Liste (siehe [Web-README](apps/web/README.md)); in PR #149 integriert, Telefonprüfung steht aus.
4. **UI-Finish #107** (P0): Restliste in PR #146 integriert; Überschriften-Optik und Profil-Initialen wie Mock V3 in PR #148; offen nur noch Abnahme durch Nils am Gerät (Kommentar in #107).
5. **B4-Nachweise** (#45): Reload, Neustartpersistenz und Telefon-Smoke von Nils am 9.11. bestanden. Backup: Skript `scripts/backup-to-nas.sh` und [Anleitung](docs/operations/BACKUP.md) (Ziel `/mnt/immich_nas/backups/hermes/dream-stream`, 7 Tage); Einrichtung und erster Lauf auf dem Pi stehen bei Nils aus, danach isolierter Restore-Test.
6. Flakes #113, #118, #130, #134 (P2) und Auth-Untersuchung #104: je höchstens 1 h, danach Quarantäne.

## Aktuelle Priorität und Freigabe

- Freigegeben ist **Online-V1 vor vollständiger Offline-/Mehrgerätebearbeitung**. Einstieg: [V1-Plan](docs/IMPLEMENTATION-PLAN.md), [V1-Scope/Abnahme](docs/V1-SCOPE.md), [Workflow](docs/WORKTREE-REVIEW-CONVENTIONS.md).
- B1/B2 und **B3 (PR #73)** sind integriert. Compose/GHCR/Portainer ersetzt den verworfenen Kubernetesansatz; PR #71 wurde ohne Merge geschlossen. PR #81 aktiviert die geprüfte automatische Main-Veröffentlichung; Releaseworkflow `41179221698` ist erfolgreich. Die frühere Deaktivierung ist historisch, kein aktueller Blocker.
- Nils akzeptierte am 31. Oktober 2026 vor PR #81 die dokumentierten kleinen Restrisiken für fortlaufende/autonome Releases. Tag-/Ref-Races, getrennte Imagepublikationen und Smoke/Publish-Neubau bleiben technische Grenzen; [Recovery](docs/release-recovery.md). Keine daraus abgeleiteten zusätzlichen Host-/DNS-/Proxyrechte.
- **Offene B4-Nachweise:** Reload-/Sitzungstest nach dem Update, Ziel-Neustartpersistenz, WAL-konsistentes Backup/isolierter Restore und vollständiger echter Telefon-/V1-Smoke bleiben trotz V1-Annahme offen. Betreiberbericht `healthy` und einzelne bisherige Gerätetests ersetzen diese Nachweise nicht.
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

## CI-Minuten (Stand 9. November 2026)

Free-Plan, privates Repo: 2.000 gehostete Minuten pro Monat. Ein Merge kostete ca. 35–40 Minuten (PR-Lauf ca. 14: `validate` 6 + `build-arm64` 8; main-Lauf ca. 22: `validate` 6 + `build-arm64` 10 + `publish` 6). Maßnahmen: `build-arm64` läuft in Pull Requests nur bei image-relevanten Änderungen (Dockerfile, `ops/`, `scripts/`, `.github/`, `apps/api/`, Paketdateien), auf `main` immer; Layer-Cache (`type=gha`) von `build-arm64` auf `main` an `publish` und spätere PRs. Dauerhaft: Self-hosted Runner oder GitHub Pro, siehe Issue #150 (nicht ohne Entscheidung von Nils). Budget in den GitHub-Billing-Einstellungen setzt Nils.
