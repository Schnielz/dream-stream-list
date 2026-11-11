# ADR-25 – Kurze Links und Webseitenvorschau

**Status:** Proposed (Teil 1 umgesetzt, Teil 2 wartet auf Nils' Entscheidung)  
**Datum:** 2026-11-11  
**Entscheidungsgrundlage:** Nils' Freigabe vom 11.11.2026 („Nächstes Feature: Links mit Vorschau“), [#126](https://github.com/Schnielz/dream-stream-list/issues/126), `docs/POST-MVP-FEATURES.md` LATER-10  
**Supersedes / Superseded by:** –

## Kontext

LATER-10 verlangt kurze, lesbare URLs im Eintragstext und eine Vorschau ähnlich einer Messenger-Linkvorschau. Vor der Vorschau sind die Sicherheitsgrenze (SSRF, Redirects, fremdes HTML, Tracking durch Remote-Bilder, keine Weitergabe des Eintragstextes) und das Verhalten bei mehreren Links festzulegen. Die App läuft privat auf dem Pi hinter Tailscale (ADR-23); der Browser hat offline nur den Lesecache (ADR-24).

## Entscheidung

### Teil 1 – Kurze Links (umgesetzt, nur Anzeige)

- Erkannt werden `http://`, `https://` und `www.` (wird zu `https://`); andere Schemata (`javascript:`, `mailto:`, `ftp:` …) und URLs mit Zugangsdaten nie.
- Satzzeichen am Ende gehören nicht zur URL; schließende Klammern nur, wenn sie in der URL geöffnet wurden (`…/Alien_(Film)`).
- Im Text steht eine Kurzform (Host ohne `www.` + Pfad, höchstens 32 Zeichen, sonst `host/…/letzter-Teil`; Query/Fragment als `…`). Der gespeicherte Text bleibt unverändert, Bearbeiten zeigt die volle URL, eine Suche zeigt den vollen Text (alle Treffer sichtbar).
- Jeder Link einmal als Chip `host ↗` unter dem Text: echtes `<a>` mit `target="_blank"`, `rel="noopener noreferrer"`, `referrerpolicy="no-referrer"`, Accessible Name „Link öffnen: <volle URL>“. Der Chip öffnet nie den Editor.
- Kein Netzabruf, keine Schemaänderung, offline unverändert nutzbar.

### Teil 2 – Vorschau (Vorschlag, nicht umgesetzt)

Empfehlung:

1. **Abruf nur durch die eigene API auf dem Pi**, nie durch einen externen Dienst. Der Browser schickt nur die URL (nicht den Eintragstext) an `POST /v1/link-preview`.
2. **SSRF-Schutz:** nur `http/https`, Ports 80/443; DNS auflösen und private, Loopback-, Link-Local-, CGNAT-/Tailscale- (`100.64.0.0/10`), Multicast- und IPv6-ULA-Ziele ablehnen; Verbindung an die geprüfte IP binden; höchstens 3 Redirects, jeder neu geprüft; 5 s Timeout; höchstens 512 KB gelesen; nur `text/html`.
3. **Nur Metadaten**, kein HTML ausgeführt oder gerendert: `og:title`/`<title>`, `og:description`, `og:site_name`; Text gekürzt und als Text angezeigt.
4. **Bilder zuerst nicht.** Später optional über die API geladen, größenbegrenzt, als eigenes Bild ausgeliefert (kein Hotlink, also kein Tracking des Telefons).
5. **Cache** in SQLite je URL für 7 Tage, auch Fehlschläge (1 Tag); mehrere Konten teilen ihn (enthält nur öffentliche Metadaten).
6. **Anzeige:** Vorschaukarte nur für den ersten Link eines Eintrags, automatisch beim Anzeigen; ohne Netz oder bei Fehler bleibt der Chip aus Teil 1.

## Alternativen

- **Abruf im Browser:** scheitert an CORS und würde jede Zielseite vom Telefon aus kontaktieren (IP/Tracking). Abgelehnt.
- **Externer Vorschaudienst (z. B. Microlink, iframely):** gibt URLs an Dritte weiter, widerspricht LATER-10. Abgelehnt.
- **Vorschau nur auf Antippen:** datensparsamer, aber umständlich; als Option für Nils offen.

## Konsequenzen

- Teil 1: reine Darstellung, rückgängig durch Revert, keine Daten- oder Vertragsänderung.
- Teil 2: Der Pi ruft fremde Webseiten von Nils' Heimanschluss ab (Zielseiten sehen die Heim-IP und die URL). Neuer API-Endpunkt mit Rate-Limit, neue Tabelle (Schema 4). Der Container braucht ausgehenden Internetzugang (heute vorhanden).

## Verifikation

- Teil 1, ausgeführt: Unit `links.spec.ts` (Erkennung, Satzzeichen, Klammern, Schemata, Kurzform, mehrere Links, Text bleibt erhalten); Playwright `e2e/compact-links.spec.ts` bei 390/1200 px (Kurzform, `href`/`target`/`rel`, Editor zeigt Originaltext, Chip öffnet Tab statt Editor, Suche zeigt volle URL, kein Abruf der Zielseite).
- Teil 2, offen: SSRF-Tests gegen private Ziele, Redirect auf private IP, DNS-Rebinding, Größen-/Zeitlimits, HTML-Injection in Titel; Gerätetest durch Nils.

## Referenzen

[#126](https://github.com/Schnielz/dream-stream-list/issues/126), `docs/POST-MVP-FEATURES.md` LATER-10, ADR-23 (Tailscale, kein öffentlicher Zugang), ADR-24 (Offline-Lesecache), `apps/web/src/app/links.ts`.
