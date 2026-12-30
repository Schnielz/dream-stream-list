# Dream Stream – Architekturentwurf

**Version:** 0.2 · **Stand:** 23. Oktober 2026 (UTC)  
**Grundlage:** Fachliche Spezifikation v1.3, einschließlich O1–O13 und der bestätigten Architekturklärungen C1/C2.  
**Status:** Autonom ausgearbeiteter Architekturentwurf nach den bestätigten Antworten C1/C2. Die fachliche Zugangs- und Hintergrundpolitik ist geklärt; technischer Bootstrap, praktische Nachweise und Implementierungsfreigabe stehen aus. Dies ist keine Behauptung einer bereits gebauten oder bereitgestellten Anwendung.

## 1. Entscheidung in Kürze

Dream Stream wird als **Offline-first-Angular-PWA mit einem modularen TypeScript-Backend und einer lokalen SQLite-Datenbank auf dem Server** entworfen. Im MVP gibt es genau eine schreibende Backendinstanz. Frontend und API erscheinen unter einer einzigen privaten HTTPS-Origin. Das Backend liefert auch den kompilierten Frontend-Build aus.

Das Ergebnis ist ein Anwendungsimage, ein eigener persistenter Datenbereich und ein lokaler TLS-Reverse-Proxy. Ein bereits geeigneter privater Proxy wird bevorzugt mitgenutzt; andernfalls ist ein eigener Caddy-Proxy eingeplant. SQLite benötigt keinen weiteren Datenbankdienst. Die Browserdaten liegen unabhängig davon in IndexedDB.

**Nicht eingesetzt:** Microservices, Kubernetes, Redis, Suchserver, CRDTs, vollständiges Event Sourcing, serverseitiges Rendern und ein generischer Offline-Synchronisationsdienst. Die fachlich ausdrücklich gewählten Last-arrival-Regeln machen diese Komponenten nicht erforderlich. Das ist eine Designentscheidung, keine allgemeine Aussage gegen diese Technologien.

### Entscheidungsmandat

Technische Entscheidungen innerhalb der Spezifikation werden autonom getroffen. Nils wird bei wesentlicher Zusatzkomplexität durch Randfälle, Grenzen der vorhandenen Hardware/Infrastruktur oder benötigten Rechteerweiterungen beteiligt. Anforderungen werden nicht stillschweigend abgeschwächt. Die aktuelle Befugnis umfasst den Entwurf und seine Dokumentation, nicht Anwendungscode, Infrastrukturänderungen, Git-Push oder Deployment.

## 2. Geklärte Eskalationen und technische Vorbereitung

### C1 – Hintergrundbetrieb: fachlich geklärt

Nils hat bestätigt: **Hintergrundbetrieb ist vorerst nicht nötig.** Die feste Fünf-Sekunden-Grenze gilt für sichtbare, aktive Ansichten bei funktionierender Heimnetzverbindung. Beim Hintergrundwechsel bleiben Undo-Ende und bestmöglicher Übertragungsversuch bestehen; beim Wiederaktivieren erfolgt sofortiger Abgleich, sofern der Server erreichbar ist. Für angehaltene oder geschlossene Ansichten besteht keine Fristgarantie. Das entspricht der Browser-/Android-Lifecycle-Grenze.[13]

### C2 – Heimnetz, öffentlicher Tunnel und VPN: Zugangspolitik geklärt

Nils hat einen vorhandenen Cloudflare-Tunnel und eine öffentliche Domain bestätigt. **Dream Stream wird im MVP nicht darüber veröffentlicht, sondern synchronisiert im eigenen Heimnetz/WLAN. VPN ist grundsätzlich erlaubt, wird aber nicht im MVP eingerichtet, angepasst oder abgenommen.** Eine zusätzliche absichtliche VPN-Blockade ist nicht vorgesehen. Außerhalb des erreichbaren privaten Netzes bleiben App und Warteschlange offline nutzbar.

„Heimnetz/WLAN“ ist die private Netzgrenze, keine Browser-SSID-Prüfung und kein Ausschluss kabelgebundener Desktopclients. Ein bereits vorhandener privater VPN-Weg wird nicht eigenmächtig umgebaut. Sein etwaiges Funktionieren ist noch keine verpflichtende MVP-Unterstützung oder Abnahme.

Die fachlichen Eskalationen sind beantwortet. Offen bleibt der technische Bootstrap einer **vertrauenswürdigen privaten HTTPS-Origin**; eine öffentliche Cloudflare-Edge-Adresse belegt keinen lokalen TLS-Endpunkt. Die HTTPS-Voraussetzung der installierbaren PWA bleibt bestehen.[11]

**Gewählter Bereitstellungsentwurf:** lokaler Reverse-Proxy, standardmäßig Caddy mit einem öffentlich vertrauenswürdigen Zertifikat per ACME-DNS-01; private DNS-Auflösung auf den lokalen Proxy und keine Tunnelroute/öffentliche Portfreigabe für Dream Stream. DNS-01 kann Domainkontrolle nachweisen, ohne den Anwendungs-Webserver öffentlich erreichbar zu machen.[17][18] Existiert ein geeigneter bereits verwalteter lokaler TLS-Proxy, kann er dieselbe Verantwortung übernehmen und ein zusätzlicher Caddy-Container entfallen.

Domain/Subdomain, autoritativer DNS-Anbieter, lokaler DNS-Weg, Host-Port und Zertifikatsautomatisierung sind vor der Einrichtung konkret zu prüfen. Aus dem Tunnel folgt nicht automatisch, dass DNS-Schreibrechte vorhanden oder genehmigt sind. Falls für DNS-01 eine zusätzliche Berechtigung nötig ist, ist Nils vor Einrichtung zu beteiligen; eng begrenzter DNS-Zugriff nur für den Zertifikatsdienst, kein globaler API-Schlüssel und kein neuer Hermes-Zugriff als stiller Standard.[17][18] Bestehende Tunnel, DNS-/VPN-Konfiguration und Dienste bleiben unangetastet.

Produktionsreife und Android-Installierbarkeit werden erst nach erfolgreichem technischem Bootstrap und Geräteprüfung behauptet.

### Weitere noch nicht erbrachte Nachweise

- Gboard: Enter/Shift+Enter auf Galaxy S25/Android 16/Vivaldi; die Bedienentscheidung A bleibt unverändert.
- Suchleistung auf dem echten Telefon, nicht nur einem mobilen Desktop-Viewport.
- Aktuelle freie Hostressourcen und sichere SSD-Einbindung; historische Inventarangaben sind kein Kapazitätstest.
- ARM64-Image, native Abhängigkeiten, Containerhärtung, Backup/Restore und Datenmigrationen.
- Kein Test der fertigen Anwendung wurde durchgeführt. Diese existiert noch nicht.

## 3. Technologiewahl und Alternativen

Die konkreten Patchversionen werden zum Implementierungsstart anhand aktueller Sicherheitsstände ausgewählt und per Lockfile sowie Image-Digest festgehalten. Das ist keine Erlaubnis zu unkontrolliertem `latest` in Produktion.

| Bereich | Entscheidung | Begründung und Alternative |
|---|---|---|
| Frontend | Angular 22, TypeScript gemäß offizieller Kompatibilitätsmatrix | Angular ist vorgegeben. Angular 22 ist aktuell unterstützt; die Matrix erlaubt passende Node-24-Versionen ab 24.15 und TypeScript 6.0.x.[1][2] Kein SSR für den privaten Offline-Stream. |
| Serverruntime | Node.js 24, aktuelle unterstützte Patchversion | Zum Entwurfsdatum Maintenance-LTS bis 30. April 2028. Node 26 wird laut offiziellem Plan erst am 28. Oktober 2026 LTS; nicht vorzeitig als bereits LTS behandeln. Ein späterer Wechsel ist eine getestete Wartungsentscheidung.[3] |
| Backend | Fastify 5, TypeScript, fachlich getrennte Module | Kleiner expliziter API-/Transaktionskern; Fastify besitzt eine dokumentierte LTS-Politik.[4] NestJS wäre möglich, bringt für diesen Umfang aber zusätzliche Frameworkkonventionen. Kein NestJS-Ökosystem wird benötigt. |
| Verträge | Gemeinsames Paket für JSON-Schemata und zugehörige TypeScript-Typen | Browser und Server verwenden dieselben Befehls- und Validierungskontrakte. Keine gemeinsame Datenbankbibliothek im Browserbundle. Serverseitige Validierung bleibt unabhängig von UI-Prüfungen. |
| Datenbank | SQLite, WAL, Foreign Keys, kurze Transaktionen | Ein Prozess und kleine gleichzeitige Schreiblast passen zum gewählten Betriebsmodell. SQLite erlaubt nur einen Writer; WAL gehört auf lokalen Speicher, nicht auf ein Netzwerkdateisystem.[5][6] PostgreSQL bleibt Alternative bei später tatsächlich nötigen unabhängigen Backendwritern, nicht vorsorglicher Zusatzdienst. |
| Datenzugriff | `better-sqlite3`, Version 13-Linie, explizites SQL und versionierte Migrationen | Die aktuelle Hauptlinie verwendet N-API. ARM64-/glibc-Kompatibilität wird im exakten Image getestet, nicht aus dem Paketnamen abgeleitet.[8] Kein ORM im MVP; Repositoryschnittstellen grenzen SQL vom Fachmodell ab. |
| Lokaler Speicher | IndexedDB über Dexie | Strukturierte lokale Tabellen und Transaktionen statt einer großen localStorage-JSON-Datei. Dexie kapselt IndexedDB.[9] Keine Passwörter oder Sessiontokens dort. |
| Offline-Shell | Angular-Service-Worker und Web-App-Manifest | Angular bietet Unterstützung für Offline-Anwendungsshell und Updates.[10] Er ersetzt nicht die IndexedDB-Datenhaltung oder die Synchronisierung. |
| Transport | HTTP-JSON: sofortige Uploads, einsekündiges Polling für aktive Ansichten | Einfache Request-/Retry-/Fehlerpfade bei fünf aktiven Geräten; kein Push-/Reconnect-Protokoll als Zusatzsystem. Diese Wahl muss die bestätigte Frist für aktive, sichtbare Ansichten praktisch erfüllen; Hintergrundbetrieb ist nicht MVP-Umfang. SSE wäre eine gezielte spätere Optimierung, kein zweiter Datenpfad. |
| Suche | Lokaler Suchindex im Web Worker, Darstellung nur im sichtbaren Bereich | Keine Serverrundreise für die Suche und keine Datenübermittlung an einen Suchdienst. UI-Latenz bleibt ein Gerätenachweis, keine Behauptung aus der Komponentenwahl. |
| TLS | Lokaler Proxy, standardmäßig Caddy und ACME-DNS-01 | Gleichwertigen bestehenden privaten TLS-Proxy mitnutzen, falls vorhanden. Kein Cloudflare-Tunnel-Datenweg und keine öffentliche Portfreigabe. Konkreter Name/DNS-/Zertifikatsbootstrap vor Einrichtung prüfen und erforderliche Rechte getrennt freigeben.[17][18] |

Bei einer einzigen Anwendungsinstanz sind kompakte SQLite-Transaktionen die bewusste Einfachheitsgrenze. Mehrere unabhängige App-Replikate vor derselben SQLite-Datei werden nicht eingerichtet. Eine spätere Migration zu PostgreSQL verändert die Persistenzimplementierung; sie ist kein Anlass, das Clientprotokoll oder die fachlichen Konfliktregeln neu zu erfinden.

## 4. Komponenten und Zuständigkeiten

### Browser/PWA

- **Stream-UI:** Eingabe, Inline-Editor, Abhaken, Auswahl, Menüs, Detaildialog und Drag-and-drop entsprechend Mock V3 und Spezifikation.
- **LocalStore:** Autoritative Serverbasis, lokale Absichten, Undo-Datensätze, ausstehender unveränderlicher Versand und Cursor/Schreiberidentität. Nach Benutzerkonto partitioniert.
- **Projection:** Berechnet den sichtbaren Zustand aus Serverbasis plus noch nicht bestätigten lokalen Aktionen. Ein Pull darf keine wartenden Änderungen überschreiben.
- **SyncCoordinator:** Versandbereitschaft, Wiederholung, Anmeldung erforderlich, Abgleich und atomare Bestätigung. Mehrere Tabs koordinieren ihre gemeinsamen IndexedDB-Daten.
- **SearchWorker:** Vorbereitete Suchtexte, Trefferzeilen und Navigation; kennt keine Anmeldegeheimnisse.
- **ServiceWorker:** Nur öffentliche Anwendungsshell und statische Assets. Keine gemeinsam gecachten privaten API-Antworten.

### Modulares Backend in einem Prozess

- `auth`: Registrierung, Passwortprüfung, Sitzungen, Reset und Begrenzung von Anmeldeversuchen.
- `streams`: Streamauflistung und Berechtigungsprüfung; im MVP nur der eigene Standardstream.
- `entries`: Typ-/Text-/Statusvalidierung und unveränderliche Identität.
- `sync`: FIFO-Annahme, Transaktion, Wiederholungsschutz, Delta-/Snapshot-Lesen.
- `storage`: SQL-Repositories und Migrationen; kein direktes SQL aus HTTP-Handlern oder Fachfunktionen.
- `operations`: später implementierte Wartungsfunktionen für Reset, Sicherung, Wiederherstellung und Diagnose. Kein öffentliches Admin-Webinterface.
- `web`: Auslieferung des kompilierten Angular-Builds und öffentliche Health-/Readiness-Endpunkte ohne Inhaltsdaten.

Die Module sind Codegrenzen, keine Netzwerkdienste. Suchtexte, Passwörter, Eintragstexte und Cookies gehören nicht in Zugriffsprotokolle.

## 5. Datenmodell

Dies ist ein logischer Schemaentwurf, kein bereits ausführbares Migrationsskript. Tabellen-/Feldnamen dürfen bei der Umsetzung konsistent präzisiert werden; die Invarianten nicht.

| Entität | Wesentliche Informationen | Invarianten und Erweiterung |
|---|---|---|
| `users` | Zufällige stabile ID, Anzeigename/normalisierter Benutzername, Passwort-Hash, Authentifizierungsgeneration, Standardstream-ID | Normalisierter ASCII-Benutzername eindeutig; kein UNIQUE-Zwang „ein Benutzer = ein Stream“. |
| `sessions` | Hash eines zufälligen Sitzungstokens, Konto-ID, Authentifizierungsgeneration, letzter erfolgreicher Kontakt/Ablauf, Widerruf | Kein Klartexttoken in der DB; 90 Tage gleitend: `GET /v1/auth/session` und `GET /v1/streams` verlängern höchstens einmal je 24 Stunden Ablauf, Sitzungs- und CSRF-Cookie gemeinsam. Reset erhöht die Kontogeneration und entwertet alle bisherigen Sitzungen. |
| `streams` | Stabile ID, Ersteller, Revision, aktuelle geordnete Live-ID-Folge, Ordnungsrevision | Stream ist ein eigenständiges Objekt. Die Standardstream-Referenz begrenzt die Datenbeziehung nicht auf 1:1. |
| `stream_members` | Stream-ID, Benutzer-ID, Rolle | Eindeutiges Paar. Im MVP nur der Eigentümer; Zugriffe laufen bereits über diese Grenze. Keine Freigabe-/Einladungsoberfläche. Spätere Editor-/Leserechte benötigen keinen Wechsel der Eintragsidentitäten. |
| `entries` | ID, Stream-ID, Typ, ursprünglicher `createdAt`, Ersteller, Live-/Löschzustand, Text, optionaler Abhakstatus, letzte Änderungsrevision | Stream, Typ und Anlegezeitpunkt sind unveränderlich. Überschriften haben keinen Abhakstatus. Gelöschte IDs bleiben als kleine Tombstones erhalten. |
| `sync_writers` | Konto/Stream, zufällige Schreiber-ID, zuletzt angenommene Umschlagnummer, Payload-Digest, letzte Quittung/Revision | Kompakter permanenter Wiederholungsschutz pro Schreiber, nicht eine dauerhaft wachsende Zeile für jeden Haken. Sitzungsablauf löscht ihn nicht. |
| `schema_meta` | Schemaversion, Protokollversion, Synchronisierungsepoche | Wiederherstellung einer alten Datenbankhistorie benötigt eine neue Epoche; sonst könnten alte Cursor und Quittungen irreführend sein. |

### Anmeldung und künftige geteilte Streams

Registrierung legt Benutzer, privaten Standardstream und Eigentümer-Mitgliedschaft atomar an. Kein Zwischenzustand mit unvollständiger Zuordnung wird veröffentlicht. Jeder Lese-/Schreibzugriff prüft die Streammitgliedschaft; eine erratene Eintrags-ID ist keine Berechtigung.

Die Eigentümerrolle ist die einzige im MVP benutzbare Rolle. Sharing-API, Einladungen und Streamverwaltung werden nicht vorsorglich implementiert. Das Datenmodell hält die späteren Beziehungen jedoch offen.

### Text und künftige Bilder mit Captions

MVP-Typen sind `item` und `heading`. Text und Abhakstatus bilden für Listeneinträge gemeinsam den ersetzbaren Bearbeitungsstand. Ein späterer Typ `image` kann eine Caption und zugeordnete Medienreferenzen erhalten. Binärbilder sollen dann getrennt vom Text-/Sync-Kern gespeichert werden; ein Objektstore wird dafür jetzt nicht installiert.

Keine feste Annahme „jede zukünftige Nutzlast ist ausschließlich ein Textfeld“ in API- oder Persistenzabstraktionen. Die aktuelle Textpflicht und Typvalidierung gelten trotzdem strikt für die zwei MVP-Typen; Erweiterung per ausdrücklicher Migration/Protokollerweiterung statt beliebiger unvalidierter JSON-Payloads.

### Reihenfolge

Pro Stream wird eine geordnete Folge aller aktiven Eintrags-IDs gespeichert. Bei 10.000 UUIDs mit 36 Zeichen umfasst ein kompaktes JSON-Array im berechneten Beispiel **390.001 Bytes** ohne zusätzlichen Request-Umschlag. Dies ist eine Serialisierungsgröße, kein gemessener Netzwerk- oder Datenbankwert.

Die Folge ist für diesen Umfang einfacher als verteilte Positionsschlüssel. Sie wird bei manueller Umordnung atomar ersetzt; Erstellen/Löschen/Undo ändern nur die strukturell betroffenen IDs. Gewöhnliche Text-/Checkboxänderungen übertragen keine Reihenfolge. Jede aktive ID kommt genau einmal vor; Tombstones kommen nicht vor. Kein Kategorien-Fremdschlüssel, da Überschriften rein visuell sind.

## 6. Synchronisierung ohne Ereignishistorie

Die gewählten Konfliktregeln benötigen Endzustände, keine Wiedergabe aller Zwischenereignisse. Deshalb genügt zunächst **Current-State-Delta-Sync**:

1. Ein vollständig eingelesener, begrenzter, authentifizierter Umschlag wird in eine FIFO-Mutationswarteschlange aufgenommen. Dies ist die technische Definition des Servereingangs. Gleichzeitige Ankünfte erhalten eine eindeutige Reihenfolge.
2. Alle Befehle dieses Umschlags laufen in ihrer gespeicherten Reihenfolge in einer kurzen SQL-Transaktion.
3. Zustand, Streamrevision und Schreiberquittung werden zusammen festgeschrieben. Erfolg wird erst nach Commit bestätigt.
4. Ein Pull liest die aktuelle Revision und dazu passende geänderte Zeilen einschließlich Tombstones sowie gegebenenfalls die aktuelle Reihenfolge aus derselben konsistenten Lesetransaktion.
5. Der Browser installiert Serverbasis/Cursor und entfernt genau die bestätigten lokalen Absichten atomar. Neuere lokale Arbeit bleibt bestehen.

Änderungen an derselben Zeile zwischen zwei Pulls dürfen auf ihren letzten Zustand zusammenfallen. Ein Delta-Log ist daher keine Pflicht. Ein konsistenter vollständiger Live-Snapshot dient dem Erstladen, Wiederherstellung und nötigen Resync. Lange offline gebliebene Clients verlieren weder ihre Warteschlange noch ihren Wiederholungsschutz.

### Befehlsgruppen

| Befehl | Bedeutung |
|---|---|
| `CREATE` | Neue unbekannte Identität anlegen und unten anfügen. Bekannte IDs niemals als Upsert überschreiben oder wiederbeleben. |
| `PUT_CONTENT` | Den vollständigen Text-/Statusstand ersetzen, sofern der Eintrag derzeit lebt. Bei Tombstone bestätigter No-op; keine Wiederherstellung. |
| `DELETE_BATCH` | Existenz auf gelöscht setzen und betroffene IDs entfernen. |
| `SET_MANUAL_ORDER` | Nur aus einem abgeschlossenen Drag. Bekannte lebende IDs in empfangener Folge; andere inzwischen vorhandene aktive IDs hinten in ihrer bisherigen relativen Reihenfolge. |
| `RESTORE_BATCH` | Ausdrückliches Undo mit ursprünglichen Identitäten, Anlegezeitpunkten und erfasstem Inhalt. Darf eine fremde Löschung aufheben; ein später am Server eintreffendes echtes Löschen darf erneut löschen. |

Erstellen und danach manuell verschieben bleibt in dieser Reihenfolge in der Warteschlange. Ein späterer Create-ACK hängt den Eintrag nicht nochmals unten an. Ein Retry einer bereits verarbeiteten Löschung ist keine neue Löschung und darf ein zwischenzeitliches fremdes Undo nicht aufheben.

### Warum minimale permanente Metadaten?

Ein zeitlich ablaufender Duplikatcache wäre bei unbefristet offline möglichen Geräten falsch. Statt vollständiger Operationshistorie bleiben kleine Eintragsidentitäten/Tombstones und ein Fortschrittsstand je Schreiber bestehen. Gelöschter Text kann entfernt werden; das restaurierende Gerät hält die für sein bereits ausgeführtes Undo benötigte Nutzlast dauerhaft in der lokalen Warteschlange.

Die konkrete Fortschrittsregel, Fehlerpfade, Mehrtabellenkoordination und Undo-Platzierung stehen in `SYNC-PROTOCOL.md`. Ein normales altes Edit darf nach einer bewussten Wiederherstellung den nun wieder lebenden Inhalt gemäß Last-arrival ändern; es hat den Eintrag nicht selbst wiederbelebt. Eine zusätzliche Lebenszykluskonfliktregel wäre eine nicht vereinbarte Produktänderung.

## 7. Offline-Transaktionen und Undo

Eine lokale Aktion gilt erst nach Abschluss ihrer IndexedDB-Transaktion als lokal gespeichert. Änderungen und ihre replayfähige Absicht werden gemeinsam gesichert; nicht erst beim Netzwerkversand. Ein Quoten-/Schreibfehler wird sichtbar und darf nicht als erfolgreiches Speichern dargestellt werden.

Undo-Löschungen werden sofort als **gehaltene Löschabsicht** mit kompletter erfasster Nutzlast, Eigentümer-Tab, Referenzreihenfolge und Deadline gespeichert. Sie haben noch keine Versandnummer und blockieren keine unabhängigen Änderungen. Die Oberfläche blendet sie aus, der Server erfährt während des aktiven Fensters nichts davon.

- Weiteres Löschen im Fenster: Batch erweitern, Deadline neu starten.
- Undo: atomar gehaltene Löschung abbrechen **und ausdrückliches Restore vormerken**, auch wenn die eigene Löschung nie gesendet wurde. Sonst würde fremdes Löschen nicht korrekt aufgehoben.
- Ablauf/Hintergrundwechsel: Batch unwiderruflich zur Übertragung freigeben und sofort versuchen zu senden.
- Harter Abbruch: gehaltene Absicht ist bereits dauerhaft vorhanden. Beim Erkennen des verwaisten Besitzer-Tabs freigeben, kein neues altes Undo-Fenster öffnen.

Bei unveränderter Umgebung stellt Undo die ursprünglichen Positionen wieder her. Bei verändertem Überlebenden-Verlauf darf der Batch als Block unten angefügt werden; andere Einträge werden nicht pauschal umgeordnet. Das nutzt den ausdrücklich eingeräumten Umsetzungsspielraum, statt eine Nachbarhistorie aufzubauen.

### Browsergrenzen

IndexedDB und eine Anfrage nach persistentem Speicher werden genutzt; Browserquoten und Speicherbereinigung bleiben Plattformgrenzen. Die Anwendung führt keine Altersbereinigung lokaler Daten durch. Ein Browserdaten-Löschen, Deinstallieren oder Geräteverlust wird nicht durch eine magisch garantierte Web-Outbox verhindert.[12] Der echte Telefonversuch ist Pflicht, insbesondere Wiederöffnen nach hartem Beenden und noch nicht synchronisierte Daten.

Service-Worker-Updates dürfen lokale Warteschlangen nicht löschen oder stillschweigend in ein neues Format umdeuten. Umschläge und lokale Schemata werden versioniert; Migrationen werden unterbrochen/retryfähig getestet. Keine Aktivierung einer neuen Runtime über einen alten laufenden Bundle-Zustand ohne kontrollierten Neustart. Unbefristete Offline-Aufbewahrung ist eine Pflicht zur migrierbaren Datenhaltung, nicht eine Zusage, jeden historischen API-Client unverändert unbegrenzt zu bedienen.

## 8. Suche und Darstellung bei 10.000 Einträgen

Die vollständige lokale Liste bleibt die Suchgrundlage. Suchtexte werden beim Laden bzw. Ändern einmal normalisiert und im Worker gehalten. Eine Eingabe startet eine Suche mit monotoner Abfragenummer; veraltete Antworten werden verworfen. Gesucht wird ein case-insensitiver zusammenhängender Teiltext, kein fuzzy oder tokenweiser Suchlauf.

Treffernavigation arbeitet über passende Eintrags-IDs. Hervorhebungen werden nur für aktuell dargestellte Zeilen berechnet/gerendert; die Suche filtert oder sortiert den Stream nicht. Kein langes Debounce darf das 100-ms-Ziel künstlich umgehen. Die endgültige Messung umfasst Eingabe bis sichtbare Aktualisierung sowie Navigation entsprechend PERF-01.

**Darstellungsentscheidung:** Fensterung der Liste mit variablen Zeilenhöhen, stabilen Eintrags-IDs, Höhenmessung/-cache und Erhalt eines sichtbaren Scroll-Ankers. Lange mehrzeilige Texte bleiben darstellbar. Die standardmäßige feste `itemSize` genügt dafür nicht; die offizielle CDK-Beschreibung kennzeichnet die Autosize-Strategie weiterhin als nicht produktionsreif und erlaubt eigene `VirtualScrollStrategy`-Implementierungen.[16]

Eine eigene begrenzte Strategie auf CDK-Basis ist daher der Entwurfsweg, nicht die Abhängigkeit von experimentellem Autosize. Drag arbeitet auf dem vollständigen ID-Modell, nicht nur auf vorhandenen DOM-Knoten; Auswahl und Zielindex dürfen außerhalb des aktuell gerenderten Ausschnitts liegen. Papierkorb und Autoscroll erhalten eigene überprüfbare Eingabezustände. Die virtuelle Darstellung darf den im Mock bestätigten sichtbaren Stream nicht in eine Suchergebnisliste verwandeln.

**Risiko/Gate:** Variable Höhe, Mehrfach-Drag, Fokusführung, Sprung zum Treffer und Scroll-Anker müssen gemeinsam in einem isolierten Frontendnachweis geprüft werden. Das ist der größte UI-Integrationsaufwand. Die 95%-/100-ms-Grenze ist noch nicht nachgewiesen. Ein Fehlschlag führt zunächst zu Strategieoptimierung; eine Verkürzung oder Einklappung langer Inhalte erfolgt nicht eigenmächtig als Kompromiss.

## 9. Anmeldung und Sicherheit

- Opaque zufällige Sitzungstokens in `Secure`, `HttpOnly`, `SameSite=Strict`-Cookies; Cookiebindung an die eine Origin und keine Tokens in localStorage/IndexedDB. Der Server speichert nur deren Hash.
- Zusätzlicher CSRF-Schutz für schreibende Requests, Origin-Prüfung und keine wildcard-CORS-Freigabe. SameSite allein wird nicht als vollständiger Schutz behandelt.[15]
- Passwort-Hashverfahren **Argon2id**. Ressourcenparameter und begrenzte gleichzeitige Hashberechnungen werden auf dem Zielsystem gemessen; OWASP nennt Mindestparameter, die nicht unterschritten werden sollen.[14] Kein Hashen in einer bereits gehaltenen SQLite-Schreibtransaktion.
- Rate Limits für Login/Registrierung mit konservativer, konfigurierbarer Grenze; keine permanenten Kontosperren als unbeabsichtigte DoS-Funktion. Korrektes `trustProxy` nur für tatsächlich erlaubte Proxy-Hops.
- Erfolgreicher Serverkontakt verlängert die Sitzung gemäß AUTH-04. Passwort-Reset erhöht die Authentifizierungsgeneration; schreibende Transaktionen prüfen diese nochmals innerhalb ihrer Transaktion, nicht nur vor einem asynchronen Vorlauf.
- Nach Sitzungsablauf oder Reset bleibt die lokale Arbeit erhalten. Reauthentifizierung muss zur **gleichen stabilen Konto-ID** gehören; keine Übertragung eines alten lokalen Streams auf ein anderes angemeldetes Konto.
- Logout stoppt neue lokale Aktionen/Versand, fragt gegebenenfalls nach und verwirft bei Bestätigung die Kontopartition, Suchdaten und wartende Absichten. Kontogenerationsprüfung verhindert, dass verspätete Antworten oder ein später wieder aktivierter Tab diese Daten zurückschreiben.
- Bereits beim Server eingegangene Requests können durch Offline-Abmelden nicht rückwirkend zurückgeholt werden. Die zugesagte lokale Verwerfung gilt für noch nicht versandte Absichten; unsichere bereits versandte Requests werden nicht als sicher zurückgenommen dargestellt. Ein stärkeres rückwirkendes Versprechen wäre eine neue, technisch problematische Anforderung.
- Alle Nutzereingaben sind Text, kein vertrauenswürdiges HTML. Suchmarkierungen und spätere Captions werden ohne injizierbares Markup gerendert.

## 10. Betrieb und Deployment

### Verifizierte Referenz, nicht Vermutung

Die Arbeitskopie der Certificate Platform steht auf `d5f89c04b75cfe35e38bcc121b9bdb317e8df79a`; aktuelles remote `main` wurde dagegen als `e901ee5b485493bc5e2f04fdfe9e2998a2da7a06` bestätigt. Dessen Workflow, Compose und Sync-Backend wurden aus diesem exakten Git-Objekt gelesen. Dort existiert inzwischen persistenter **globaler JSON-Sync ohne Benutzerkonzept**. Er wird ausdrücklich nicht für Dream Stream übernommen.

Wiederverwendet wird das Delivery-Muster: geprüfter PR → geschütztes `main` → ARM64-Build und Tests → private GHCR-Digests → geprüfter Manifestwechsel auf `deploy` → Portainer-Polling. Aktuell remote `deploy` war `2a8474996fbc59dc43a851d6e5912b63f6c89c52`; das ist kein Nachweis des auf dem Pi laufenden Standes. Die detaillierte Quellen-/Driftprüfung steht in `research/INFRASTRUCTURE-REVIEW.md`.

### Gewähltes Zielbild

- Ein eigener Stack mit eigenem Image, internem Netzwerk und eigenem Datenvolume. Keine Wiederverwendung von Immich-/Certificate-/Hermes-Daten oder deren Ports.
- Eine Appinstanz liefert Frontend und API aus und schreibt ihre SQLite-Datei. Keine öffentliche Datenbank oder zweite Backendreplik.
- Nur der lokale TLS-Proxy erhält Zugriff auf den App-Upstream. Private DNS-Auflösung und Listener/Routing begrenzen den Zugang auf das private Netz; nicht nur eine Frontend-Option. Der öffentliche Cloudflare-Tunnel wird nicht auf diesen Dienst geroutet. VPN-Einrichtung und -Abnahme sind nach MVP. Loopback am Host ist nicht automatisch von einem Proxycontainer erreichbar.
- Unprivilegierter Benutzer, schreibgeschütztes Root-Dateisystem, keine Capabilities, `no-new-privileges`, begrenzte temporäre Verzeichnisse und Logs. Nur der eigene persistente Datenbereich ist schreibbar.
- SQLite-Datei samt WAL/SHM auf nachgewiesen lokalem SSD-Speicher. Kein NFS-/NAS-Live-Datenbankpfad.[6] Ein dediziertes benanntes Docker-Volume ist bevorzugt, wenn SSD-Docker-Dataroot und Mount-Reihenfolge bestätigt sind.
- Vorläufiges Testbudget der App: 512 MiB RAM, 1 CPU, 128 PIDs. Dies sind Startwerte für den Zieltest, keine Messung oder Zusage freier Hostkapazität. Proxybudget separat, falls ein neuer Proxy nötig wird. Anpassungen nach Messung, nicht ungeprüfte Übernahme der 128-MiB-Static-App-Werte.
- Dokumentiert ist ein Pi 5 mit 8 GB und USB-SSD. Aktuelle freie Ressourcen wurden nicht auf dem Host gemessen; der aarch64-Arbeitscontainer ist nicht der Host.

### CI/CD-Grenzen

npm-Workspaces ohne zusätzlichen Monorepo-Orchestrator: später `apps/web`, `apps/api`, `packages/contracts` und gegebenenfalls ein kleines plattformneutrales Domainpaket. Diese Verzeichnisse werden durch diesen Entwurf noch nicht angelegt.

CI installiert reproduzierbar, prüft Format/Typen/Tests, baut den Angular-Produktionsbuild und das ARM64-Image, testet dessen native Datenbank-/Hashabhängigkeiten sowie den gehärteten Container und veröffentlicht erst anschließend. Actions werden per vollständigem Commit gepinnt. Validierungsjobs erhalten nur Lesezugriff; der freigegebene Publish-/Deploy-Manifestjob nur die benötigten Repository-/Package-Rechte.

Falls ein eigener Caddy-Proxy benötigt wird, wird dessen passendes DNS-Anbietermodul reproduzierbar eingebaut; auch dieses ARM64-Proxyimage und sein Zertifikatsdatenvolume werden geprüft und gepinnt. In diesem Fall werden App- und Proxy-Digest gemeinsam im Deploymentmanifest aktualisiert. Ein bereits geeigneter externer privater Proxy benötigt kein zweites Dream-Stream-Proxyimage.

Der geprüfte Digest, nicht ein veränderlicher `stable`-Tag, steht im Portainer-Manifest. Kein CI-SSH, kein Host-Docker-Socket im Worker und kein autonom ausgelöstes Hostdeployment. Das Repository ist derzeit privat und leer; `viewerPermission=ADMIN` wurde lesend bestätigt. Daraus wird keine Produktions-/Portainer-/DNS-Berechtigung abgeleitet.

### Migration und Rollback

SQL-Migrationen sind versioniert, transaktional und vor Readiness abgeschlossen. Unverträgliches Schema führt zu einem klaren Startfehler, nicht zu einem API-Prozess mit teilweise migrierter Datenbank. Beim Start und bei Wartung darf genau eine Instanz migrieren.

Zunächst additive, rückwärtskompatible Migrationen bevorzugen. Vor inkompatiblen Änderungen ist eine manuelle konsistente Sicherung und ausdrücklich geplante Wiederherstellung nötig. Ein alter Image-Digest allein stellt weder ein früheres Schema noch frühere Daten wieder her. Portainer-Healthchecks sind keine garantierte automatische Rollback-Steuerung.

## 11. Backup und Wiederherstellung

Ausgangspunkt ist eine Datenbank-konsistente Sicherung über die SQLite-Backup-API, nicht das Kopieren nur einer laufenden `.sqlite`-Datei ohne WAL-Beachtung.[7]

Die spätere Wartungsfunktion erzeugt kollisionssichere, nicht überschreibende Sicherungen in einem freigegebenen Ziel. Eine geschriebene Teildatei wird erst nach erfolgreicher Sicherung und Integritätsprüfung als fertiges Backup sichtbar. Keine automatische Aufbewahrungsfrist oder Bereinigung. Ein NAS-Ziel ist noch nicht freigegeben oder im Worker automatisch verfügbar.

Wiederherstellung wird in einem getrennten Teststack praktisch geübt. Sie umfasst Konten, Mitgliedschaften, Sessions-/Resetregeln, Einträge, Reihenfolge, Zeitstempel, Tombstones und Wiederholungsschutz. Vor Bedienung eines wiederhergestellten älteren Datenbestands wird eine neue Sync-Epoche vergeben. Clients führen dann einen kontrollierten Vollabgleich durch und behalten ihre noch unbestätigten Absichten; sie setzen keine alten Cursor blind fort.

Bereits bestätigte Änderungen nach dem gewählten Backupzeitpunkt können bei Verlust der Serverdaten verloren sein. Eine manuelle Sicherung ist kein Zero-RPO-System; der Entwurf behauptet keine automatische Rekonstruktion bereits bestätigter verlorener Daten aus jedem Browsercache.

Diese Beschreibung ist ein Betriebsentwurf, **keine bereits ausführbare Sicherungsanleitung und kein bestandener Restoretest**. Die fertige Anleitung gehört nach Implementierung in denselben eigenen Notion-Projektabschnitt.

## 12. Entscheidungsregister

| ID | Entscheidung | Status / verworfene Mehrkomplexität |
|---|---|---|
| ADR-01 | Ein modularer Node-/Fastify-Prozess mit statischem Angular-Build | Entschieden im Entwurf; keine Microservices und kein SSR. |
| ADR-02 | SQLite/WAL auf lokalem SSD-Speicher | Entschieden, Host-/Imageprüfung ausstehend; kein zusätzlicher PostgreSQL-Dienst im MVP. |
| ADR-03 | Stream und Mitgliedschaft als eigene Entitäten | Entschieden; spätere Mehrfach-/Sharing-Funktionen ohne 1:1-Sackgasse, keine vorgezogene Sharing-API. |
| ADR-04 | Getrennte Inhalts-, Existenz- und Ordnungsbefehle | Entschieden; kein pauschales Hochladen des ganzen lokalen Streams. |
| ADR-05 | Current-State-Deltas mit Revisionen | Entschieden; keine vollständige Ereignis- oder Nachbarhistorie. |
| ADR-06 | Permanente minimale Tombstones und Schreiber-Watermarks | Entschieden; kein zeitlich ablaufender Retryschutz. |
| ADR-07 | Durable lokale Absichten und immutable Versandumschläge | Entschieden; kein Verlustschutz erst beim Netzwerkversand. |
| ADR-08 | Gehaltene Löschung getrennt von versandfertiger Queue, Undo als ausdrückliches Restore | Entschieden; unabhängige Änderungen werden nicht fünf Sekunden blockiert. |
| ADR-09 | Einsekündiges aktives Polling und sofortiger Upload | Entschieden; fünf Sekunden für sichtbare, aktive Ansichten im Heimnetz praktisch prüfen. Kein Hintergrundsync im MVP. |
| ADR-10 | Eine stabile private HTTPS-Origin für PWA und API | Zugangspolitik entschieden: privat im Heimnetz, VPN später erlaubt. Lokales TLS mit DNS-01 geplant; konkreter Bootstrap und nötige DNS-Freigabe vor Einrichtung offen. |
| ADR-11 | Lokale Worker-Suche und variable Listenfensterung | Entschieden als Ansatz; Integration und echte 100-ms-Messung ausstehend. |
| ADR-12 | Cookie-Sessions, Argon2id, CSRF-/Origin-Schutz und serverseitige Autorisierung | Entschieden; konkrete Parameter/ARM64-Bibliothek bei Umsetzung validieren. |
| ADR-13 | Ein digestgepinntes ARM64-Appimage per bestehendem GitOps-Muster | Entschieden; Bootstrap-/Registry-/Portainerrechte nicht vorausgesetzt. |
| ADR-14 | Manuelle konsistente Backups, getesteter Restore mit neuer Sync-Epoche | Entschieden; keine automatische Bereinigung, kein Rückwärtsmigrationsversprechen durch Image-Rollback. |

## 13. Rückverfolgbarkeit und nächste Freigabegates

| Spezifikationsbereich | Architekturabschnitt / späterer Nachweis |
|---|---|
| STR, TXT, ADD, EDIT, DONE, SEL, MOVE, DATE | Abschnitte 4/5/7/8; Mock-V3-Abgleich und AC-01 bis AC-12, AC-19, AC-30, AC-33/34. |
| FIND, PERF | Abschnitt 8; AC-17/18/25 auf dem echten Galaxy S25. |
| AUTH, DER | Abschnitte 5/7/9; AC-20/21/22/24/33/38/39/41. |
| DEL, OFF, SYNC, CON | Abschnitte 6/7 und Sync-Protokoll; AC-13 bis AC-16, AC-20/21/23/26/27/28/34/35/36/37/40. |
| OPS, CAP | Abschnitte 10/11; AC-29/31/32/42. |
| Spätere mehrere/geteilte Streams und Bilder mit Captions | Abschnitt 5; Schema-/API-Review, keine MVP-Funktionsabnahme. |

**Vor einer Implementierungsfreigabe:** Die bestätigten C1/C2-Regeln zugrunde legen, Architektur gegen Spezifikation prüfen und vertikale Umsetzungsschritte ableiten. Vor dem Infrastrukturbootstrap konkreten privaten TLS-/DNS-Weg und gegebenenfalls eng begrenzte DNS-Berechtigung mit Nils freigeben; aus dem Entwurf folgt keine Infrastruktur-Schreibfreigabe. Keine Framework-Installation oder Appimplementierung wurde durch das Erstellen dieses Dokuments ausgeführt.

**Vor Produktionsbetrieb:** aktuelle Host-/Volume-/Berechtigungsprüfung, exakter ARM64-Containerlauf, Datenbank-/Migrations-/Restoretests und echte Geräteabnahme. Ein Architekturreview ersetzt diese Nachweise nicht.

## Sources

Die folgenden externen Quellen belegen Technologieeigenschaften und Plattformgrenzen. Technologiewahl, Protokoll und Zielbudgets sind eigene Entwurfsentscheidungen; Produktverhalten stammt aus der lokalen Spezifikation. Quellen-IDs werden im maschinenlesbaren `research/sources-ledger.json` geführt. Interne Infrastrukturbelege: `research/INFRASTRUCTURE-REVIEW.md`; unabhängiges Protokollreview: `research/SYNC-REVIEW.md`. Die nummerierte Quellenliste ist aus dem Ledger erzeugt:

```text
[1] https://angular.dev/reference/versions — Angular compatibility
[2] https://angular.dev/reference/releases — Angular support
[3] https://raw.githubusercontent.com/nodejs/Release/main/schedule.json — Node release schedule
[4] https://fastify.dev/docs/latest/Reference/LTS — Fastify LTS
[5] https://www.sqlite.org/whentouse.html — SQLite suitable uses
[6] https://www.sqlite.org/wal.html — SQLite WAL
[7] https://www.sqlite.org/backup.html — SQLite backup API
[8] https://github.com/WiseLibs/better-sqlite3/releases — better-sqlite3 releases
[9] https://dexie.org/docs/Dexie.js — Dexie IndexedDB
[10] https://angular.dev/ecosystem/service-workers — Angular service worker
[11] https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable — PWA installability
[12] https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria — Storage quotas and eviction
[13] https://developer.chrome.com/docs/web-platform/page-lifecycle-api — Page lifecycle
[14] https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html — OWASP password storage
[15] https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html — OWASP CSRF
[16] https://raw.githubusercontent.com/angular/components/main/src/cdk/scrolling/scrolling.md — Angular CDK scrolling upstream
[17] https://letsencrypt.org/docs/challenge-types — Let’s Encrypt DNS-01 challenge
[18] https://caddyserver.com/docs/automatic-https — Caddy automatic HTTPS and DNS challenge
```
