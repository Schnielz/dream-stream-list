# ADR-13 – Ein digestgepinntes ARM64-Appimage per bestehendem GitOps-Muster

> **Superseded by (Auslieferungsweg):** [ADR-35](ADR-35-homeserver-amd64-ssh-deploy.md), Accepted am 30. November 2026. Nach dem Ausfall der Pi-Datenplatte baut CI amd64-Images mit `<branch>-<sha>`-Tags und deployt per Forced-Command-SSH auf den Homeserver; ARM64, Digest-GitOps und Portainer sind stillgelegt. Diese ADR bleibt als historischer Stand erhalten.

> **Superseded by (für V1):** [ADR-17](ADR-17-online-first-v1.md), Status Accepted nach unabhängigem Review. Diese Entscheidung bleibt für die spätere Vollversion erhalten; der aktuelle [V1-Scope](../V1-SCOPE.md) verlangt keine vollständige Offline-/Replay-/Vollabnahmeimplementierung.

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Auslieferung soll am vorhandenen Docker/GitHub-Actions/Portainer-Muster anknüpfen, ohne fremdes unsicheres Syncmodell zu kopieren.

## Entscheidung

Ein digestgepinntes ARM64-Appimage per bestehendem GitOps-Muster. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; Bootstrap-/Registry-/Portainerrechte nicht vorausgesetzt.

## Alternativen

Kein beweglicher Runtime-stable-Tag, Host-Docker-Socket oder ungeprüftes automatisches Hostdeployment.

## Konsequenzen

Exakte getestete ARM64-Digests, getrennte Validierung/Publikation und konkretes deploy-Manifest; eigene Volumes, minimale Rechte und Härtung.

## Verifikation

Echtes exaktes Image gehärtet starten, native Abhängigkeiten/Persistenz/Health und vorhandene Repository-/Registry-/Hostfreigaben prüfen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 10 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
