# ADR-01 – Ein modularer Node-/Fastify-Prozess mit statischem Angular-Build

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Eine private Origin und geringe Schreibparallelität benötigen einen überschaubaren transaktionalen Kern.

## Entscheidung

Ein modularer Node-/Fastify-Prozess mit statischem Angular-Build. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden im Entwurf; keine Microservices und kein SSR.

## Alternativen

Microservices, SSR und ein größeres Framework werden für den MVP nicht benötigt.

## Konsequenzen

Angular-Build und modulare Fastify-/TypeScript-API laufen in einer Instanz; HTTP, Fachmodell und SQL bleiben getrennte Codegrenzen.

## Verifikation

Tatsächlichen Build/Start und eine Writerinstanz prüfen; keine fertige API aus dem Entwurf ableiten. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 4, 10 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
