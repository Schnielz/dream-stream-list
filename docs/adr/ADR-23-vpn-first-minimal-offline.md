# ADR-23 – Unterwegs per VPN, danach minimales Offline

**Status:** Accepted – Entscheidung Nils, 7. November 2026, nach Architektur-Review  
**Datum:** 2026-11-07  
**Entscheidungsgrundlage:** Projekt-Review vom 7. November 2026, Issues [#136](https://github.com/Schnielz/dream-stream-list/issues/136) und [#137](https://github.com/Schnielz/dream-stream-list/issues/137)  
**Supersedes / Superseded by:** Überlagert jede Aussage „VPN nicht im MVP / Einrichtung später“: Architekturklärung C2 und Sicherheitsabschnitt (`docs/ARCHITECTURE.md`, Abschnitt C2 und Netzgrenze), [ADR-10](ADR-10-private-https-origin.md) (Konsequenzen), Spezifikation 1.3 (Q9, SYNC-01, OPS-01, Netzannahmen, Abnahmezeilen, LATER-08, OPEN-03, OPEN-09), Synchronisierungsprotokoll 0.2 (Geltungsbereich) und AGENT-WORKFLOW 1.0 §3 Punkt 9. Die hashgeprüften Baselines bleiben bytegleich; diese ADR geht ihnen vor. Ändert außerdem die Reihenfolge der Offline-Vollversion aus ADR-04 bis ADR-09; diese bleiben als Entwurf für einen späteren vollen Offlineausbau erhalten.

## Kontext

Die Online-V1 synchronisiert nur im Heimnetz. Eine Einkaufs- und Aufgabenliste wird aber vor allem unterwegs gebraucht. Bisher sollte die vollständige Offline-Sync-Engine diese Lücke schließen: dauerhafte Outbox, Serverbefehle/Deltas, Mehrtab- und Konto-Fences, Epoch-Recovery (Epic 04, etwa 15 historische Issues). Das ist der teuerste und riskanteste Teil des Projekts. Der Anschluss läuft über DS-Lite (keine eigene öffentliche IPv4); ein eingehendes Fritzbox-VPN ist deshalb nicht zuverlässig erreichbar.

## Entscheidung

1. **VPN zuerst ([#136](https://github.com/Schnielz/dream-stream-list/issues/136)):** Unterwegs wird die unveränderte Online-App über Tailscale (WireGuard-basiert, ausgehender Verbindungsaufbau, funktioniert hinter DS-Lite) genutzt. Ein Tailscale-Container auf dem Pi tritt dem privaten Tailnet bei. Der Hostname erhält einen öffentlichen „DNS only“-Eintrag auf die Tailscale-Adresse des Pi (`100.x`), weil Pi-hole (macvlan) vom Pi-Host nicht erreichbar ist. Zu Hause löst Pi-hole weiter lokal auf. Gleiche HTTPS-Origin und Cookies; kein öffentlicher Port, keine Tunnel-Route. Die Einrichtung am Pi, in Tailscale, bei Cloudflare-DNS und am Telefon erfolgt durch Nils ([Anleitung](../operations/VPN.md)); der Agent erhält dadurch keine Host- oder Routerrechte.
2. **Danach minimales Offline ([#137](https://github.com/Schnielz/dream-stream-list/issues/137)):** installierbare PWA, sichtbar veralteter Lesecache und eine einfache dauerhafte Warteschlange nur für Neuanlage und Abhaken. Bei Konflikt gewinnt sichtbar der Serverstand, die betroffene Änderung bleibt als Hinweis erhalten. Kein Offline-Bearbeiten, -Löschen oder -Sortieren, kein Mehrgeräte-Merge.
3. **Volle Offline-Sync-Engine nur bei nachgewiesenem Bedarf:** Die DSL-Pakete bleiben unverändert im Meilenstein „Vollversion – Backlog“ und werden nicht ohne neue Entscheidung gestartet.

## Alternativen

- **Volle Offline-Engine zuerst:** löst auch Funklöcher, kostet aber Wochen und verschiebt die mobile Nutzung. Zurückgestellt.
- **Öffentlicher Zugang per Cloudflare-Tunnel:** keine App auf dem Telefon nötig, vergrößert aber die Angriffsfläche eines privaten Dienstes erheblich. Verworfen.
- **Fritzbox-WireGuard:** keine Zusatzsoftware, aber hinter DS-Lite ohne öffentliche IPv4 nicht zuverlässig erreichbar. Verworfen.
- **Cloudflare-Tunnel mit Cloudflare Access:** keine App am Telefon, aber öffentlich erreichbar, TLS bei Cloudflare und Access-Redirects brechen API-Requests. Verworfen.

## Konsequenzen

- Auf dem Pi läuft ein zusätzlicher privilegierter Dienst (Host-Netz, `NET_ADMIN`, `/dev/net/tun`). Der Zugang hängt am Tailscale-Konto von Nils; der Node-Key-Ablauf wird für den Pi deaktiviert.
- Ohne Netz (Funkloch, Keller) bleibt die App bis #137 nur lesend mit geladenen Daten nutzbar. Das ist bewusst akzeptiert.
- Kein App-Code für #136. Secure-Cookies, Origin- und CSRF-Prüfung bleiben unverändert, weil die Origin gleich bleibt.
- Die VPN-Nutzung ist ab jetzt ein unterstützter Zugangsweg. Echte Geräteprüfungen (V1-AC-09) dürfen über VPN laufen.

## Verifikation

Abnahme laut #136 am echten Telefon im Mobilfunknetz: DNS-Auflösung, gültiges Zertifikat, Login, Eintrag anlegen und abhaken, Reload. Bei ausgeschaltetem VPN ist die App nicht erreichbar. Für #137 gelten die dort genannten Kriterien. Diese ADR behauptet keine ausgeführte Einrichtung.

## Referenzen

- [ADR-10](ADR-10-private-https-origin.md), [ADR-17](ADR-17-online-first-v1.md), [Architekturentwurf C2](../ARCHITECTURE.md)
- **Teilweise abgelöst (Produktübersicht, 15. November 2026):** Die frühere Roadmap-Referenz ist durch [Featurelistenpflege](../FEATURE-LIST.md) gemäß [#219](https://github.com/Schnielz/dream-stream-list/issues/219) ersetzt. VPN-/Offline-Entscheidungen bleiben bestehen. [Plan](../IMPLEMENTATION-PLAN.md).
