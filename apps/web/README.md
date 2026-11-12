# V1-B1/B2 Onlineadapter

Der Web-Adapter nutzt die implementierten Endpunkte `GET /v1/streams`, `GET /v1/search` (siehe unten) und `GET /v1/streams/:streamId/entries` mit Cookie-Sitzung und `Cache-Control: no-store`. Letzterer liefert `{ revision: string, precondition: string, orderRevision: string, order: string[], entries: Entry[] }`. `Entry` stammt aus `@dream-stream/contracts`; `order` enthält jede zurückgegebene lebende Eintrags-ID genau einmal. Die UI verwirft unvollständige Ordnung und Einträge eines anderen Streams. Fehler (insbesondere 401/403) werden nicht als leere Liste behandelt. Der echte HTTPS-E2E-Test prüft API, Kontentrennung und Darstellung.

Die Web-App nutzt relative `/v1`-URLs. Entwicklungsserver und Produktion benötigen eine gleiche Origin bzw. einen explizit konfigurierten Reverse-Proxy; der statische E2E-Server bietet keine API. Die bestehende API verwendet sichere Cookies und CSRF-Header für Logout.

## Onlinebearbeitung

V1-B2 ergänzt Create, Inhaltsbearbeitung inklusive Checkbox, visuelle Überschriften sowie Delete mit fünf Sekunden Online-Undo. `SessionState` verwaltet Serverbestätigung, Entwürfe, stale Ablehnung, Pending/Offline/Unknown und Sitzungsgeneration; `StreamEditor` stellt die Bedienung dar. Gemeinsame Wire-Typen kommen aus den Verträgen. [Onlinevertrag und Fehlergrenzen](../../docs/ONLINE-MUTATIONS.md) sowie [ADR-18 (Accepted)](../../docs/adr/ADR-18-online-mutation-results.md) beschreiben die atomare Ergebnisaufklärung. Kein automatisches Retry und keine Offlinequeue. Entwürfe liegen nur im Tab-Speicher; vor Verlassen warnt `beforeunload`, Logout/Kontowechsel entfernt private Daten.

## Sitzungsgrenzen

Vor Login und Logout wird ein dauerhaftes, geheimnisfreies Sperrmerkmal in localStorage gesetzt. Ein unklarer Ausgang bleibt auch nach Reload gesperrt; ein bestätigter Logout hebt die Sperre auf. Ein bestätigter Login oder eine eindeutige 401-Ablehnung hebt ausschließlich die für diesen Login gesetzte Sperre auf. Kontowechsel und Tabwechsel verwerfen alte Ansichten; ein Epoch-Marker benachrichtigt andere Tabs. Browser-Speicherlöschen, private Profile, unterschiedliche Browser oder Origins teilen diesen Schutz nicht. Ist localStorage nicht verfügbar, kann die App nicht sicher starten; manuelles Löschen umgeht die Sperre.

Fehlt beim Logout das lesbare CSRF-Cookie, erzeugt der Browser unter dem Web Lock einen neuen zufälligen Double-Submit-Wert als Secure-/SameSite-Strict-Cookie und sendet ihn im Header. Der Server prüft weiterhin Origin und Cookie/Header-Übereinstimmung. Erst seine bestätigte Antwort entsperrt; bei Netzwerk-, Cookie- oder Prüfungsfehler bleibt die Sperre bestehen. Der Server widerruft dabei ausschließlich die durch das mitgesendete Session-Cookie identifizierte Sitzung und löscht beide Browser-Cookies. Ist kein Session-Cookie angekommen, kann eine bereits serverseitig angelegte Sitzung nicht identifiziert oder widerrufen werden; sie bleibt bis zum Ablauf bestehen. „Abmeldung bestätigt“ bedeutet deshalb nicht, dass alle möglicherweise entstandenen Sitzungen widerrufen sind.

Cookie-setzende Login-/Logout-Fetches dieser App werden per originweitem Web Lock serialisiert; ohne Web Locks bleiben sie gesperrt. Ein Lock umfasst den Fetch bis zur gelesenen Antwort, nicht fremde Clients, ältere App-Versionen, Service Worker, direkte API-Aufrufe oder andere Origins. Tab-Absturz/Abbruch bzw. ein verloren gegangener Transport kann eine serverseitig noch laufende Operation nicht stoppen: Web Locks und Epoch-Prüfungen kontrollieren keine vom Browser verarbeiteten späten Set-Cookie-Header. Für eine vollständige Garantie sind serverseitige Session-/Operations-Serialisierung und Reconciliation bzw. ein geeignetes Cookie-Protokoll erforderlich; die Unit-Tests beweisen keine Browser-/Netzwerkgarantie.

## Echter lokaler E2E-Test

`npm run test:e2e:real` baut API und Angular und startet einen lokalen HTTPS-Testproxy auf `127.0.0.1:4174` mit einer echten Fastify-Instanz und einer isolierten temporären SQLite-Datei. Er benötigt OpenSSL und Chromium (`/usr/bin/chromium` oder `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`). Zertifikat und Datenbank werden nach dem Lauf gelöscht; Playwright beendet den Server. Die B1-Kontentrennungstests bereiten weiterhin synthetische Einträge direkt in der Testdatenbank vor. Die B2-Tests erstellen und verändern Einträge über echte API/Oberfläche; sie prüfen auch ACK-Verlust nach Commit, Offline/Nicht-Commit, stale Entwurfsprüfung und Undo inklusive Frist und verlorener Antwort. Der Auth-Delay-Test hält einen echten Login im lokalen Testproxy getrennt vor der Serverausführung und vor der Weitergabe der Antwortheader an. Ein zweiter Tab wartet dabei direkt auf denselben Web Lock; geprüft werden Datenbank-Commit, ausstehendes Cookie, Lockfreigabe und anschließend eine authentifizierte Anfrage. Das ist kein Test eines zweiten UI-Logouts, eines Tab-Absturzes oder abgebrochener Fetches und beweist keine Sicherheit verspäteter Cookies nach Lockverlust. Nur der isolierte Testserver erhöht sein Registrierungslimit für die zusätzlichen Testkonten; die Produktionsgrenze bleibt unverändert. Alle API-Antworten sind echt. Port 4174 muss frei sein. Der lokale Test ist kein HTTPS-Betriebs- oder Gerätenachweis.

## Streamverwaltung (MVP-S2, #138)

`StreamAdmin` (`stream-admin.ts`) legt Streams an, benennt um und löscht über `POST /v1/streams`, `PATCH` und `DELETE /v1/streams/:streamId`; Liste und Auswahl bleiben in `SessionState`. Bedienung im Dialog „Streams verwalten“ (Konto-Menü, `stream-manager.*`).

- Verwalten und Wechseln sind gesperrt, solange Entwurf, Speicherung, ungeklärter Write oder Prüfung offen sind (`SessionState.streamsEditable`).
- Löschen betrifft nur den aktiven Stream, nie den Standardstream, erst nach Bestätigung und mit der zuletzt gelesenen Precondition. Bei `409` wird neu geladen und erneut bestätigt; danach wechselt die Auswahl auf den Standardstream.
- Ein Anlegen oder Löschen mit unklarem Ausgang wird nicht wiederholt: weitere Anlage ist gesperrt, bis die Streamliste neu geladen wurde. Umbenennen ist idempotent.
- Antworten nach Abmeldung oder Kontowechsel werden verworfen.

## Streamliste und Zurück (Entscheidung Nils, 9. November 2026)

Nach der Anmeldung zeigt die App eine durchsuchbare **Streamliste** (`stream-list.*`, wie eine Chatliste). Ein Tipp öffnet den Stream (`StreamNav.open`); der Zurück-Pfeil im Kopf und die Zurück-Taste des Geräts führen zurück zur Liste (History-API). Bei genau einem Stream öffnet die App diesen direkt.

- Zurück und Öffnen nutzen dieselbe Sperre wie Streamwechsel und -verwaltung (`SessionState.canSwitch`): bei Entwurf, laufender oder ungeklärter Speicherung und offener Prüfung bleibt man im Stream und sieht einen Hinweis; der Entwurf geht nicht verloren.
- Nach einem Neuladen startet die Ansicht wieder auf der Liste. Der Seitentitel „Dein Stream“ entfällt bewusst.
- Umbenennen/Löschen im Dialog „Streams verwalten“ nur in der Streamansicht, „Neuer Stream“ auch aus der Liste.

## Inhaltssuche in der Übersicht (#179, ADR-27)

Das Suchfeld der Streamliste filtert Streamnamen sofort und sucht nach 250 ms Pause zusätzlich in den Einträgen aller eigenen Streams (Abschnitt „In Einträgen“, Liste „Treffer in Einträgen“). `CrossSearch` (`cross-search.ts`) fragt `GET /v1/search?q=` (Antwort per Vertrag geprüft, höchstens 50 Treffer, sonst Hinweis „Weitere Treffer“). Ausschnitt (±40 Zeichen, Wortgrenzen, „…“) und Markierung baut `search-snippet.ts` als Textsegmente; Eintragstext und Suchbegriff werden nie als HTML gerendert.

- Ein Tipp auf einen Treffer öffnet den Stream (`StreamNav.openSearchHit`, gleiche Sperre wie Streamwechsel) und übergibt Suchbegriff und Eintrag an die Suche im Stream: Der Treffer im Eintrag ist aktiv und sichtbar, der Fokus liegt auf „Nächster Treffer“. Zurück zeigt Suchbegriff und Treffer wieder.
- Offline, in der Offline-Ansicht oder bei unerreichbarem Server wird im Lesecache gesucht und „Offline – veraltet, Stand von …“ angezeigt, samt Zahl nicht gespeicherter Streams. Ohne Cache erscheint ein Hinweis statt „Keine Treffer“. Wartende Neuanlagen der Warteschlange werden nicht durchsucht.
- Späte Antworten älterer Suchbegriffe, nach Logout/Kontowechsel oder nach Verlassen der Übersicht werden verworfen; Logout leert Suchbegriff und Übergabe. Die Übergabe verfällt außerdem beim Zurückgehen, bei normalem Öffnen eines Streams und beim Wechsel zu einem anderen Stream.
- Ein `401` der Suche beendet die Sitzung wie jeder andere Read (`SessionState.rejectSession`), aber nur, wenn noch dieselbe Sitzung aktiv ist. Das Suchfeld ist auf die Vertragsgrenze von 200 Zeichen begrenzt; die Statuszeile (`role="status"`) bleibt dauerhaft im DOM und nennt auch offline die Trefferzahl.

## Offline-Lesecache und installierbare App (ADR-24 Phase 1, #137)

- `@angular/service-worker` cached nur die App-Hülle (`ngsw-config.json`); API-Requests tragen `ngsw-bypass` und gehen nie durch den Service Worker. nginx liefert `ngsw-worker.js`, `ngsw.json` und `manifest.webmanifest` mit `no-cache`.
- `OfflineCache` (IndexedDB `dream-stream-offline`) speichert bestätigte Streamliste und Einträge je Konto, ohne Tokens. Genau ein Konto besitzt den Cache; Schreiben prüft den Besitzer in derselben Transaktion, damit späte Antworten nach Logout nichts zurückschreiben. Nach dem Login werden bis zu 20 Streams vorgeladen.
- Schlägt ein Read fehl (offline, Timeout, 5xx), zeigt die App die Kopie mit „Offline – Stand von …“; ohne bestätigte Sitzung zusätzlich „Anmeldung nicht geprüft“. Schreiben ist dann nicht möglich (keine Precondition), Streamverwaltung gesperrt, Wechsel zwischen gespeicherten Streams erlaubt. Das `online`-Ereignis oder „Erneut verbinden“ lädt neu.
- Ein bestätigtes Konto übernimmt den Cache, bevor irgendetwas gelesen wird (fremde Kopie wird dabei gelöscht). Eine Streamliste aus dem Cache bleibt als „Offline“ markiert, bis sie frisch geladen ist; Streamverwaltung schreibt ihre neue Liste in den Cache.
- Logout löscht den Cache sofort lokal; 401 löscht ihn nicht; 403 entfernt den Stream aus Cache und Anzeige. Nur echte Transportfehler (`NetworkFailure`), Timeouts und 5xx gelten als „offline“.
- `navigator.storage.persist()` wird nach dem Login angefragt (ohne Garantie).
- Tests: `offline-state.spec.ts`, `e2e/offline.spec.ts` (Service Worker aktiv). Die übrigen Playwright-Suiten blockieren Service Worker, damit `page.route` greift.

## Theme und Meldungen

- **Akzentfarbe:** zentral in `src/styles.css`. `--accent-hue` (0–360, Standard 292 = Lila) färbt die ganze App um, `--accent-chroma` regelt die Sättigung; alle Komponenten nutzen nur die Tokens (`--accent`, `--accent-soft`, `--surface`, `--border`, …). `theme-color` in `index.html` und `manifest.webmanifest` bei einem Farbwechsel mit anpassen.
- **Buttons:** ein flacher Stil global in `styles.css` (Textbutton ohne Rahmen/Schatten; `.primary` gefüllt, `.danger` rot).
- **Snackbar** (`snackbar.ts`): alle vorübergehenden Meldungen (Rückgängig, Speicher-/Ladefehler, Streamwechsel-Hinweise, Streamverwaltung) erscheinen unten in einer Leiste; fertige Meldungen verschwinden nach 5 s, laufende („… ausstehend …“) bleiben bis zur Änderung. Bleibende Zustände mit Entscheidung (Ausgang unklar, Prüfen, nicht übernommen, Verbindungsbanner) bleiben an ihrem Ort. Screenreader hören die Meldungen weiter über die bestehenden Live-Regionen.

## Freigegebenes Logo und App-Icons

- **Markenflächen:** gemeinsamer App-Kopf über Anmeldung/Registrierung, Streamliste und geöffnetem Stream sowie der vorhandene Markenbereich der Roadmap. Keine zusätzlichen Logos in Zeilen, Konto- oder Verwaltungsdialogen. Der App-Kopf bleibt 32 px hoch, vor der Anmeldung 70 px; der H1-Name „Dream Stream List“ bleibt für Screenreader verfügbar. Das Bild selbst ist dort dekorativ, in der Roadmap hat es einen Alternativtext.
- **Vektoren:** `public/icons/dream-stream-list-icon-purple-v2.svg` ist die unveränderte freigegebene 240×240-Datei (SHA-256 im Brandingtest). `dream-stream-list-logo-purple-v2.svg` enthält dieselben Mark-Pfade und die freigegebene FreeSans-Wortmarke als geschlossene Glyphenpfade, ohne Browserfont oder externe Ressourcen. Die einmalige Konturierung nutzte FreeSans/FreeSans Bold und FontTools 4.61.1; Glyphenpositionen wurden aus dem freigegebenen SVG in Chromium übernommen. Die beiden eingecheckten SVGs sind die kanonischen Produktionsquellen, keine Fontinstallation ist zum Bauen/Benutzen nötig.
- **PNG reproduzieren:** nach `npm ci` mit vorhandenem Chromium `node scripts/generate-brand-icons.mjs` ausführen (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` optional). Das Skript nutzt nur das bereits vorhandene Playwright, liest das kanonische Icon und erzeugt PNG-Favicon 32, Apple Touch 180 sowie PWA 192/512 jeweils separat für `any` und `maskable`. Keine zusätzlichen Laufzeit-/npm-Abhängigkeiten.
- **Masken:** normale Icons behalten das freigegebene runde Quadrat und transparente Ecken. Apple-/Maskable-Varianten haben einen vollständig deckenden lila Hintergrund und skalieren das unveränderte Motiv zentriert auf 80 %. Alle hellen/apricotfarbenen Striche liegen innerhalb des zentralen Sicherheitskreises (Radius 40 % der Bildbreite); der Pixeltest prüft beide Maskable-Größen. Das Betriebssystem übernimmt seine eigene Maske.
- **Metadaten/Cache:** Favicon, Apple Touch und Manifest referenzieren neue `purple-v2`-Dateinamen statt der alten generischen Icons. Theme-Farbe `#6E4FC1` entspricht dem bestehenden zentralen Akzent `oklch(52% .17 292)`; `--accent-hue` bleibt die einzige UI-Farbsteuerung. Bei einer späteren Markenänderung Vektoren/PNGs, Dateiversion und Metadaten zusammen aktualisieren. Bereits installierte Homescreen-Icons aktualisieren sich je nach Betriebssystem zeitversetzt; gegebenenfalls App-Verknüpfung neu hinzufügen.
- **Offline:** alle Markenassets liegen absichtlich unter `/icons/`; die bestehende `ngsw-config.json` prefetcht bereits `/icons/**`. Kein neuer API-/Datencache. `e2e/offline.spec.ts` lädt nach kontrolliertem Offline-Neustart alle acht Bilddateien über den echten Service Worker. `e2e/branding.spec.ts` prüft Metadaten, Motivtreue, Maskable-Sicherheitskreis, Tastaturpfad und 320/390/1440-px-Darstellung und erzeugt reale Browser-Screenshots.
