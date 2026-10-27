# ADR-11 – Lokale Worker-Suche und variable Listenfensterung

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

10.000 mehrzeilige Einträge sollen lokal schnell durchsuchbar sein, ohne Inhalt oder Reihenfolge zu verändern.

## Entscheidung

Lokale Worker-Suche und variable Listenfensterung. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden als Ansatz; Integration und echte 100-ms-Messung ausstehend.

## Alternativen

Suchserver, Filterliste, feste itemSize und ungeprüft experimentelles Autosize sind nicht der gewählte Ansatz.

## Konsequenzen

Worker mit Querygenerationen, sichere sichtbare Highlights und variable CDK-basierte Fensterung mit stabilen IDs/Höhen/Scroll-Ankern.

## Verifikation

Früher Viewport-/Drag-Nachweis und echte Galaxy-S25/Vivaldi-Messung: mindestens 95 Prozent höchstens 100 ms; kein Desktopersatz. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 8 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
