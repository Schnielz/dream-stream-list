# VPN-Zugang für unterwegs (Fritzbox-WireGuard)

Umsetzung von [ADR-23](../adr/ADR-23-vpn-first-minimal-offline.md) und Issue [#136](https://github.com/Schnielz/dream-stream-list/issues/136). Wird von Nils am Router und Telefon ausgeführt. Am Pi und an der App ändert sich nichts.

## Einrichtung

1. **Fritzbox:** _Internet → Freigaben → VPN (WireGuard)_ → „VPN-Verbindung hinzufügen“ → „Einzelnes Gerät verbinden“ (z. B. „Galaxy S25“). Voraussetzung ist FRITZ!OS ab 7.50 und eine aus dem Internet erreichbare Fritzbox (öffentliche IPv4 oder MyFRITZ!/DynDNS). Bei DS-Lite ohne eigene IPv4 klappt WireGuard nur über IPv6 oder gar nicht; dann Tailscale auf dem Pi als Ausweichweg mit Nils klären.
2. **DNS:** Der Dream-Stream-Hostname muss im VPN auf die private Adresse auflösen. Der Fritzbox-Export trägt die Fritzbox als DNS ein; das genügt nur, wenn deren Upstream-DNS Pi-hole ist. Einfacher: im WireGuard-Profil des Telefons unter `DNS` die Pi-hole-Adresse eintragen. Löst ein öffentlicher Name auf eine private Adresse auf, braucht der DNS-Rebind-Schutz der Fritzbox eine Ausnahme für diesen Namen. Android „Privates DNS“ (DoT) kann den VPN-DNS umgehen; dann auf „Automatisch“ oder „Aus“ stellen.
3. **Telefon:** WireGuard-App installieren und den QR-Code aus der Fritzbox importieren. Optional in den Android-Einstellungen „Durchgehend aktives VPN“ für die WireGuard-App aktivieren.
4. **Kein Portfreigabe- oder Tunnelumbau** für Dream Stream: Erreichbar bleibt die App nur über das private Netz.

## Prüfung (Abnahme #136)

Im Mobilfunknetz, WLAN aus:

- [ ] VPN an: die Dream-Stream-Adresse öffnet sich in Vivaldi ohne Zertifikatswarnung.
- [ ] Login, Eintrag anlegen, abhaken, Reload funktionieren.
- [ ] VPN aus: die Adresse ist nicht erreichbar.

Das Ergebnis im Issue festhalten, ohne IP-Adressen, Schlüssel oder QR-Codes.

## Fehlerbilder

- **Seite lädt nicht, VPN verbunden:** DNS prüfen (Schritt 2). Im Browser die private Adresse direkt testen, nur zur Diagnose.
- **Zertifikatswarnung:** falscher Hostname aufgelöst oder Zertifikat abgelaufen; nicht wegklicken.
- **Login klappt, Speichern nicht:** Seite neu laden. Die App zeigt unklare Speichervorgänge sichtbar an und wiederholt sie nicht blind.
