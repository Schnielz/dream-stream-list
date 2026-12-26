# ADR-43 – Preis von einer Produktseite vorschlagen

**Status:** Proposed  
**Datum:** 2026-12-26  
**Entscheidungsgrundlage:** [#203](https://github.com/Schnielz/dream-stream-list/issues/203) (ADR zuerst, Auftrag Nils 26.12.2026), Preis-Feature #202 (ausgeliefert), [ADR-25](ADR-25-link-preview.md), Code-Prüfung und Live-Probe vom 26.12.2026  
**Supersedes / Superseded by:** –

## Kontext

Enthält ein neuer Eintrag einen Link auf eine Produktseite, soll die App den Preis von dort holen können. Dies ist nur das Konzept; es gibt noch keinen Produktcode.

### Ist-Stand im Code

- **Abruf:** Nur der Vorschau-Container ruft fremde Seiten ab (`apps/api/src/link-preview/preview-service.ts`, `safe-fetch.ts`, `ops/compose.production.yaml`: Netze `application` und `egress`, ohne Volume und Secrets).
- **SSRF-Grenzen:** nur http/https, Ports 80/443, keine Zugangsdaten im Link, nur öffentliche Adressen, geprüfte Adresse gleich verbundene Adresse, kein Keep-Alive (`safe-fetch.ts`, `apps/api/src/net/address-policy.ts`). Jede Weiterleitung wird neu geprüft, höchstens 3; 6 s Gesamtzeit; keine Cookies.
- **Größe:** höchstens 2 MiB HTML nach dem Entpacken, der Rest wird abgeschnitten (`MAX_HTML_BYTES`). Höchstens 4 Abrufe gleichzeitig.
- **Gelesen wird heute fast nur der Seitenkopf:** `parseMeta` endet bei `</head>` oder `<body>` und überspringt Skriptinhalte (`html-meta.ts`). Preisdaten in `application/ld+json` oder im Seitenrumpf liest heute niemand; die Bytes sind aber schon geladen.
- **Cache:** im Speicher, 500 Vorschauen für 7 Tage; 1 Tag, wenn weder Titel noch Bild gefunden wurde (`PreviewService.preview`). Zusätzlich behält die App Vorschauen ohne Ablaufzeit, solange die Seite offen ist, höchstens 300 (`apps/web/src/app/link-previews.ts`).
- **Vertrag:** `POST /v1/link-preview` (Sitzung, CSRF, 120 Abrufe je Minute und Konto, `apps/api/src/app.ts`). Die Antwort `linkPreviewResponseSchema` ist streng (`additionalProperties: false`, `packages/contracts/src/index.ts`).
- **Composer:** Vorschaukarte zum ersten Link eines neuen Listeneintrags, sofort nach Einfügen, sonst nach 2 s Tipppause; keine für Überschriften und ohne Verbindung (`stream-editor.ts`, `link-preview-card.ts`).
- **Preiserkennung:** Der Composer hat **noch keinen Preis-Chip**. Ein Preis im Text wird erst beim Speichern erkannt (`session-state.ts` `withDetectedPrice`, `detectPrice` in `packages/contracts/src/price.ts`). Preis-Chips gibt es in Liste und Suche/Anzeige, gesetzt und geändert wird im Bearbeiten-Dialog.
- **Preisformat:** ganze Cent-Beträge von 0 bis 99 999 999 plus `EUR`, `USD`, `GBP` oder `CHF` (`price.ts`, `priceSchema`). Gespeichert werden nur Betrag und Währung, weder Datum noch Herkunft.
- **Geteilte Links** (Teilen-Ziel) werden ohne Composer direkt gespeichert (`share-handoff.ts`).

## Entscheidung

Vorgeschlagen wird: Der Vorschau-Container liest aus der ohnehin geladenen Seite höchstens einen eindeutigen Preis. Die App zeigt ihn vor dem Speichern sichtbar an. Kein neuer Dienst, keine neue Netzfreigabe, kein Datenbankschema, keine neue Abhängigkeit.

### Quellen, nach Verlässlichkeit

1. JSON-LD `schema.org/Product` oder `ProductGroup`: `offers.price` mit `priceCurrency`, auch aus `priceSpecification`.
2. Microdata `itemprop="price"` mit `priceCurrency` innerhalb eines Produkts.
3. Meta-Tags `product:price:amount`/`currency`, sonst `og:price:amount`/`currency`.

Keine Shop-spezifischen Regeln, kein Lesen sichtbarer Seitentexte, kein Ausführen von Skripten. Die Reihenfolge entscheidet nur, woher der Wert kommt. Sie löst **keinen Widerspruch**: nennen zwei Quellen verschiedene Werte, gibt es keinen Vorschlag.

### Wann nichts vorgeschlagen wird

- mehrere verschiedene Preise (Varianten, mehrere Angebote, mehrere Produkte), `AggregateOffer` mit `lowPrice` ungleich `highPrice` oder nur `lowPrice`;
- Widerspruch zwischen den Quellen;
- Preis ausdrücklich ohne Mehrwertsteuer (`valueAddedTaxIncluded` ist `false`, auch als Zeichenkette);
- Währung fehlt oder ist nicht unterstützt (kein Raten aus Domain oder Sprache);
- Betrag 0, negativ, zu groß oder nicht eindeutig lesbar. Erlaubt sind Zahlen und Zeichenketten mit 0 bis 2 Nachkommastellen mit Punkt, in Meta-Tags auch mit genau 2 Stellen nach Komma. `1.299` und `1,299` sind mehrdeutig. Umrechnung ohne Fließkommarechnung;
- Weiterleitung auf eine andere Website, Fehlerstatus, Zeitüberschreitung, kein HTML;
- die Daten liegen hinter der 2-MiB-Grenze oder die Seite wurde abgeschnitten, sodass weitere Angebote fehlen könnten.

Ein falscher Preis ist schlimmer als keiner.

### Verhalten in der App

- Unter der Vorschaukarte im Composer erscheint ein **neuer** Preis-Chip mit ×, z. B. „19,99 € von example.com“. Der Name ist der Host des Links, nie ein von der Seite gelieferter Text. × bleibt für diesen Link in diesem Entwurf wirksam.
- Beim Hinzufügen wird nur übernommen, was in diesem Moment sichtbar war. Ein später eintreffender Preis ändert den gespeicherten Eintrag nicht; das Hinzufügen wartet nie auf den Preis.
- **Nie still überschreiben:** Ein Preis im eingetippten Text hat Vorrang, der Seitenvorschlag verschwindet dann. Ein vorhandener Eintragspreis wird nie automatisch geändert.
- Nur erster Link, nur Listeneinträge (auch mit Bildern), nicht offline und nicht nachträglich aus der Warteschlange.
- Geteilte Links, Agenten/MCP und bestehende Einträge bekommen keinen automatischen Preis. Zum Nachholen siehe offene Entscheidung 2.
- **Momentaufnahme:** Der Preis gilt zum Zeitpunkt der Erfassung und wird nicht aktualisiert. Damit „Erfassung“ stimmt, hat der Preis eine eigene Höchstlebensdauer von 1 Tag (statt 7 Tagen der Vorschau); Server und App verwenden keinen älteren Wert.
- Texte deutsch und englisch, Bedienflächen mindestens 44 px, nutzbar bei 320 px.

### Vertrag und Verträglichkeit beim Update

Ein zusätzliches Feld in der bestehenden Vorschau-Antwort würde im heutigen Stand einen alten Client **nicht** brechen:

- Die Web-App prüft Antworten nicht gegen das Schema (`read-api.ts`, `request`).
- Der MCP-Client prüft zwar jede Antwort streng (`packages/mcp-server/src/api-client.ts`, `Value.Check`), ruft aber nur `/v1/agent/*` auf und nie die Linkvorschau.
- Eine alte API würde ein zusätzliches Feld eines neuen Vorschau-Containers beim Serialisieren entfernen (nachgeprüft mit Fastify und `additionalProperties: false`).

Ein strenger Prüfer des heutigen Schemas würde das Feld trotzdem ablehnen. Deshalb ist die sicherste Form eine **neue Route** `POST /v1/link-preview/price` mit derselben Anfrage (`{ url }`) und der strengen Antwort `{ price: { amountMinor, currency, source, fetchedAt } | null }`; `source` ist `json-ld`, `microdata` oder `meta`. Die bestehende Vorschau bleibt unverändert. Ein alter Server antwortet 404; die App lässt dann den Preis weg (Muster ADR-30 §4). Sitzung, CSRF, Fehlercodes und das gemeinsame Abruflimit gelten wie bei der Vorschau. Der Container speichert den Preis mit der Vorschau, sodass die zweite Anfrage innerhalb der Preislebensdauer keinen zweiten Seitenabruf auslöst. Der interne Endpunkt ist ebenfalls neu; fehlt er beim Update kurz, gibt es keinen Preis, die Vorschau läuft weiter.

## Alternativen

- **Feld `price` in der bestehenden Antwort:** kleiner, keine zweite Anfrage. Zurückgestellt, weil es den veröffentlichten strengen Vertrag ändert.
- **Versioniertes Opt-in in der Anfrage (`include: ["price"]`):** möglich, aber ein alter Server lehnt das unbekannte Feld mit 400 ab; die App müsste 400 von echten Eingabefehlern unterscheiden.
- **JSON-LD immer vor allen anderen Quellen, ohne Widerspruchsprüfung:** in der Probe hätte das einen Nettopreis geliefert (2,52 € statt 3,00 €).
- **Sichtbaren Seitentext oder Shop-spezifisch auslesen:** wartungsintensiv und fehleranfällig (Streich-, Grund-, Versandpreise).
- **Headless-Browser auf dem Server:** schwer, langsam, hilft nicht sicher gegen Sperren. Abgelehnt.
- **Externe Preisdienste:** geben die URL an Dritte weiter (widerspricht ADR-25). Abgelehnt.
- **Sperren umgehen** (anderer User-Agent, Cookies, Proxys): abgelehnt.
- **Amazon Product Advertising API:** braucht Konto, Freigabe und Zugangsdaten; kein Ziel dieses Schritts. Bedingungen nicht geprüft.

## Konsequenzen

- **Nutzen begrenzt:** In der Probe lieferten nur 3 von 8 Shops nach diesen Regeln einen Preis. Fehlt er, gibt es keine Fehlermeldung.
- **Sicherheit:** Netzgrenzen bleiben. Neu ist das Parsen fremden JSONs bis 2 MiB: nur `JSON.parse`, fehlerhafte Blöcke überspringen, Zahl und Größe der Blöcke und Suchtiefe begrenzen, linearer Scanner wie bisher, Ausgabe nur als geprüfter Betrag und Währung.
- **Vertrauen:** Die Seite bestimmt den Wert und kann lügen oder veraltet, standortabhängig oder an Mitgliedschaft gebunden sein. Deshalb sichtbar vor dem Speichern und entfernbar.
- **Datenschutz:** Kein neues Ziel; an den Vorschau-Dienst geht nur die URL, der Shop sieht wie bisher die IP des Servers. Ein übernommener Preis ist in geteilten Streams für Mitglieder sichtbar.
- **Last:** Zusätzliches Parsen je neu geladener Seite auf dem Vorschau-Dienst, eine zusätzliche API-Anfrage je Link im Composer (zählt zum Limit 120/Minute), erneuter Seitenabruf nach Ablauf der Preislebensdauer. Nicht gemessen.
- **Daten und Rollback:** keine Migration; Rücknahme entfernt Route und Chip, gespeicherte Preise bleiben normale Preise.
- **Verträge:** neuer Katalogeintrag; `packages/contracts/test/sharing-contracts.test.ts` pinnt Vertrags-Hashes und muss die neue Route ausdrücklich ergänzen.

## Offene Entscheidungen für Nils

1. **Automatisch oder erst antippen?** Automatisch: Der Preis landet im Eintrag, wenn du den Chip nicht mit × entfernst. Antippen: Du siehst „19,99 € übernehmen“, ohne Tipp kein Preis. **Empfehlung: automatisch**, wie im Wunsch; unsichere Fälle zeigen ohnehin nichts.
2. **Geteilte Links und vorhandene Einträge?** Sie bekommen beim Speichern keinen Preis. Zur Wahl: (a) Knopf „Preis von der Seite holen“ im Bearbeiten-Dialog, (b) Vorschlag „Preis übernehmen“ an der Linkkarte in der Liste, (c) vorerst nichts. **Empfehlung: a** – du fragst bei Bedarf und speicherst selbst; die Liste fragt nicht für jeden Link nach Preisen.
3. **Bei „ab 19,99 €“ (mehrere Ausführungen):** nichts zeigen oder den niedrigsten Preis mit „ab“? Heute kann ein Eintrag „ab“ nicht speichern, der Wert sähe wie ein fester Preis aus. **Empfehlung: nichts zeigen.**
4. **Soll der Eintrag sichtbar behalten, wann und woher der Preis kam?** Das braucht zusätzliche gespeicherte Daten und eine Datenbankänderung. Ohne sie steht nur der Betrag da. **Empfehlung: vorerst nein.**
5. **Reicht es, dass Amazon und manche Shops keinen Preis liefern?** Dort tippst du den Preis selbst. **Empfehlung: ja**; die offizielle Amazon-Schnittstelle nur bei Bedarf als eigenes Vorhaben mit Konto und Zugangsdaten prüfen.

## Verifikation

### Ausgeführt: Live-Probe am 26.12.2026

Aufruf der echten Funktion `safeFetch` (gleicher User-Agent und Kopfzeilen, 2 MiB, 3 Weiterleitungen, 6 s) aus der Entwicklungsumgebung; ohne Cookies und Login, eine Produktseite je Shop (Otto: zwei). Die Auswertung von JSON-LD, Microdata und Meta-Tags war ein einmaliges Prüfskript außerhalb des Repositorys, nicht der spätere Parser.

| Shop (Produktart)                | HTTP, Größe  | JSON-LD Product/Offer                                | Microdata | Preis-Meta            | Ergebnis nach obigen Regeln                              |
| -------------------------------- | ------------ | ---------------------------------------------------- | --------- | --------------------- | -------------------------------------------------------- |
| IKEA (Regal)                     | 200, 1,28 MB | 39.99 EUR, ganz am Seitenende (ab Zeichen 1,26 Mio.) | keine     | keine                 | **39,99 €**                                              |
| Otto (Wasserkocher, 2 Seiten)    | 400 und 400  | nicht erhalten                                       | –         | –                     | kein Preis; Ursache nicht geklärt                        |
| MediaMarkt (Kopfhörer)           | 200, 0,83 MB | 142.99 EUR, im Kopf                                  | keine     | keine                 | **142,99 €**                                             |
| Thalia (Buch)                    | 403          | nicht erhalten                                       | –         | –                     | gesperrt, kein Preis                                     |
| Decathlon (Rucksack)             | 403          | nicht erhalten                                       | –         | –                     | gesperrt, kein Preis                                     |
| Kleiner Shopify-Shop (Kerze)     | 200, 0,18 MB | 5.50 EUR, eine Variante, im Rumpf                    | keine     | `og:price` 5,50 EUR   | **5,50 €**                                               |
| Kleiner WooCommerce-Shop (Seife) | 200, 0,44 MB | 2.52 EUR, **ohne MwSt.**, im Kopf                    | keine     | `product:price` 3 EUR | kein Preis (Widerspruch; sichtbar auf der Seite: 3,00 €) |
| Amazon.de (Wasserkocher)         | 200, 1,16 MB | keines                                               | keine     | keine                 | kein Preis                                               |

Alle erhaltenen Seiten lagen unter 2 MiB. **Amazon** lieferte bei diesem einen Abruf die Produktseite mit Titel, keine erkennbare Captcha-Seite, aber weder strukturierte Preisdaten noch einen Euro-Betrag im HTML.

**Grenzen der Probe:** ein Zeitpunkt, eine Seite je Shop, Netz der Entwicklungsumgebung statt Produktionsanschluss. Ergebnisse können je nach Produkt, IP, Zeit und Shopumbau abweichen. Kein Vergleich im normalen Browser; die Richtigkeit der gelieferten Preise bei IKEA, MediaMarkt und Shopify ist nicht gegen die sichtbare Seite bestätigt. Die erwarteten Treffer bei Otto aus dem Issue ließen sich nicht belegen.

### Noch erforderlich (bei Umsetzung)

- Parser-Tests mit synthetischen Seiten je Regel, inklusive Netto/Brutto, Widerspruch, Varianten, Kommawerte, abgeschnittene und feindliche Eingaben.
- Route: Sitzung, CSRF, Limit, 404 bei altem Server, Cache-Alter.
- Oberfläche: ×, Vorrang des Textpreises, später Preis, offline, 320 px, hell/dunkel.
- Last auf der Zielhardware messen; Probe vom Produktionsanschluss wiederholen; unabhängiges Review dieses ADR.

## Referenzen

[ADR-25](ADR-25-link-preview.md), [ADR-30](ADR-30-stream-sharing.md), [#202](https://github.com/Schnielz/dream-stream-list/issues/202), [#203](https://github.com/Schnielz/dream-stream-list/issues/203); `apps/api/src/link-preview/`, `packages/contracts/src/price.ts`, `packages/contracts/src/index.ts`; [schema.org/Offer](https://schema.org/Offer).
