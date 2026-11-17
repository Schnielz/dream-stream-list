---
name: dsl-backend-dev
description: Backend- und SQLite-Änderungen invariantenfest umsetzen.
---

# Dream Stream Backend

## Wann verwenden

**Verwenden bei:** Fastify, SQLite, Migration, Authentifizierung/Autorisierung oder Mutation. **Nicht verwenden für:** Infrastrukturänderungen oder reine Schemata ohne Serververhalten (dafür `dsl-api-first`). Taskbrief und betroffene [V1-ACs](../../../docs/V1-SCOPE.md) lesen, ADRs nur zur betroffenen Entscheidung.

## Ablauf

1. HTTP-Validierung, Domain und Storage trennen. Gemeinsame Verträge zuerst. `GET /health` beweist keine Persistenz oder fachliche API.
2. Risikobasierte Regression/Fehlerfälle mit `Fastify.inject` und echter temporärer SQLite-Datei; keine komplett gemockte DB als Transaktionsnachweis.
3. Migration versioniert/atomar; WAL, Foreign Keys, Readiness und Wiederöffnen prüfen. Vorhandenes Konto-/Stream-/Mitgliedschaftsmodell wiederverwenden.
4. Autorisierung, gültige Sitzung und Revision/Precondition mit Mutation in derselben kurzen Transaktion prüfen. Stale Writes ohne Teilmutation ablehnen; Ergebnis für sichere Reconciliation bestimmen, kein blindes Retry verlangen.
5. Parametrisiertes SQL; keine Hash-/Netzwerkarbeit unter DB-Schreiblock, eine Writerinstanz. Sichere Cookies, Hashing, CSRF/Originprüfung und Rate-Limit bleiben. Keine privaten Daten/Secrets loggen.
6. Inhalt/Existenz/Ordnung getrennt; kein pauschales Stream-Upsert oder Wiederbeleben durch Edit. Online-Undo darf fremde Änderungen nicht still überschreiben. Keine Offline-/Replayengine ohne separaten Auftrag.

7. [Featurelistenpflege](../../../docs/FEATURE-LIST.md) beachten: Anforderung, Arbeitsbeginn, Integration und Abnahme mit Quellen an den autorisierten MCP-Orchestrator zur Pflege und zum exakten Read-back übergeben. Offene Telefonabnahme und pausierten Vollversionsbacklog klar unterscheiden; stündlicher Abgleich ersetzt keine Übergangspflege. Keine externen Writes durch Leaf-Agenten.

## Pitfalls

Vorab-Autorisierung allein schützt nicht gegen konkurrierenden Sitzungs-/Rechtewechsel. Stale-Write-Schutz muss auch nach Restore gelten. Kein neues ORM, Runtime-/Paketupdate oder Hostzugriff als beiläufige Vereinfachung. Jede neue Migration auch in `scripts/backup_snapshot.py` (Versionsliste, Migrationsnamen) und dessen Test eintragen, sonst lehnt das nächtliche Backup das neue Schema ab. SQLite wertet `CHECK` mit Ergebnis `NULL` als erfüllt: Nullbare Spalten in Bedingungen ausdrücklich mit `IS NOT NULL` absichern. `date(x) IS x` erkennt normalisierte Tage (`2026-02-30`), aber `strftime`/`time` behalten `24:00`/`24:30` unverändert: Stunden separat begrenzen (z. B. `substr(x, 12, 2) < '24'`). Best-effort-Schreibzugriffe neben Lesepfaden (z. B. „zuletzt benutzt“) mit `busy_timeout = 0` ausführen und Fehler verwerfen; better-sqlite3 wartet sonst bis zu 5 s auf die Schreibsperre.

## Verifikation

Fokussierte echte SQLite-/API-Tests während der Arbeit (`npm run test:unit` als vorhandener Runner); finale Vollsuite `npm run check` einmal je endgültigem Codeblock einschließlich Strict types/Lint/Build. Kurzer Handoff: Transaktions-/Autorisierungsnachweis, Migration/Rollback, tatsächliche Checks und Grenzen. Doku-only strukturell gemäß [Workflow](../../../docs/WORKTREE-REVIEW-CONVENTIONS.md).
