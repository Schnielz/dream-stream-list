# ADR-14 – Manuelle konsistente Backups, getesteter Restore mit neuer Sync-Epoche

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Eine konsistente manuelle Sicherung muss Daten und Replaymetadaten gemeinsam wiederherstellbar halten.

## Entscheidung

Manuelle konsistente Backups, getesteter Restore mit neuer Sync-Epoche. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; keine automatische Bereinigung, kein Rückwärtsmigrationsversprechen durch Image-Rollback.

## Alternativen

Keine unkoordinierte Einzeldateikopie einer laufenden WAL-Datenbank, automatische Löschregel oder Zero-RPO-Zusage.

## Konsequenzen

SQLite-Backup-API, kollisionssichere Veröffentlichung und isolierter Restore mit neuer Serverepoche vor Bedienung; Clients behalten unbestätigte Absichten.

## Verifikation

Tatsächlichen Restore, große alte Cursor/Watermarks und verspätete Requests alter Epoche ohne Domain-/Revisions-/Watermarkänderung prüfen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 11 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
