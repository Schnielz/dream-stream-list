# ADR-25 – Kurze Links und Webseitenvorschau

**Status:** Accepted (Nils, 11.11.2026); Teil 1 ausgeliefert (PR #163), Teil 2 ausgeliefert (PR #165 Code, PR #166 Container; Containerfreigabe Nils 11.11.2026)  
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

### Teil 2 – Vorschau (Entscheidung Nils, 11.11.2026)

Nils' Vorgaben: Der Pi ruft die verlinkte Seite auf. Die Vorschau erscheint sofort; beim Tippen (nicht beim Einfügen) erst nach 2 s Pause. Bilder nicht weglassen, sondern ein möglichst sinnvolles Vorschaubild zeigen.

1. **Eigener Vorschau-Container** (`preview`, gleiches API-Image, Befehl `node apps/api/dist/preview-server.js`). Nur er bekommt ausgehenden Internetzugang; er hat keine Datenbank, keine Secrets, keine Kontodaten. Die API (weiter nur im internen Netz) fragt ihn über `DREAM_STREAM_LINK_PREVIEW_ORIGIN` (z. B. `http://preview:3001`). Ohne diese Variable antwortet die API 503 und die App zeigt nur den Link-Chip.
2. **Nur die URL** geht an den Pi (`POST /v1/link-preview`, Sitzung + CSRF, 120 Abrufe/Minute je Konto), nie der Eintragstext.
3. **SSRF-Schutz** (`address-policy.ts`, `safe-fetch.ts`): nur `http/https`, Ports 80/443, keine Zugangsdaten; jede aufgelöste Adresse muss öffentlich sein (privat, Loopback, Link-Local, CGNAT/Tailscale `100.64/10`, Docker `172.16/12`, Multicast, IPv6 außer globalem Unicast werden abgelehnt), der Socket verbindet genau mit der geprüften Adresse (kein DNS-Rebinding), kein Keep-Alive-Pool; höchstens 3 Redirects, jeder neu geprüft; 6 s Gesamtzeit; HTML höchstens 2 MB (YouTube-Köpfe sind ~800 KB), Bilder höchstens 3 MB.
4. **Nur Metadaten als Text:** `og:`/`twitter:`-Titel, Beschreibung, Seitenname, sonst `<title>`/`description`; Entities dekodiert, Markup, Steuer- und Bidi-Zeichen entfernt, Länge begrenzt. Zeichensatz aus Header oder `<meta charset>`.
5. **Vorschaubild:** Kandidaten in dieser Reihenfolge: `og:image(:secure_url)`, `twitter:image`, `image`/`thumbnailUrl`, `link rel=image_src`; das erste echte Rasterbild (Format an den Bytes erkannt: PNG, JPEG, GIF, WebP, AVIF, ICO; nie SVG) mit mindestens 120 px kurzer Seite und Seitenverhältnis zwischen 1:4 und 4:1 gewinnt. Sonst das größte `apple-touch-icon`/`icon` bzw. `/favicon.ico` (≥ 32 px) als kleines Symbol. Ein direkter Bildlink zeigt sich selbst.
6. **Bilder kommen nur über den Pi** (`GET /v1/link-preview/images/:id`, Sitzung nötig, nur vorher ausgelieferte IDs), mit `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox` und privatem Browsercache. Das Telefon kontaktiert die fremde Seite also nie.
7. **Cache** im Vorschau-Container im Speicher: 500 Vorschauen 7 Tage (Fehlschläge 1 Tag), Bilder insgesamt höchstens 32 MB. Neustart leert ihn. Keine Schemaänderung.
8. **Anzeige:** In der Liste ersetzt eine Karte (Bild, Titel, Beschreibung, Seite ↗) den Chip des ersten Links eines Eintrags; weitere Links bleiben Chips; Überschriften zeigen nur Chips. Im Composer erscheint die Karte zum ersten Link sofort nach Einfügen oder nach 2 s Tipppause. Ohne bestätigte Verbindung wird nichts abgefragt (nur Chips). Vorschauen liegen im Browser nur im Speicher und werden beim Abmelden verworfen.

## Alternativen

- **Abruf im Browser:** scheitert an CORS und würde jede Zielseite vom Telefon aus kontaktieren (IP/Tracking). Abgelehnt.
- **Externer Vorschaudienst (z. B. Microlink, iframely):** gibt URLs an Dritte weiter, widerspricht LATER-10. Abgelehnt.
- **Vorschau nur auf Antippen:** datensparsamer, aber umständlich; als Option für Nils offen.

## Konsequenzen

- Teil 1: reine Darstellung, rückgängig durch Revert, keine Daten- oder Vertragsänderung.
- Teil 2: Zielseiten sehen die Heim-IP des Pi und die abgerufene URL (von Nils akzeptiert). Neuer API-Vertrag `links.preview`, neue Bildroute, kein Schemawechsel.
- **Betrieb:** Die API hängt bewusst nur am internen Netz `application` (kein Internet). Die Vorschau braucht deshalb einen zusätzlichen Compose-Dienst `preview` mit einem eigenen ausgehenden Netz. Das ändert `ops/compose.production.yaml`; der Releaseworkflow verweigert bisher jede Vorlagenänderung gegenüber dem ausgerollten Manifest („manual review required“). Nils hat diese Netz-/Release-Änderung am 11.11.2026 freigegeben. Übergang: `deploy` wurde vor dem Merge von #166 einmal manuell auf die neue Vorlage mit unveränderten Digests gebracht (Commit „Deploy template: preview service“), danach hat der Publish-Job wie gewohnt nur die Digests aktualisiert.

## Nachtrag 20.11.2026 (#262, ADR-33)

Mit dem Ausrollen von ADR-33 ist `preview` nicht mehr der einzige Dienst mit Internet-Egress: Der Versanddienst `push-relay` ([ADR-33](ADR-33-entry-reminders-web-push.md) §6, §9) hat ein eigenes Egress-Netz `push-egress` und ist nur über das interne Netz `push` von `api` erreichbar. `preview` und `egress` bleiben unverändert; die beiden Egress-Dienste teilen kein Netz. Die Adressprüfung liegt jetzt gemeinsam in `apps/api/src/net/address-policy.ts`.

## Nachtrag 31.12.2026 (#435)

**Entscheidung:** Links auf eigene, nur im Heimnetz oder VPN erreichbare Dienste bekommen dieselbe Vorschau. Die optionale Variable `DREAM_STREAM_PREVIEW_INTERNAL_HOSTS` (nur Prozess `preview`) enthält kommagetrennte, exakte Hostnamen, z. B. `share.example.com`. Ohne Variable oder mit leerem Wert gilt §3 unverändert.

**Grenzen:**

- Nur für einen eingetragenen Host und nur über `https` auf Port 443 darf die Auflösung zusätzlich `10/8`, `172.16/12`, `192.168/16` oder `100.64/10` ergeben. Loopback, Link-Local, `0.0.0.0`, jede nicht öffentliche IPv6-Adresse (auch IPv4-gemappt und ULA) und alle anderen Sonderbereiche bleiben gesperrt. Schon eine gesperrte Adresse unter mehreren lehnt den Abruf ab; ein Host mit zusätzlichem ULA-`AAAA`-Eintrag (manche VPNs) bekommt deshalb keine Vorschau.
- Der Name wird exakt verglichen: keine Subdomains, keine ähnlich endenden Namen, kein abschließender Punkt. IDN-Namen werden in Punycode eingetragen.
- Entschieden wird je Hop: Eine Weiterleitung erbt die Erlaubnis nicht. Bild und Symbol werden nach derselben Regel geladen.
- Die Zertifikatsprüfung bleibt an, der Socket verbindet weiter genau mit der geprüften Adresse.
- IP-Adressen, Platzhalter, Ports, Schemata, Pfade, Namen ohne Punkt und abschließende Punkte verhindern den Start des Vorschauprozesses.
- `push-relay`, API-Verträge, Web, MCP und Datenbank ändern sich nicht.

**Warum exakte Hosts und `https`:** Welche internen Dienste erreichbar sind, legt allein der Betrieb fest. Das Zertifikat muss zum eingetragenen Namen passen, sodass ein umgebogener DNS-Eintrag nicht zu einem beliebigen anderen Gerät im Netz führt, dessen Antwort gelesen würde.

**Verworfene Alternative:** Private Bereiche für alle Hosts öffnen. Jede Person mit Konto und jede fremde Seite (per Weiterleitung oder `og:image`) könnte damit Router und interne Dienste ansprechen.

**Konsequenz:** Jede angemeldete Person kann Titel, Beschreibung und Bild jeder Seite auf einem eingetragenen Host abrufen, deren URL sie kennt, unabhängig von ihrer Netzzugehörigkeit. Auch eine fremde Seite kann per Weiterleitung oder `og:image` einen GET auf einen eingetragenen Host auslösen. Deshalb nur Hosts eintragen, für die das vertretbar ist.

## Verifikation

- Nachtrag #435, ausgeführt: `apps/api/test/link-preview-internal.test.ts` (Adresstabelle, Parser, Auswahl je Hop mit injiziertem DNS und ersetztem Socket, Weiterleitungen, Vorschau mit Bild). Die Prüfung mit einem echten internen Link auf Staging steht aus.
- Teil 1, ausgeführt: Unit `links.spec.ts` (Erkennung, Satzzeichen, Klammern, Schemata, Kurzform, mehrere Links, Text bleibt erhalten); Playwright `e2e/compact-links.spec.ts` bei 390/1200 px (Kurzform, `href`/`target`/`rel`, Editor zeigt Originaltext, Chip öffnet Tab statt Editor, Suche zeigt volle URL, kein Abruf der Zielseite).
- Teil 2, ausgeführt: API-Tests `apps/api/test/link-preview.test.ts` (Adressregeln inkl. Tailscale/Docker/IPv6-gemappt, Zielprüfung, kein Verbindungsaufbau zu privat auflösenden Namen, Metadaten/Entities/Markup, Bilderkennung ohne SVG, Bildauswahl inkl. Pixel-/Banner-Ausschluss und Icon-Fallback, Cache, Zeichensatz, Routen mit Sitzung/CSRF/422/503 und Bild-Headern); Live-Probe aus der Entwicklungsumgebung gegen Wikipedia, Chefkoch, YouTube, Amazon, Spiegel, GitHub, IKEA (alle mit Titel und Bild) und eine private Adresse (abgelehnt); Playwright `e2e/link-preview.spec.ts` (Karte in der Liste bei 390/1200 px, nur erster Link, Composer sofort bei Einfügen und erst nach 2 s beim Tippen, offline nur Chips).
- Teil 2, Gerätetest: von Nils am 11.11.2026 auf dem Telefon bestanden.
