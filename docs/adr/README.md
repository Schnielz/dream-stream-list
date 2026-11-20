# Architekturentscheidungen (ADRs)

Dieser Index erschließt einzelne Markdown-Entscheidungsdokumente für Entwickler und Agenten. Vor architekturrelevanten Änderungen die [Architektur-Instructions](../instructions/architecture.md) und die betroffenen ADRs lesen.

## Aktueller V1-Einstieg

[ADR-17 – Online-V1](ADR-17-online-first-v1.md) ist **Accepted**, nach unabhängigem Review. Nutzerpriorität: [V1-Scope](../V1-SCOPE.md) und [kurzer Plan](../IMPLEMENTATION-PLAN.md). ADR-04–09/11/13/14 bleiben Vollversionsreferenzen; ihre Offline-/Vollabnahmepflichten werden für V1 gezielt überlagert, nicht historisch gelöscht. Keine neuen Deploymentrechte.

- [ADR-18 – Online-Mutationen](ADR-18-online-mutation-results.md): Accepted nach unabhängigem Review und gezielter Nachprüfung; CAS, fünf Sekunden Undo und atomare Aufklärungsbarriere für V1-B2. Geräte-/Betriebsgates bleiben offen.
- [ADR-19 – Bewusste Test-Promotion](ADR-19-manual-test-promotion.md): historisch Accepted, inzwischen durch [ADR-22](ADR-22-automatic-main-promotion.md) abgelöst.
- [ADR-22 – Automatische Main-Promotion](ADR-22-automatic-main-promotion.md): Accepted; dokumentiert Nils' neue Entscheidung und den seit PR #121 integrierten Workflow. Main-Pushes promoten nach bestandenen Gates automatisch auf den vorhandenen `deploy`-Branch; der bekannte Real-E2E-Fall #118 bleibt eng begrenzt nicht blockierend.
- [ADR-20 – Mehrere private Streams und Namen](ADR-20-private-multiple-streams.md): Accepted nach unabhängigem Review (PR #135); Schema 3, private Anlage/Liste/Umbenennen/bestätigtes Soft-Delete. Kein Deploymentgate.
- [ADR-23 – Unterwegs per VPN, danach minimales Offline](ADR-23-vpn-first-minimal-offline.md): Accepted (Nils, 7. November 2026); stellt die volle Offline-Sync-Engine (ADR-04–09) bis zum nachgewiesenen Bedarf zurück und überlagert die VPN-Zurückstellung in ADR-10, C2, Spezifikation und AGENT-WORKFLOW.
- [ADR-25 – Kurze Links und Webseitenvorschau](ADR-25-link-preview.md): Accepted (Nils, 11. November 2026); kurze Links ausgeliefert, Vorschau über einen eigenen Container mit SSRF-Schutz, Bilder nur über den Pi; Container `preview` am 11. November 2026 freigegeben und ausgeliefert.
- [ADR-24 – Minimales Offline: PWA-Hülle, Lesecache und kleine Warteschlange](ADR-24-minimal-offline-outbox.md): Accepted (Nils, 10. November 2026); Warteschlange nur für Neuanlage und Abhaken mit Resolve-zuerst und Rebase auf frischen Token, ohne Serveränderung. Taskbrief: [MINIMAL-OFFLINE](../MINIMAL-OFFLINE.md).
- [ADR-26 – Self-hosted CI-Runner auf dem Pi 5](ADR-26-self-hosted-pi-runner.md): Accepted (Nils, 11. November 2026). Runnerwahl über die Repository-Variable `DSL_RUNNER`, ohne Variable GitHub-gehostet. Rootless Docker ohne Zugriff auf den Produktiv-Socket. Einrichtung auf dem Host durch Nils ([Betrieb](../operations/SELF-HOSTED-RUNNER.md)).
- [ADR-27 – Streamübergreifende Inhaltssuche](ADR-27-cross-stream-search.md): Accepted (Variante A laut Implementierungsbrief zu #179, unabhängig reviewt am 12. November 2026); Lese-Endpunkt `GET /v1/search` mit Kontentrennung, Ausschnitt/Markierung im Client, Offline-Suche im Lesecache (ADR-24). Die Worker-Suche aus ADR-11 bleibt der Vollversionsweg.
- [ADR-28 – Agenten-Tokens mit Rechten pro Token und MCP-Server](ADR-28-agent-tokens-mcp.md): **Accepted** – Entscheidungen von Nils am 12. November 2026 (#180). Bearer-Tokens nur unter `/v1/agent/`, Rechte `read`/`create`/`check`/`edit`/`delete` auf die bestehenden Mutationsbefehle abgebildet, getrennte Ergebnisdatensätze je Akteur, MCP-Server nur über die öffentliche API. Löschrecht erlaubt, aber standardmäßig aus und nur nach bestätigter Warnung.
- [ADR-30 – Streams teilen mit Zustimmung und paralleler Bearbeitung](ADR-30-stream-sharing.md): **Accepted** – Entscheidungen von Nils am 14. November 2026 (#212); Einladung per einmaligem, ablaufendem und widerrufbarem Link mit ausdrücklicher Zustimmung, Rolle `editor`, Schema 6, Umbenennen/Löschen nur durch den Eigentümer, Polling alle 5 s, Agenten-Tokens auf geteilten Streams wie auf eigenen (Änderung von ADR-28); engerer Konfliktumfang je Eintrag als opt-in in Phase 2 (Ergänzung von ADR-18). Umsetzung und Merge (Produktivmigration) erst nach Go von Nils. ADR-29 ist für einen anderen Entwurf reserviert.
- [ADR-31 – Bilder an Einträgen: Speicher auf dem NAS (MinIO), Media-Dienst und Teilen aus dem Android-Menü](ADR-31-entry-images.md): **Accepted** (Entscheidungen von Nils am 19.11.2026, #230); Bilder neu kodiert (WebP 2048 px + 480-px-Vorschau, ohne EXIF/GPS) im privaten MinIO-Bucket `dream-stream` auf dem Synology-NAS, Metadaten in Schema 8 (vorwärts-only; Schema 7 ist das Fälligkeitsdatum), Auslieferung nur über `api` (Sitzung/Mitgliedschaft bzw. Agentenrecht `images`) an einen neuen internen Dienst `media` (`sharp`, MinIO-Zugangsdaten, 2-GB-Cache auf dem Pi), nie direkt aus MinIO. Keine eigene Bildsicherung (Versionierung + Lifecycle nur gegen versehentliches Löschen; NAS-Verlust = Bilder weg, akzeptiertes Risiko), gelöschte Bilder nach höchstens ≈ 14 Tagen weg (7 Tage Karenz + 7 Tage nicht aktuelle Version, Gesamtfrist von Nils am 19.11.2026 ausdrücklich bestätigt); MinIO-Policy mit ausdrücklichem `Deny` für Versions-/Bucket-Verwaltung, `imageId` vor dem `media`-Aufruf geprüft und reserviert, `media` nur über eigenes internes Netz `media-internal`. Teilen-Menü mit Dateien wird mitgebaut (zwei Releases, Gerätetest S25 als Gate), Agenten dürfen Bilder mit neuem Recht `images` lesen (MCP-Neubau). Annahme ist keine Merge-, Migrations-, Compose-, Proxy- oder Deploymentfreigabe; Phasen 0–4 mit Betriebs-Checkliste für Nils.
- [ADR-32 – Fälligkeitsdatum und optionale Uhrzeit pro Listeneintrag](ADR-32-entry-due-date.md): **Accepted** (16.11.2026, Entscheidungen von Nils, #125); E1 = B: ganztägig als schwebendes Kalenderdatum `{ date }`, mit Uhrzeit als UTC-Zeitpunkt auf die Minute plus IANA-Zone `{ at, zone }`, Anzeige in der Zone des betrachtenden Geräts (Originalzeit bei abweichender Zone), Umrechnung über eine gemeinsame Funktion `zonedLocalToUtc` mit festen Sommerzeitregeln; Schema 7 mit `due_date`/`due_at`/`due_tz` und `CHECK`, `content.due` im Inhaltsstand wie der Preis (gleiche Precondition, Undo, Cache, Warteschlange). Eingabe nur im Editor (E2 = A), Badge mit Heute/Morgen/überfällig (E3 = A), keine Text-Erkennung (E4 = A; **Nachtrag 17.11.2026, #247: aufgehoben**, Erkennung lokaler Formate im Text wie beim Preis; **Nachtrag 17.11.2026, #250:** Erkennung von Datum und Betrag nur beim Anlegen im Composer, nie im Bearbeiten-Dialog), Agenten/MCP mit `dueDate`/`dueTime`/`timeZone`/`clearDue` (E5 = A als angewendete Empfehlung, Nils kann überstimmen). Merge-Go vorab erteilt nach unabhängigem Review und grüner CI; rückwärtskompatibler MCP-Neubau **vor** dem Merge, Pi-Checkout danach.
- [ADR-33 – Erinnerungen vor der Fälligkeit per Web Push](ADR-33-entry-reminders-web-push.md): **Accepted** (20.11.2026, Entscheidungen von Nils, #262); Web Push aus der PWA (`ngsw`/`SwPush`, VAPID, RFC 8291 mit `node:crypto`) über einen neuen Versanddienst `push-relay` mit Egress wie `preview` (API bleibt ohne Internet); je Eintrag eine gemeinsame Erinnerung `content.remind` (Zahl + Einheit vor der Fälligkeit, Teil des Inhalts wie `due`) plus je Mitglied eine persönliche (eigene Tabelle und Opt-in-Route, für andere unsichtbar); Kalendertag-Fälligkeit: 09:00 in der Gerätezone der setzenden Person (`remind.zone`, MCP `timeZone` oder Europe/Berlin), Tage als Kalendertage, Eintragstext auf dem Sperrbildschirm; Setzen nur im Bearbeiten-Dialog und per MCP/Agent; Planer im API-Writer (30 s, Nachholen bis 1 h, höchstens einmal je Gerät). Schema 8 vorwärts-only (ADR-31 beansprucht ebenfalls 8: wer zuerst gemergt wird, nimmt 8); keine Implementierungs-, Compose- oder Mergefreigabe.

## Baseline

Die bestehenden Entscheidungen ADR-01 bis ADR-14 wurden aus dem Entscheidungsregister des unveränderten Architekturentwurfs 0.2 übernommen. Ihre ID und Bedeutung bleiben erhalten. Entwurfsentscheidung ist nicht gleich implementierte oder abgenommene Funktion; technische Gates bleiben in den jeweiligen Nachweisen/Issues sichtbar.

| ADR | Entscheidung |
|---|---|
| [ADR-01](ADR-01-modular-monolith.md) | Ein modularer Node-/Fastify-Prozess mit statischem Angular-Build |
| [ADR-02](ADR-02-sqlite-wal.md) | SQLite/WAL auf lokalem SSD-Speicher |
| [ADR-03](ADR-03-streams-memberships.md) | Stream und Mitgliedschaft als eigene Entitäten |
| [ADR-04](ADR-04-separate-sync-commands.md) | Getrennte Inhalts-, Existenz- und Ordnungsbefehle |
| [ADR-05](ADR-05-current-state-deltas.md) | Current-State-Deltas mit Revisionen |
| [ADR-06](ADR-06-permanent-replay-metadata.md) | Permanente minimale Tombstones und Schreiber-Watermarks |
| [ADR-07](ADR-07-durable-local-intents.md) | Durable lokale Absichten und immutable Versandumschläge |
| [ADR-08](ADR-08-held-delete-explicit-undo.md) | Gehaltene Löschung getrennt von versandfertiger Queue, Undo als ausdrückliches Restore |
| [ADR-09](ADR-09-active-polling.md) | Einsekündiges aktives Polling und sofortiger Upload |
| [ADR-10](ADR-10-private-https-origin.md) | Eine stabile private HTTPS-Origin für PWA und API |
| [ADR-11](ADR-11-worker-search-variable-viewport.md) | Lokale Worker-Suche und variable Listenfensterung |
| [ADR-12](ADR-12-cookie-auth-security.md) | Cookie-Sessions, Argon2id, CSRF-/Origin-Schutz und serverseitige Autorisierung |
| [ADR-13](ADR-13-arm64-digest-gitops.md) | Ein digestgepinntes ARM64-Appimage per bestehendem GitOps-Muster |
| [ADR-14](ADR-14-manual-backup-restore-epoch.md) | Manuelle konsistente Backups, getesteter Restore mit neuer Sync-Epoche |

## Neue oder ersetzende Entscheidungen

- [ADR-15 – Reproduzierbarer npm-Workspace](ADR-15-reproducible-workspace.md): Accepted nach zwei positiven unabhängigen Reviews; lokale Toolchain-Nachweise, keine Produkt-/Betriebsabnahme.
- [ADR-16 – JSON-Schema-draft-07-Verträge mit Fastify-Ajv](ADR-16-json-schema-contract-dialect.md): Accepted nach zwei unabhängigen Reviewrunden und Nils' Entscheidung vom 25. Oktober 2026; gemeinsamer versionierter Vertragskatalog, keine Implementierungsbehauptung außer dem vorhandenen Bootstrap-Health-Check.
- [ADR-21 – Einheitliche Node-26-Toolchain](ADR-21-node-26-toolchain.md): Accepted nach unabhängigem Review; löst nur den Node-/npm-Pin aus ADR-15 ab. Der finale CI-/ARM64-Nachweis steht vor Integration aus. 

- [ADR-Template](template.md) verwenden und nächste freie ID wählen; bestehende IDs nicht ändern.
- Proposed, Accepted, Superseded oder Rejected sowie Kontext, Alternativen, Konsequenzen, Verifikation und Referenzen ausdrücklich dokumentieren.
- Entschiedene Inhalte nicht stillschweigend überschreiben. Ablösungen in beide Richtungen verknüpfen.
- Spezifikationsänderungen und nötige Rechte separat klären; ein ADR schafft keine zusätzliche Befugnis.
- Kein Fortschrittslog in AGENTS.md; Projektstatus und Umsetzung bleiben im GitHub-Tracker.
