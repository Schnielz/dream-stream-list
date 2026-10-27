# ADR-09 – Einsekündiges aktives Polling und sofortiger Upload

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Sichtbare aktive Heimnetzclients sollen Änderungen innerhalb von fünf Sekunden sehen; Hintergrundbetrieb ist nicht MVP.

## Entscheidung

Einsekündiges aktives Polling und sofortiger Upload. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; fünf Sekunden für sichtbare, aktive Ansichten im Heimnetz praktisch prüfen. Kein Hintergrundsync im MVP.

## Alternativen

SSE/WebSockets würden einen zusätzlichen Reconnect-/Pushpfad einführen; später gezielt optimieren, falls nötig.

## Konsequenzen

Eligible Upload sofort, aktives Polling im Sekundentakt und sofortiger Reaktivierungsabgleich; keine Fristgarantie für suspendierte Ansichten.

## Verifikation

Aktiven Zweitclient unter definiertem erreichbarem Heimnetz messen; Löschfrist beginnt nach Undoende. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 6, 7 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
