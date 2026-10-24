# ADR-03 – Stream und Mitgliedschaft als eigene Entitäten

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Spätere mehrere/geteilte Streams und erweiterbare Eintragstypen sollen keine Identitäts-/Autorisierungssackgasse erzeugen.

## Entscheidung

Stream und Mitgliedschaft als eigene Entitäten. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; spätere Mehrfach-/Sharing-Funktionen ohne 1:1-Sackgasse, keine vorgezogene Sharing-API.

## Alternativen

Keine dauerhafte 1:1-Kopplung Benutzer=Stream; keine vorgezogene Sharing- oder Bilderfunktion.

## Konsequenzen

Eigenständige Stream-IDs und Mitgliedschaften; MVP nur Eigentümer und Standardstream, spätere Eintragstypen erweiterbar.

## Verifikation

Schema-/Autorisierungsgrenzen und Kontentrennung prüfen; keine Mehrstream-Produktabnahme behaupten. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 5 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
