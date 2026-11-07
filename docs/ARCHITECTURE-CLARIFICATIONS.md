# Architekturklärungen – konsolidierter Entscheidungsstand

Quelle: Nils' direkte Antworten nach Architekturentwurf 0.1; eingearbeitet in Spezifikation 1.3 und Architektur-/Protokollentwurf 0.2. Stand: 23. Oktober 2026 (UTC).

## C1 – Hintergrundbetrieb

**Fachlich geklärt:** Hintergrundbetrieb ist vorerst nicht nötig. Die Fünf-Sekunden-Grenze gilt für sichtbare, aktive Ansichten im erreichbaren Heimnetz. Bei angehaltener oder geschlossener Anwendung wird keine Hintergrundaktualisierung zugesagt. Das bereits vereinbarte Beenden eines Undo-Fensters und der bestmögliche Übertragungsversuch beim Hintergrundwechsel bleiben erhalten. Beim erneuten Öffnen bzw. Wiederaktivieren erfolgt Abgleich, sofern der private Server erreichbar ist.

## C2 – Heimnetz, öffentlicher Tunnel und VPN

> **Überholt für VPN (7. November 2026):** VPN-Zugang ist vorgezogen, siehe [ADR-23](adr/ADR-23-vpn-first-minimal-offline.md). Der Ausschluss des öffentlichen Tunnels gilt weiter.

**Vom Nutzer bestätigt:** Es gibt einen Cloudflare-Tunnel und Zugriff über eine öffentliche Domain. Dream Stream soll im MVP nur im eigenen Heimnetz/WLAN synchronisieren. **VPN ist erlaubt, wird aber nicht im MVP umgesetzt.** Das heißt: keine Einrichtung, Anpassung oder verpflichtende Abnahme eines VPN-Wegs. Eine zusätzliche gezielte VPN-Sperre ist nicht verlangt.

Die Dream-Stream-API wird nicht über den öffentlichen Tunnel veröffentlicht. Außerhalb des erreichbaren privaten Netzes bleiben App und noch nicht synchronisierte Änderungen lokal/offline nutzbar. „WLAN“ bezeichnet die private Heimnetzgrenze, nicht eine Prüfung einer bestimmten SSID oder den Ausschluss kabelgebundener Desktopclients.

Damit sind die fachlichen Rückfragen beantwortet. Der vorhandene Tunnel und bestehende DNS-/VPN-Konfigurationen werden nicht verändert.

## Technische Vorbereitung vor Deployment

Für die installierbare PWA bleibt ein vertrauenswürdiger lokaler HTTPS-Endpunkt nötig. Der Entwurf sieht einen lokalen TLS-Proxy vor, standardmäßig Caddy mit einem öffentlich vertrauenswürdigen Zertifikat per ACME-DNS-01 und privater DNS-Auflösung. Ein bereits geeigneter verwalteter lokaler Proxy kann dieselbe Rolle übernehmen. DNS-01 veröffentlicht nicht die App.

Noch zu bestätigen sind konkrete Domain/Subdomain, autoritativer DNS-Anbieter, lokaler DNS-Weg, Listener/Netz und Zertifikatsautomatisierung. Keine daraus benötigte Berechtigung wird als bereits vorhanden oder genehmigt dargestellt. Vor tatsächlicher Einrichtung ist Nils bei nötiger DNS-/Infrastrukturfreigabe einzubeziehen; keine Zugangsdaten im Chat und kein globaler API-Schlüssel als Standard.

Diese technischen Bootstrap- und Geräteprüfungen sind keine erneut offenen fachlichen C1/C2-Fragen. Es wurde keine Infrastrukturänderung, Rechteerweiterung, Anwendungsimplementierung oder Deployment-Aktion ausgeführt.
