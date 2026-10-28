# Entwicklungsstand

**Stand:** 27. Oktober 2026 · Integrationsbasis `main` bei `58cc9f273dbd88235d4b0effe7d122b33d9ad7be` (B2 + Compose-Vorbereitung). B3 unabhängig nachgeprüft; Integration und kombinierte Abschlussprüfungen im Feature-PR #73. Keine vollständige V1-Abnahme.

## Aktuelle Priorität und Freigabe

- Freigegeben ist **Online-V1 vor vollständiger Offline-/Mehrgerätebearbeitung**. Einstieg: [V1-Plan](docs/IMPLEMENTATION-PLAN.md), [V1-Scope/Abnahme](docs/V1-SCOPE.md), [Workflow](docs/WORKTREE-REVIEW-CONVENTIONS.md).
- B2 ist integriert. B3-Entwicklung ist freigegeben. Deploymentvorbereitung ist mit PR #72 integriert und folgt dem Certification-Platform-Muster (Compose/GHCR/Portainer); Kubernetes ist verworfen und PR #71 ohne Merge geschlossen. Keine daraus abgeleitete Freigabe für Host-/Proxyänderungen oder Livebetrieb. B4-Geräte-/Betriebsgates bleiben offen.
- ADR-17 ist **Accepted**; [ADR-18](docs/adr/ADR-18-online-mutation-results.md) ebenfalls, jeweils nach unabhängigem Review und gezielter Nachprüfung. Entscheidungen und lokale Tests ersetzen keine Produkt-/Betriebsabnahme. Trackeränderungen schließen keine historischen Issues allein durch V1-Teilumfänge.
- Die frühere DSL-001–048-Freigabe bleibt Vollversionsbacklog. [Paketzuordnung](docs/planning/V1-DSL-MAPPING.md) trennt reuse/partial/defer; kein historisches Issue wird allein durch einen V1-Teilumfang geschlossen.

## V1-B1/B2: Ergebnis und Grenzen

- **B1 integriert (PR #69):** Registrierung, Login/Logout, kontogebundene Stream-/Eintragsanzeige und Recovery bei fehlendem CSRF-Cookie. Unabhängiges Review einschließlich Recovery-Fix bestanden.
- **B2 integriert (PR #70):** Online-Create/Edit/Checkbox/Überschrift/Delete und fünf Sekunden Undo, atomarer Stream-CAS, konto-/streamgebundene Ergebnisidentität und Absenzbarriere. Das Blockreview fand einen Lost-Update-Pfad beim Reload mit Entwurf; Korrektur und Regressionen wurden unabhängig mit `pass` nachgeprüft. Integrationsstatus und exakter Commit stehen im Feature-PR.
- [Onlinevertrag](docs/ONLINE-MUTATIONS.md) und [B2-Handoff](docs/V1-B2-HANDOFF.md) enthalten Nachweise und Grenzen. Schema 2 hat keine Downmigration; ein altes B1-Binary ist kein Rollback. Writerstart invalidiert alte Write-Tokens auch nach Restore.
- Echte lokale HTTPS-/Chromiumtests verwenden Fastify und isolierte synthetische SQLite-Daten. Kein Galaxy-S25-/Vivaldi-/Gboard-Smoke, kein privates Deployment-, Persistenz- oder Betriebsbackup-/Restore-Gate. B3/B4 und die vollständige V1-Abnahme bleiben offen.
- Unbestätigte Entwürfe liegen nur im Tab-Speicher; keine Crash-Durability oder Offlinequeue. Bekannte B1-Grenzen verspäteter `Set-Cookie`-Header nach unklarem Login/Logout bleiben offen; Details im [Onlineadapter](apps/web/README.md).

## V1-B3: unabhängig nachgeprüft

Auswahl/Long-press, Einzel-/Mehrfach-Drag/Papierkorb, atomare Reihenfolge/Batch-Delete/Undo, sichere Suche/Treffernavigation, Details und Inline-Fokus/Scroll sind implementiert. Das unabhängige Review verlangte die Korrektur eines P1: Entwürfe extern gelöschter Inlineziele waren unzugänglich. Recoverypanel mit auswählbarem Text, Checkboxzustand und explizitem Verwerfen ist unabhängig nachgeprüft; beide realen Reload-/Stale-Regressionen wurden RED/GREEN beobachtet. Final bestehen `npm run check` und 17 echte HTTPS-/API-/SQLite-Browsertests. [B3-Handoff](docs/V1-B3-HANDOFF.md) benennt Nachweise und gezielten Nachprüfungsumfang. Gezielte unabhängige Nachprüfung PASS (2 reale Regressionen, 26 Angular-Tests). Compose-Main konfliktfrei übernommen; kombinierte Abschlussprüfungen im PR. Kein echter Telefonnachweis durch diese lokalen Tests.

## Erhaltene Arbeit und Rechte

- **DSL-016 pausiert:** Passwortreset im Worktree `dsl016` bleibt unangetastet und ist kein V1-Blocker. Fremde Bootstrapänderungen im Root und andere Worktrees bleiben erhalten.
- Keine Erweiterung bestehender Deploymentrechte, keine Infrastruktur-/DNS-/Proxy-/Hoständerung, kein öffentlicher Cloudflare-Tunnel oder vorgezogener VPN-Scope. Externe Writes nur am konkret freigegebenen Ziel mit exaktem Read-back.
- [Historischer Stand](docs/archive/development-state-before-v1.md), [Plan 1.0](docs/archive/IMPLEMENTATION-PLAN-1.0.md) und `docs/planning/work-items.json` bleiben Backlogreferenzen; keine Vollversionsabnahme durch B1/B2.
