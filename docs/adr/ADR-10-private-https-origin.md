# ADR-10 – Eine stabile private HTTPS-Origin für PWA und API

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

PWA/Session/API brauchen eine stabile vertrauenswürdige Origin bei privater Heimnetznutzung.

## Entscheidung

Eine stabile private HTTPS-Origin für PWA und API. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Zugangspolitik entschieden: privat im Heimnetz, VPN später erlaubt. Lokales TLS mit DNS-01 geplant; konkreter Bootstrap und nötige DNS-Freigabe vor Einrichtung offen.

## Alternativen

Öffentliche Cloudflare-Tunnelveröffentlichung und Browser-SSID-Prüfung erfüllen die gewählte Netzgrenze nicht.

## Konsequenzen

Geeigneten bestehenden TLS-Proxy bevorzugen, sonst Caddy/DNS-01; privates DNS/Routing, minimale Rechte und keine öffentliche App-Route. VPN bleibt erlaubt, aber Einrichtung/Abnahme außerhalb MVP.

## Verifikation

Konkrete Origin, DNS-/Zertifikatsweg und Freigaben vor Einrichtung prüfen; Gerätevertrauen und private Erreichbarkeit real testen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 2, 10 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
