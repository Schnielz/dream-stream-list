# ADR-07 – Durable lokale Absichten und immutable Versandumschläge

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Offlineabsichten müssen vor Anzeige einer Speicherbestätigung und unabhängig vom nächsten Netzwerkpaket erhalten bleiben.

## Entscheidung

Durable lokale Absichten und immutable Versandumschläge. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; kein Verlustschutz erst beim Netzwerkversand.

## Alternativen

Reiner In-Memory-Zustand, localStorage-Gesamtblob und beim Retry neu berechnete Payloads genügen nicht.

## Konsequenzen

IndexedDB/Dexie trennt Basis, dauerhafte Absichten und genau einen unveränderlichen Versandumschlag; Settlement ist lokal atomar.

## Verifikation

Echte IDB-Transaktionen, Neustart, Speicherfehler und Snapshot-/ACK-Rennen prüfen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 7 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
