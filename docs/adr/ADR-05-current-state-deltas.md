# ADR-05 – Current-State-Deltas mit Revisionen

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Clients brauchen konsistenten aktuellen Zustand ohne unbegrenztes Ereignisarchiv.

## Entscheidung

Current-State-Deltas mit Revisionen. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; keine vollständige Ereignis- oder Nachbarhistorie.

## Alternativen

Keine vollständige Ereignis-/Nachbarhistorie und keine mutable Pagination mit voreiligem Cursor.

## Konsequenzen

Änderungsrevisionen und Ordnungsrevision aus einem konsistenten SQL-Snapshot; Vollsnapshotfallback ohne Löschen lokaler Absichten.

## Verifikation

Konkurrierende Writes, verdichtetes Delete/Restore, alte Cursor und Snapshot mit wartender Queue testen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 6 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
