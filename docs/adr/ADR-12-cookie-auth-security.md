# ADR-12 – Cookie-Sessions, Argon2id, CSRF-/Origin-Schutz und serverseitige Autorisierung

**Status:** Entschieden im Architekturentwurf (Baseline 0.2; keine Implementierungs-/Betriebsabnahme).  
**Ursprung:** Architekturentwurf vom 23. Oktober 2026; Übernahme als eigenständige ADR am 24. Oktober 2026.

## Kontext

Kontentrennung und robuste Anmeldung müssen mit einfacher Benutzername-/Passwortanmeldung und Offlinearbeit vereinbar sein.

## Entscheidung

Cookie-Sessions, Argon2id, CSRF-/Origin-Schutz und serverseitige Autorisierung. Die Detailregeln der referenzierten Baseline gelten unverändert.

**Ursprüngliche Einordnung:** Entschieden; konkrete Parameter/ARM64-Bibliothek bei Umsetzung validieren.

## Alternativen

Keine Sessiontokens im Browser-Webstorage, kein Klartextpasswort und keine alleinige SameSite- oder Frontendautorisierung.

## Konsequenzen

Opaque Secure/HttpOnly/SameSite-Cookies, serverseitiger Tokenhash, Argon2id, CSRF-/Originprüfung, Rate Limits und transaktionsinterne Generation-/Berechtigungsprüfung.

## Verifikation

Echte Fremdkonto-/CSRF-/Session-/Resetrennen, Logredaktion und native Hashparameter auf Zielhardware prüfen. Diese Prüfanforderung ist keine Behauptung bereits ausgeführter Produkt-/Geräte-/Infrastrukturtests.

## Referenzen

- [Architekturentwurf 0.2](../ARCHITECTURE.md), Abschnitte 9 und Entscheidungsregister §12.
- [Spezifikation 1.3](../SPECIFICATION.md).
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md), soweit betroffen.
- [Architektur-Instructions](../instructions/architecture.md).
