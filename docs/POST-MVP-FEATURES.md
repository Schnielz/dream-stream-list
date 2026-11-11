# Dream Stream – zusätzliche Funktionen nach MVP

**Status:** Produktplanung, keine Umsetzung oder Deploymentfreigabe. Diese Ergänzung setzt die historischen `LATER-01` bis `LATER-08` aus der unverändert hashgeprüften [Spezifikation 1.3](SPECIFICATION.md#14-ausdrücklich-nach-dem-mvp) fort. Die Spezifikation und ihre Baselinehashes werden dafür **nicht** umgeschrieben. Maßgebliche aktuelle Reihenfolge: [Implementierungsplan](IMPLEMENTATION-PLAN.md#nach-mvp--zusätzliche-produktfunktionen). Die neuen Punkte sind weder Kriterien der angenommenen Online-V1 noch des ergänzenden MVP.

## LATER-09 · Fälligkeitsdatum und optionale Uhrzeit ([#125](https://github.com/Schnielz/dream-stream-list/issues/125))

- Ein Listeneintrag kann ein Fälligkeitsdatum und optional eine Uhrzeit erhalten. Ohne Datum gibt es kein Badge; ein Datum ohne Uhrzeit ist möglich.
- Das Datum wird **rechtsbündig in einem Badge beim Eintrag** angezeigt. Wenn der Platz nicht reicht, können die Abstände zwischen vorhandenen Buttons verkleinert werden, aber nicht auf Kosten der Touchziele, Tastaturbedienbarkeit oder Lesbarkeit des Eintragstextes.
- **Beide Eingabewege** vorsehen: Ein Icon öffnet einen Date-Time-Picker; alternativ werden Datum und gegebenenfalls Uhrzeit manuell per Tastatur eingegeben. Beide ändern denselben optionalen Wert und lassen sich korrigieren oder entfernen.
- Der bisherige Eintragstext bleibt unabhängig vom Fälligkeitsfeld erhalten. Erinnerungen/Benachrichtigungen (`LATER-05`) sind keine automatische Folge.
- **Vor Umsetzung entscheiden:** Eingabe- und Anzeigeformat, Zeitzone und Sommerzeit, ungültige/mehrdeutige Eingaben, Daten-/API-Vertrag, Migration, Offline-/Sync-Verhalten und Fokusführung bei mobiler Tastatur.
- **Spätere Abnahme:** Datum mit/ohne Uhrzeit über beide Wege setzen, ändern und entfernen; nach Reload und offline/online korrekt zugeordnet; rechtsbündiges Badge in engen Layouts ohne verdeckte Bedienung oder stillen Datenverlust.

## LATER-10 · Kompakte URLs und Webseitenvorschau ([#126](https://github.com/Schnielz/dream-stream-list/issues/126))

- URLs im Text eines Listeneintrags werden automatisch kurz und lesbar **angezeigt**. Gespeicherter Originaltext und vollständiges Linkziel bleiben unverändert; die URL ist weiterhin erreichbar und für Tastatur/Screenreader nachvollziehbar.
- Für referenzierte Webseiten erscheint eine Vorschau ähnlich einer Messenger-Linkvorschau, soweit Metadaten verfügbar sind. Fehlen Metadaten oder ein Bild, bleibt der Eintrag trotzdem lesbar und benutzbar.
- **Vor Umsetzung entscheiden:** Erkennung und Darstellung bei mehreren URLs, Text mit Interpunktion und sehr langen Links, Umfang/Cache/Verfallszeit der Vorschau und Verhalten ohne Netzwerk. Abrufe müssen private Inhalte schützen: keine unkontrollierten Zielhosts oder Redirects (SSRF), keine Ausführung fremden HTMLs, kein ungefragtes Tracking durch eingebettete Remote-Bilder und keine stillschweigende Weitergabe des Eintragstextes an einen externen Vorschaudienst.
- **Stand 11.11.2026:** Teil 1 (kurze Links, nur Anzeige) umgesetzt, Entscheidungen zur Vorschau als Vorschlag in [ADR-25](adr/ADR-25-link-preview.md).
- **Spätere Abnahme:** unveränderter Originaltext und korrektes Linkziel; kompakte, zugängliche Anzeige; funktionierende Vorschau bei sicheren Metadaten und brauchbarer Fehl-/Offlinezustand ohne Datenverlust.

Beide Themen sind unabhängig planbar; keines setzt die Fertigstellung des anderen voraus. Die konkreten technischen Verträge und verbleibenden UX-Details werden vor ihrer Umsetzung festgelegt, nicht als neue MVP-Gates vorausgesetzt.
