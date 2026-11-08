# Dream Stream – Notion-Dokumentation

## Ablage

**Notion-Pfad:** Projekte → Dream Stream → Spezifikation – MVP

- Übergeordnete Projektübersicht: `f37a1dfe-d60b-4241-9bd7-80d47f847c3b`
- Eigener Projektabschnitt Dream Stream: `4027c7f1-3c37-81c3-87e2-e130be60f2a4`
- Aktuelle Spezifikation: `4027c7f1-3c37-81a5-86f7-f92cb15dc793`
- Architektur – Entwurf: `4027c7f1-3c37-81a4-94e9-d64d0863419b`
- Synchronisierungsprotokoll – Entwurf: `4027c7f1-3c37-8123-8938-cda4a82c6f72`
- Implementierungsplan und Agentenworkflow: `4027c7f1-3c37-81da-b949-f4f2badacde0`
- Projektadresse: `https://app.notion.com/p/Dream-Stream-4027c7f13c3781c387e2e130be60f2a4`
- Spezifikationsadresse: `https://app.notion.com/p/Spezifikation-MVP-4027c7f13c3781a586f7f92cb15dc793`

Der eigene Projektabschnitt enthält Projektübersicht, Spezifikation v1.3 sowie Architekturentwurf und Synchronisierungsprotokoll v0.2. C1/C2 sind fachlich beantwortet: kein Hintergrundbetrieb im MVP, Sync im Heimnetz/WLAN, VPN grundsätzlich erlaubt, aber außerhalb der MVP-Einrichtung und -Abnahme. Privater TLS-/DNS-Bootstrap und etwaige Rechtefreigaben sind noch vor Einrichtung zu prüfen. Die spätere Betriebsdokumentation, insbesondere Datenbanksicherung und Wiederherstellung, gehört ebenfalls dorthin. Eine ausgearbeitete Betriebs-/Datenbankanleitung ist noch nicht vorhanden; Architektur und Implementierung sind noch nicht freigegeben.

## Aktualisierungskonvention

- Lokale Arbeitskopie: `docs/SPECIFICATION.md`.
- Antworten und kleinere Arbeitsschritte zunächst sammeln und lokal konsolidieren.
- Notion bei signifikanten Änderungen bzw. abgeschlossenen Dokumentständen aktualisieren, nicht nach jedem einzelnen Schritt.
- Bestehende Zielseiten anhand der obenstehenden IDs aktualisieren, keine neue Spezifikationsseite je Arbeitsschritt anlegen.
- Vor Änderungen das genaue Ziel lesen; untergeordnete Seiten bei Inhaltsersetzung schützen.
- Nach jeder externen Änderung die konkrete Seite und ihre Elternzuordnung erneut lesen und den tatsächlichen Inhalt prüfen. API-Erfolg allein ist kein Veröffentlichungsnachweis.
- Repository-relative Links beim Veröffentlichen als Projektdatei-Verweise kenntlich machen; sie sind keine funktionierenden Notion-Links.
- Keine Passwörter, Tokens oder sonstige Geheimnisse in Spezifikation oder Betriebsdokumentation aufnehmen.

## Historische Erstveröffentlichung der Spezifikation

- Spezifikationsversion: **1.2**.
- Nachweiszeitpunkt: **2026-10-23T14:02:56.302731+00:00**.
- SHA-256 der veröffentlichten lokalen Arbeitskopie: `c0763effb0bc3868c5643ca80730071cfb992ae8548fd7253a3679a8b76c9dab`.
- Lokale Quelldatei: 67.362 Bytes.
- Sollprüfungen: **42 Abnahmeszenarien**; keine Behauptung bestandener Anwendungstests.
- Direkter Read-back der veröffentlichten Spezifikationsseite: vollständig, nicht abgeschnitten, keine unbekannten Blöcke.
- Der vollständige geordnete Wort-Token-Strom der Publikationsfassung stimmt nach Markdown-/HTML-Normalisierung mit dem Read-back überein: **8.309 Tokens**. Titel wird von Notion als Seitentitel statt als erste Inhaltsüberschrift geführt; lokale Mock-Verweise sind als Projektdateien dargestellt.
- Sämtliche Vorkommen der Anforderungs-, Entscheidungs- und Abnahme-IDs stimmen zwischen Publikationsfassung und Read-back überein.
- Seitentitel, Elternseite und die genau einmal vorhandene Kindseitenzuordnung wurden erneut gelesen und geprüft.

## Historische Architekturveröffentlichung 0.1

- Dokumentstand: **Architekturentwurf 0.1** und **Synchronisierungsprotokoll 0.1**, Grundlage Spezifikation 1.2.
- Nachweiszeitpunkt: **2026-10-23T16:41:45.152619+00:00**.
- Architektur-Quelldatei `docs/ARCHITECTURE.md`, SHA-256: `08776b01d5174fe53f22bfe2c4bccbba43aa3156b8525626035da06c86f23472`.
- Protokoll-Quelldatei `docs/SYNC-PROTOCOL.md`, SHA-256: `e51b8a797e0384733fecc7b28db2b8912749447da3c12e9bcd2bd59f4acb23f6`.
- Beide konkreten Zielseiten wurden nach dem Schreiben erneut gelesen: kein abgeschnittener Inhalt, keine unbekannten Blöcke, vollständiger geordneter Wort-Token-Abgleich und identische Anforderungs-ID-Vorkommen. Die Normalisierung berücksichtigt HTML-/Markdown-Formatierung und Notions Codeblock-Sprachlabel; Inhalte innerhalb der Codeblöcke bleiben im Vergleich.
- Verifizierte Wort-Token-Zahlen: Architektur **4.190**, Protokoll **2.616**.
- Elternzuordnung und genau einmal vorhandene Kindseiten wurden geprüft. Zwei geänderte Projektstatus-Absätze wurden ebenfalls gezielt zurückgelesen.
- Diagramm: `docs/architecture-overview.html`, lokale Chromium-Renderings `docs/architecture-desktop.png` und `docs/architecture-mobile.png`. Die kompakte Aufnahme wurde tatsächlich mit 500 CSS-Pixeln Viewportbreite erzeugt; sie ist kein echter Android-Test.
- Technische Recherche-/Reviewbelege: `docs/research/INFRASTRUCTURE-REVIEW.md`, `docs/research/SYNC-REVIEW.md`, `docs/research/sources-ledger.json`.

## Aktueller verifizierter konsolidierter Stand

- Spezifikation **1.3**, Architektur- und Protokollentwurf **0.2**.
- Nachweiszeitpunkt: **2026-10-23T20:46:18.555447+00:00**.
- Spezifikation: SHA-256 `2c4857105bd20e63c138d208d75d0a037586b93a3553c9d50e66a1d5f33284a5`, **8.566** geordnete Wort-Tokens abgeglichen.
- Architektur: SHA-256 `0922eb8a2fa422d054e44637c1a077a15b21684279582e53cfd3a2a5bc011668`, **4.502** geordnete Wort-Tokens abgeglichen.
- Sync-Protokoll: SHA-256 `e333d427f74e00241b5753de3d94429206d3f65382f33301a2d008d4ae5e337d`, **2.644** geordnete Wort-Tokens abgeglichen.
- Alle drei bestehenden Notion-Ziele wurden vor Änderung gelesen und nach Veröffentlichung vollständig zurückgelesen: Inhalt ohne Trunkierung/Unknown Blocks, geordneter Tokenvergleich und sämtliche Anforderungs-ID-Vorkommen stimmen. Relative Mock-Verweise sind als Projektdateien dargestellt; Markdown-/HTML- und Codeblock-Sprachformatierung wird normalisiert.
- Eltern-/Kindseitenzuordnung und zwei Projektstatusabsätze wurden geprüft. Keine neuen Dubletten angelegt.
- Lokale Prüfung: 42 fortlaufende Abnahmeszenarien, eindeutige/verfügbare IDs, 18 gültige Primärquellenzuordnungen. Das aktualisierte Diagramm wurde im Desktop-Viewport 1280 und kompakten tatsächlichen Viewport 500 ohne Beschriftungsüberläufe gerendert. Keine echte Geräte-/Anwendungsabnahme behauptet.

## Implementierungsplanung 1.0

- Eigene Notion-Seite **Implementierungsplan und Agentenworkflow** unter Dream Stream, ID `4027c7f1-3c37-81da-b949-f4f2badacde0`.
- Adresse: `https://app.notion.com/p/Implementierungsplan-und-Agentenworkflow-4027c7f13c3781dab949f4f2badacde0`.
- Lokale Fassungen: `docs/IMPLEMENTATION-PLAN.md`, `docs/AGENT-WORKFLOW.md`, `docs/planning/work-items.json`.
- **48 Arbeitspakete, fünf Meilensteine, ein GitHub-Gesamttracker**. GitHub-Tracker: `https://github.com/Schnielz/dream-stream-list/issues/1`; Aufgaben #2 bis #49 sind offen, ohne automatische Personenzuweisung.
- Jedes Paket enthält Umfang/Nicht-Ziele, Rolle, Größe, verlinkte Abhängigkeiten, Abnahme und Tests. Größen sind grobe Planung, keine Liefertermine. Der Graph ist azyklisch; alle 42 ACs sind auch außerhalb der pauschalen Schlussabnahme zugeordnet.
- Agentische Grundlagen sind Umsetzungspakete: Root-AGENTS.md (#4), sieben Projekt-Skills (#5/#6), Backend-/Frontend-/Review-Profile (#7), Asset-/Handoff-Prüfung (#8). Die Dateien und die Anwendung werden durch die Planpublikation nicht als implementiert ausgegeben.
- Unabhängiger Planreview hat zwei konkrete Lücken aufgedeckt; transaktionales serverseitiges Epochenfencing und das Gboard-Vorgängergate sind in Manifest und Issues eingearbeitet.
- GitHub-Read-back: **2026-10-23T22:50:50.382385+00:00**, alle 49 Bodies/Titel/Labels/Meilensteine/Zustände und Vorgängerreferenzen abgeglichen. Nachweis: `docs/planning/github-verification.json`.
- Notion-Read-back: **2026-10-23T22:53:44.468050+00:00**, vollständig ohne unbekannte Blöcke; **3.831** geordnete Wort-Tokens und sämtliche AC-Vorkommen sowie die 49 GitHub-Issueziele stimmen mit der Publikationsfassung überein. Notion-Seitenmentions werden nach Ziel-ID, Codeblock-Sprachlabels und Markdown-/HTML-Formatierung kontrolliert normalisiert.
- SHA-256 der Notion-Publikationsfassung: `195603742695f55a401d9c136ad46050f7b6c06afc1a3566df2ef7e93b87ce67`.
- Seitentitel, Elternseite und genau einmalige Kindseitenzuordnung wurden geprüft; Nachweis in `docs/planning/notion-publication.json`. Kein Git-Push, keine Anwendungscode- oder Infrastrukturänderung und kein Deployment.

## Verbleibend

- C1/C2: fachlich erledigt; VPN bleibt erlaubt und bewusst außerhalb des MVP. Keine zusätzliche VPN-Sperre verlangt. _Seit 7. November 2026 überholt: VPN vorgezogen ([ADR-23](adr/ADR-23-vpn-first-minimal-offline.md)). Am 8. November 2026 in Notion abgeglichen: Statusabsatz der Dream-Stream-Seite aktualisiert, Betriebsseite „Raspi 5 → Tailscale“ (`4127c7f1-3c37-81f8-b0c2-d5e338ef0615`) angelegt, beides zurückgelesen._
- Private HTTPS-Bereitstellung: konkreten Domain-/DNS-/Proxyweg prüfen; Standardentwurf lokaler Proxy mit ACME-DNS-01. Vor tatsächlicher Einrichtung gegebenenfalls eng begrenzte Berechtigungen mit Nils freigeben. Keine Infrastruktur-/Rechteänderung vorgenommen.
- Technische Bootstrap-, Host-/Volume- und praktische Abnahmegates bleiben bestehen; diese sind keine erneut offenen C1/C2-Scopefragen.
- Reale Geräteprüfung für Gboard, Android-Installation und Suche sowie die späteren Offline-/Sync-/Betriebsnachweise.
- Keine produktive Anwendungsimplementierung, kein Deployment und kein Git-Push wurden durch diese Dokumentationsveröffentlichung vorgenommen.
