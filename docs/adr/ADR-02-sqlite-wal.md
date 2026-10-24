# ADR-02 – SQLite/WAL auf lokalem SSD-Speicher

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Persistenter Serverzustand muss mit dem vorhandenen SSD-/ARM64-Ziel und einem Writer betreibbar bleiben.

## Entscheidung

SQLite/WAL auf lokalem SSD-Speicher. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden, Host-/Imageprüfung ausstehend; kein zusätzlicher PostgreSQL-Dienst im MVP.

## Alternativen

PostgreSQL als zusätzlicher Dienst ist im MVP nicht nötig; eine Netzwerkdatei für die laufende SQLite-Datenbank ist ungeeignet.

## Konsequenzen

WAL/Foreign Keys und kurze atomare Transaktionen; lokale SSD-Einbindung, native Bibliothek und Ressourcen werden praktisch geprüft.

## Verifikation

Migration, Wiederöffnen, WAL-/Backupkonsistenz und exakten ARM64-Containerlauf nachweisen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 5, 10 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
