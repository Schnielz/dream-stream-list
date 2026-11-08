# VPN-Zugang für unterwegs (Tailscale auf dem Pi)

Umsetzung von [ADR-23](../adr/ADR-23-vpn-first-minimal-offline.md) und Issue [#136](https://github.com/Schnielz/dream-stream-list/issues/136). Wird von Nils am Pi, in der Tailscale-Verwaltung, bei Cloudflare-DNS und am Telefon ausgeführt. An der App ändert sich nichts.

**Warum Tailscale statt Fritzbox-WireGuard:** Der Anschluss läuft über DS-Lite. Ohne eigene öffentliche IPv4 ist die Fritzbox von außen nicht zuverlässig erreichbar. Tailscale baut die Verbindung von innen nach außen auf und funktioniert deshalb hinter DS-Lite. Für Dream Stream entsteht kein öffentlicher Port und keine Tunnel-Route.

## Ausgangslage (7. November 2026 geprüft)

- `dream-stream.example.com` hat **keinen** öffentlichen DNS-Eintrag und ist nicht über den Cloudflare-Tunnel veröffentlicht. Zu Hause löst Pi-hole den Namen lokal auf die LAN-Adresse des Pi auf. Das bleibt so.
- Pi-hole läuft als macvlan-Container. Der Pi-Host erreicht es nicht, deshalb kann Tailscale es nicht als DNS nutzen. Unterwegs wird der Name stattdessen öffentlich auf die **Tailscale-Adresse** des Pi (`100.x.y.z`) gesetzt. Diese Adresse ist nur innerhalb des eigenen Tailscale-Netzes erreichbar. Eine Subnet-Route oder IP-Forwarding ist dafür nicht nötig.

## Einrichtung

1. **Tailscale-Konto** anlegen (kostenloser Plan genügt). Unter _Settings → Keys_ einen Auth-Key erzeugen.
2. **Container auf dem Pi** als eigener Portainer-Stack anlegen. Den Auth-Key als Stack-Umgebungsvariable `TS_AUTHKEY` setzen, nie ins Repository oder in Issues schreiben:

   ```yaml
   services:
     tailscale:
       image: tailscale/tailscale:stable
       container_name: tailscale
       network_mode: host
       cap_add: [NET_ADMIN, NET_RAW]
       devices: ['/dev/net/tun:/dev/net/tun']
       environment:
         TS_AUTHKEY: ${TS_AUTHKEY}
         TS_AUTH_ONCE: 'true' # nach Neustart nicht erneut mit dem Key anmelden
         TS_HOSTNAME: raspi-heimnetz
         TS_STATE_DIR: /var/lib/tailscale
         TS_USERSPACE: 'false'
       volumes:
         - tailscale-state:/var/lib/tailscale
       restart: unless-stopped
   volumes:
     tailscale-state:
   ```

   Nach dem ersten erfolgreichen Start kann `TS_AUTHKEY` aus der Stack-Umgebung entfernt werden, der Zustand liegt im Volume.

3. **Tailscale-Verwaltung:** Unter _Machines → raspi-heimnetz_ die Adresse `100.x.y.z` notieren und **„Disable key expiry“** setzen. Sonst endet der Zugang nach etwa 180 Tagen ohne Vorwarnung.
4. **DNS:** Bei Cloudflare für `dream-stream.example.com` einen A-Record auf diese `100.x.y.z`-Adresse anlegen, **„DNS only“** (graue Wolke, kein Proxy).
5. **Firewall prüfen:** Unterwegs kommen Anfragen an Port 8443 über `tailscale0` mit einer `100.x`-Absenderadresse an. Wenn Host-Firewall oder Proxy nur das LAN zulassen, muss zusätzlich `100.64.0.0/10` bzw. das Interface `tailscale0` erlaubt werden. Ohne solche Beschränkung ist nichts zu tun.
6. **Telefon:** Tailscale-App installieren und mit demselben Konto anmelden. Optional in den Android-Einstellungen „Durchgehend aktives VPN“ für Tailscale aktivieren.
7. **Nicht ändern:** keine Public-Hostname-Route im Cloudflare-Tunnel für Dream Stream und keine Portfreigabe an der Fritzbox.

Zu Hause ändert sich nichts: Pi-hole liefert weiter die LAN-Adresse.

## Prüfung (Abnahme #136)

Im Mobilfunknetz, WLAN aus:

- [ ] Tailscale an: Die gewohnte Dream-Stream-Adresse öffnet sich in Vivaldi ohne Zertifikatswarnung.
- [ ] Login, Eintrag anlegen, abhaken und Reload funktionieren.
- [ ] Tailscale aus: Die Adresse ist nicht erreichbar.

Das Ergebnis im Issue festhalten, ohne IP-Adressen, Schlüssel oder Auth-Keys.

## Fehlerbilder

- **Name löst nicht auf:** DNS-Record prüfen (graue Wolke) und kurz auf die Verbreitung warten. Wenn Android „Privates DNS“ einen Filteranbieter mit Rebind-Schutz nutzt (z. B. NextDNS), verwirft dieser Antworten mit privaten oder `100.x`-Adressen. Dann „Privates DNS“ auf „Automatisch“ stellen oder beim Anbieter eine Ausnahme setzen.
- **Name löst auf, Seite lädt nicht:** Ist Tailscale am Telefon verbunden und läuft der Container? Siehe auch Schritt 5 (Firewall).
- **Zertifikatswarnung:** falscher Name oder abgelaufenes Zertifikat; nicht wegklicken.
- **Nach Neustart des Pi nicht erreichbar:** Prüfen, ob der Container läuft und ob `TS_AUTH_ONCE` gesetzt ist; das State-Volume darf nicht gelöscht werden.

## Verworfene Alternativen

- **Subnet-Route auf die LAN-Adresse des Pi:** funktioniert ebenfalls, braucht aber Routenfreigabe und IP-Forwarding. Außerdem kann sie mit fremden WLANs kollidieren, die zufällig dasselbe Fritzbox-Netz `192.168.1.0/24` verwenden.
- **Cloudflare-Tunnel mit Cloudflare Access:** Damit wäre keine App am Telefon nötig. Dream Stream wäre aber öffentlich erreichbar, Cloudflare würde TLS terminieren, und abgelaufene Access-Sitzungen brechen API-Requests der App mit Redirects ab. Das widerspricht ADR-10 und ADR-23.
