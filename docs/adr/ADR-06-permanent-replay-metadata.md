# ADR-06 – Permanente minimale Tombstones und Schreiber-Watermarks

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Offlinearbeit und Wiederholungen haben keine fachliche Ablaufzeit.

## Entscheidung

Permanente minimale Tombstones und Schreiber-Watermarks. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; kein zeitlich ablaufender Retryschutz.

## Alternativen

TTL-Dedup würde alte Retries erneut wirksam machen; eine permanente Quittung pro Einzelaktion ist unnötig groß.

## Konsequenzen

Minimale Tombstones und kompakte Writer-Watermarks mit letzter Quittung/Digest; unveränderliche ausstehende Umschläge und lückenlose Zähler.

## Verifikation

ACK-Verlust plus intervenierendes Edit/Delete/Undo sowie Nummernlücke und Digestabweichung testen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 6 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
