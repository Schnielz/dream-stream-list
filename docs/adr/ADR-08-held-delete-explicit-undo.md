# ADR-08 – Gehaltene Löschung getrennt von versandfertiger Queue, Undo als ausdrückliches Restore

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Fünf Sekunden bündelbares Undo darf fremdes Delete ausdrücklich überstimmen und unabhängige Änderungen nicht aufhalten.

## Entscheidung

Gehaltene Löschung getrennt von versandfertiger Queue, Undo als ausdrückliches Restore. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; unabhängige Änderungen werden nicht fünf Sekunden blockiert.

## Alternativen

Delete sofort senden und nur lokal verstecken bzw. ungesendetes Delete ersatzlos entfernen verletzt die Undo-/Konfliktregeln.

## Konsequenzen

Gehaltene Löschung dauerhaft separat speichern; Timeout/Hintergrund gibt frei, Undo erzeugt Restore mit bedingter Platzierungsreferenz.

## Verifikation

Serverseitige Zurückhaltung, Multitab-Eigentümer, Hard-Kill, fremdes Delete und Restore-Nutzlast tatsächlich prüfen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 6, 7 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
