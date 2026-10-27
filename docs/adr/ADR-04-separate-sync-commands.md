# ADR-04 – Getrennte Inhalts-, Existenz- und Ordnungsbefehle

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Vollständiger Text-/Checkboxstand, Existenz und manuelle Ordnung haben ausdrücklich verschiedene Konfliktregeln.

## Entscheidung

Getrennte Inhalts-, Existenz- und Ordnungsbefehle. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; kein pauschales Hochladen des ganzen lokalen Streams.

## Alternativen

Feldweiser Merge, serverseitiges Toggle und pauschales Stream-Upsert würden vereinbarte Absichten verfälschen.

## Konsequenzen

Create, vollständiges PutContent, Delete, Restore und ManualOrder getrennt; nur Restore belebt bekannte gelöschte IDs wieder.

## Verifikation

AC-26/27/28/34/36/37 und echte konkurrierende Servereingangsfolgen testen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 6 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
