# Dream Stream – Synchronisierungsprotokoll

**Version:** 0.2 · **Stand:** 23. Oktober 2026 (UTC)  
**Status:** Technischer Entwurf zur Spezifikation v1.3 und zum Architekturentwurf 0.2. Keine implementierte API und keine ausgeführten Anwendungstests. Bezeichner und Routen sind Entwurfsverträge, keine bereits verfügbaren Befehle.

## 1. Ziele und Abgrenzung

Das Protokoll erfüllt die gewählten Last-arrival-Regeln mit einem autoritativen Server und dauerhaftem lokalen Arbeitsstand. Es verwendet keine verteilte Konfliktauflösung und verlangt keine lückenlose Ereignishistorie. Die Inhalte, die Existenz von Einträgen und die Streamreihenfolge sind getrennte fachliche Register.

Die fünfsekündige Sichtbarkeitsgrenze gilt nach bestätigtem C1 für sichtbare, aktive Ansichten im Heimnetz/WLAN. Hintergrundbetrieb ist vorerst nicht nötig; beim Wiederaktivieren wird sofort abgeglichen, sofern der private Server erreichbar ist. Der bestmögliche Übertragungsversuch beim Hintergrundwechsel bleibt erhalten. C2 ist fachlich geklärt: kein öffentlicher Cloudflare-Syncweg, VPN erlaubt, aber außerhalb der MVP-Einrichtung/-Abnahme. Privates HTTPS bleibt technische Bootstrapvoraussetzung. Die folgenden Konfliktregeln bleiben unverändert.

## 2. Invarianten

1. `entryId`, `streamId`, Typ und ursprünglicher Anlegezeitpunkt sind unveränderlich. IDs werden vor der Offline-Anlage zufällig erzeugt; Text und Gerätezeit erzeugen keine Identität.
2. Jeder Zugriff prüft Konto, Streamberechtigung und zugehörige Eintrags-IDs. Eine Schreiber-ID ist kein Authentifizierungsnachweis.
3. Ein Inhaltsbefehl ersetzt bei Listeneinträgen Text **und** Abhakstatus gemeinsam. Kein Checkbox-Toggle auf dem Server, kein feldweises Zusammenführen.
4. Ein gewöhnlicher Inhaltsbefehl und eine Ordnungs-ID machen einen gelöschten Eintrag nie lebendig. Nur erstmaliges Create einer unbekannten Identität oder ausdrückliches Restore begründet Existenz.
5. Die Streamreihenfolge enthält jede aktive Identität genau einmal und keine Tombstones. Abwesenheit in einer empfangenen Reihenfolge bedeutet nicht Löschen.
6. Eine Wiederholung hat keine neue fachliche Wirkung. Insbesondere darf ein Retry einer alten Löschung ein inzwischen wirksames Undo nicht nochmals aufheben.
7. Lokale Absicht und für Replay nötige Nutzlast werden gespeichert, bevor die UI „lokal gespeichert“ bestätigt. Netzwerkversand ist kein lokaler Persistenzmechanismus.
8. Wartende lokale Arbeit, minimaler Wiederholungsschutz und gelöschte Identitäten verfallen nicht altersbedingt.
9. Serverbasis und noch nicht bestätigte lokale Absicht bleiben getrennt. Ein Pull/Snapshot darf die Warteschlange nicht leeren.
10. Zustandsübernahme, Cursorfortschritt und das Entfernen genau bestätigter Absichten werden lokal atomar erledigt; verspätete Antworten dürfen keinen neueren Zustand zurücksetzen.

## 3. Logischer Request-Vertrag

Eine versandfertige Einheit heißt **Umschlag**. Pro Konto/Stream/lokaler Browserpartition gibt es einen zufälligen `writerOrigin` und eine fortlaufende Umschlagnummer. Sitzungswechsel und Passwort-Reset ersetzen diese Schreiberhistorie nicht.

Vorgesehene Umschlagfelder:

| Feld | Zweck |
|---|---|
| `protocolVersion` | Explizite Version der Wire-Schemata. |
| `serverEpoch` | Zu welcher Serverhistorie der Client synchronisiert. |
| `streamId` | Zielstream; serverseitig autorisiert. |
| `writerOrigin` | Persistente zufällige Schreiberidentität dieser lokalen Kontopartition. |
| `envelopeNumber` | Lückenloser Fortschritt dieses Schreibers. |
| `commands` | Geordnete Liste vollständig eingefrorener Befehle. |

Zähler werden verlustfrei übertragen, etwa als dezimale Strings statt unbeschränkt wachsende JavaScript-Number-Werte. Die serialisierte Version eines gesendeten Umschlags bleibt unverändert; ein späterer Retry übernimmt nicht stillschweigend neue Inhalte aus dem UI oder einem Pull.

Vorgesehene HTTP-Verantwortlichkeiten: Registrierung/Anmeldung/Abmeldung, Streamauflistung, authentifiziertes Senden eines Umschlags und Lesen von Delta/Snapshot. Ein separater öffentlicher Schreibendpunkt mit pauschalem „ersetze meinen ganzen Stream“ wird nicht angeboten.

## 4. Servereingang, Commit und Quittung

### 4.1 Annahmereihenfolge

Der Server liest den Request vollständig ein, prüft Größe, Authentifizierung und Schema und reiht den gültigen Umschlag in eine FIFO-Mutationswarteschlange ein. Diese Annahme ist die technische Bedeutung des Servereingangs. Clientzeit, Request-Startzeit, UUID-Sortierung oder Abschluss eines späteren Hintergrundjobs sind keine Konfliktuhren.

Die eine Backendinstanz führt Umschläge in dieser Reihenfolge aus. Befehle innerhalb eines Umschlags laufen in ihrer gespeicherten Reihenfolge. Eine weitere unabhängige Writerinstanz ist ohne einen neuen gemeinsamen Serialisierungsentwurf nicht zulässig.

### 4.2 Transaktion und Wiederholungsschutz

Für den gespeicherten höchsten Fortschritt `h` eines Schreibers und die empfangene Nummer `n`:

| Fall | Verhalten |
|---|---|
| `n = h + 1` | Befehle anwenden; Zustand, Revision, Watermark, Digest und Quittung gemeinsam committen. |
| `n = h` | Nur bei passendem Payload-Digest dieselbe Quittung zurückgeben; nicht erneut anwenden. |
| `n < h` | Bereits verarbeitet; keine erneute Wirkung. Bei ungewöhnlichem Clientzustand aktuellen autoritativen Stand abrufen. |
| `n > h + 1` | Protokolllücke; keine Ausführung und keine heimlich übersprungenen Befehle. |

Vor Anwendung werden Sitzungs-/Authentifizierungsgeneration und Streamberechtigung innerhalb der schreibenden Transaktion nochmals geprüft. Ein zuvor ausgeführter Passwort-Reset darf nicht durch eine alte asynchrone Vorprüfung umgangen werden.

Ein fehlerhafter Umschlag wird ohne Fortschritt zurückgerollt. Erwartete fachliche No-ops, etwa ein gewöhnliches Edit auf einem Tombstone, sind dagegen reguläre Ergebnisse und dürfen bestätigt werden. Kollisionen/Protokollfehler werden sichtbar; die lokale Nutzlast wird nicht automatisch gelöscht, nur um die Queue weiterlaufen zu lassen.

Erst nach erfolgreichem Commit wird Erfolg quittiert. Geht die Antwort verloren, bleibt der bereits gespeicherte Umschlag wiederholbar. Ein unbestätigter, vor Commit abgestürzter Versuch besitzt noch keinen garantierten dauerhaften Annahmeplatz; sein späterer Retry kann entsprechend später wirksam werden.

### 4.3 Warum nicht jede Operation ewig speichern?

Eine begrenzte TTL für Wiederholungsschutz verletzt unbefristetes Offline-Replay. Eine permanente Quittungszeile pro Haken wäre korrekt, aber unnötig groß. Ein kompakter Watermark mit letzter Quittung pro Schreiber genügt, weil Nummern lückenlos sind und **genau ein unveränderlicher ausstehender Umschlag** gemeinsam verwaltet wird. Dieser darf mehrfach gleichzeitig übertragen werden, aber es werden nie zwei verschiedene Payloads für dieselbe Nummer erzeugt.

Keine neue Umschlagnummer wird zur Übertragung bereitgestellt, bevor die vorherige bestätigt und lokal sauber übernommen ist. Weitere UI-Aktionen können währenddessen bereits dauerhaft als Absichten gesammelt werden.

## 5. Befehlssemantik

### CREATE

Enthält ID, Stream, Typ, ursprünglichen Geräte-Anlegezeitpunkt und anfänglichen Text-/Statusstand. Eine unbekannte Identität wird angelegt und unten angefügt; mehrere Creates behalten die gespeicherte lokale Reihenfolge.

Ist eine Identität bereits bekannt und ihre unveränderliche Zuordnung passt, erfolgt ein bestätigter Existing-ID-No-op. Create darf weder neueren Inhalt überschreiben noch einen Tombstone wiederbeleben. Widersprüchliche unveränderliche Metadaten sind ein Fehler, keine Umdeutung der bestehenden Identität.

### PUT_CONTENT

Enthält den vollständigen eingefrorenen Text-/Abhakstand des Eintrags; bei Überschriften nur Text. Ist der Eintrag aktiv, wird dieser Stand vollständig ersetzt. Ist er gelöscht, bleibt er gelöscht. Bei jeder Übertragung gilt derselbe erfasste Stand – kein neues Zusammenführen mit einer inzwischen entfernten Checkbox oder neuem Servertext.

Nach einem ausdrücklichen Restore kann ein später eintreffender gewöhnlicher Stand den nun aktiven Inhalt wieder ändern. Er hat den Eintrag nicht selbst wiederbelebt. Eine zusätzliche Regel, die sämtliche Bearbeitungen aus einer früheren Lebensphase sperrt, ist nicht vereinbart.

### DELETE_BATCH

Setzt die betroffenen bekannten Identitäten auf gelöscht und entfernt sie aus der aktiven Reihenfolge. Text-/Statusnutzlast kann serverseitig entfernt werden. Stabile Identität, Typ, Stream und Anlegezeitpunkt bleiben im Tombstone erhalten.

Ein wirklich neuer Löschbefehl ist eine neue Existenzaktion. Ein wiederholter bereits bestätigter Umschlag dagegen nicht. Unbekannte IDs werden nicht als frei erfundene neue Einträge materialisiert; die abhängige Anlage muss vorher verarbeitet sein.

### SET_MANUAL_ORDER

Enthält die bei abgeschlossenem Drag erfasste eindeutige ID-Folge. Sie wird nicht beim Versand aus einer späteren frischen Serverliste neu berechnet.

Mit `C` als aktueller aktiver Serverreihenfolge und `S` als empfangener Folge:

- `K` ist `S`, gefiltert auf derzeit aktive IDs dieses autorisierten Streams.
- Neue Reihenfolge: `K`, gefolgt von den IDs aus `C`, die nicht in `K` vorkommen, in ihrer bisherigen relativen Reihenfolge.

Nur eine manuelle Umordnung erzeugt diesen Befehl. Er enthält keine neuen Inhalte und keine Löschanweisung. Ein Offline-Create bleibt vor seinem späteren manuellen Order-Befehl. Ein später eintreffender Create-ACK hängt eine bereits manuell platzierte Identität nicht erneut unten an.

Gehaltene Undo-Löschungen sind zunächst nur ausgeblendete lokale Absichten. Ihre Ghost-Slots müssen beim Erzeugen einer Vollreihenfolge berücksichtigt werden, damit bloßes temporäres Ausblenden nicht als Löschung oder ungewolltes Entfernen aus dem bekannten Bestand übertragen wird.

### RESTORE_BATCH

Enthält die erfassten vollständigen Nutzlasten, ursprüngliche Identitäten, Batchreihenfolge und eine bedingte Platzierungsreferenz. Verbliebene serverseitige Identitätsdaten prüfen Typ/Stream/Anlegezeitpunkt; Restore erfindet keine neue Identität. Offline neue Einträge benötigen zuerst ihr Create.

Restore macht die Identitäten aktiv und setzt die erfassten Inhalte gemeinsam wieder ein, auch wenn Teile auf dem Server schon aktiv sind. Es ist eine bewusste Existenzaktion. Zwischen echtem Löschen und ausdrücklichem Restore gewinnt der zuletzt angenommene Befehl; Wiederholungen erhalten keine neue Annahmeposition.

Der Befehl ist keine zusätzliche Papierkorbfunktion. Der UI-Zugang ist nur das zulässige lokale Undo. Ein berechtigter manipulierter Client könnte ebenso absichtlich neue Edit-/Restore-Requests bauen; Autorisierung und unveränderliche Identitätsprüfung sind die Sicherheitsgrenze, nicht die Behauptung, der Server könne Monate später eine unzuverlässige Geräteuhr als beweiskräftigen Fünf-Sekunden-Timer prüfen.

## 6. Einfache robuste Undo-Platzierung

Eine gehaltene Löschung bewahrt dauerhaft die Referenzreihenfolge einschließlich Ghost-Slots und die ursprüngliche relative Reihenfolge aller Batch-IDs. Normales Undo soll auch nicht benachbarte gelöschte Einträge wieder exakt an ihre bisherigen Stellen bringen.

Beim Restore:

1. Batch-IDs aus der aktuellen Serverfolge entfernen; das ergibt die aktuelle Überlebendenfolge.
2. Die gespeicherte Referenz auf noch aktive Nicht-Batch-IDs und wiederherzustellende Batch-IDs reduzieren. Jede Batch-ID muss dort genau einmal vorkommen.
3. Stimmt deren Nicht-Batch-Folge mit der vollständigen aktuellen Überlebendenfolge überein, werden die Ghost-Slots wieder eingesetzt.
4. Andernfalls: aktuelle Überlebendenfolge beibehalten und den gesamten wiederhergestellten Batch als Block unten anfügen.

Das verschiebt im Konfliktfall nur den wiederhergestellten Batch, erhält dessen relative Reihenfolge und verliert weder fremde Ergänzungen noch fremde Reihenfolgeänderungen. Auch schon serverseitig aktive Batch-IDs werden als Teil desselben Batches behandelt; sonst könnte die vereinbarte relative Batchreihenfolge verloren gehen. Keine permanente Nachbarhistorie und keine Listen-CRDT nötig.

## 7. Lokaler Speicher und Projektion

### Datengruppen

- Letzte autoritative Serverbasis und Cursor/Epoche.
- Noch nicht bestätigte unveränderliche UI-Absichten mit eigener lokaler Reihenfolge.
- Höchstens ein vollständig gespeicherter ausstehender Versandumschlag je Schreiber.
- Gehaltene Undo-Batches mit Eigentümer-Dokument, Deadline, Inhalt und Referenzreihenfolge.
- Lokale Kontogeneration zur Sperrung veralteter Callbacks und Tabs nach Logout/Neuanmeldung.

Die sichtbare Projektion entsteht durch Replay lokaler Absichten über der Serverbasis. Gewöhnliche Inhaltsabsichten wirken nur auf lebende projizierte Einträge; gehaltenes Löschen blendet aus; Create und ausdrückliches Restore dürfen Existenz herstellen. Ein Remote-Pull zerstört keine Undo-Nutzlast und schreibt keine ausstehende Inhaltspayload auf neue Serverwerte um.

### Nummerierung und Versand

Lokale Absichtsnummer und Versandumschlagnummer sind getrennt. Eine gehaltene Löschung hat noch keine Versandnummer. Unabhängige Änderungen dürfen sie passieren; andernfalls würde ein beliebig verlängertes Undo-Fenster deren eigene Fünf-Sekunden-Synchronisierung blockieren.

Der Dispatcher wählt versandfertige Absichten in ihrer abhängigkeitsgetreuen Reihenfolge und sichert den genauen nächsten Umschlag **vor** dem ersten Senden. Create bleibt vor abhängigen Edit-/Order-/Restore-Befehlen. Netzwerkzugriffe laufen nicht innerhalb einer lange offen gehaltenen IndexedDB-Transaktion.

### Bestätigung

Eine Quittung bestätigt Verarbeitung, nicht automatisch den neuesten Clientstand. Der Client liest mindestens bis zur quittierten Revision und übernimmt Basis/Cursor sowie Entfernung genau dieser bestätigten Absichten atomar. Neuere Absichten bleiben erhalten und werden neu projiziert. Bei Verlust der Antwort wird derselbe Umschlag erneut gesendet.

## 8. Mehrere Tabs und Lifecycle

Überlappende IndexedDB-Schreibtransaktionen koordinieren Absichtsaufnahme, Bereitstellen des einen Umschlags und dessen Bestätigung. Kein langlebiger Netzwerkanführer ist nötig: zwei Tabs dürfen denselben gespeicherten Umschlag senden; serverseitig wirkt er genau einmal. Ein über eine Netzwerkanfrage gehaltener Tab-Lock wird vermieden, weil ein eingefrorener Tab sonst die aktive Ansicht blockieren könnte.

Ein Callback prüft Kontogeneration, Epoche, Umschlagidentität und Cursor. Ältere Antworten dürfen weder einen neueren Cursor installieren noch einen inzwischen neuen Umschlag entfernen. Eine BroadcastChannel-Nachricht ist nur eine Beschleunigung, kein Korrektheitsmechanismus.

Ein aktiver Undo-Batch gehört einer Dokumentinstanz. Ein kurzer, auf dessen Besitz bezogener Web Lock kann diese lebende Instanz markieren; dadurch beendet ein neu geöffneter Tab nicht das Undo eines anderen noch sichtbaren Tabs. Fehlt der Eigentümer, kann ein anderer Tab den verwaisten Batch freigeben. Ein abgelaufener Timer darf einen noch gehaltenen Batch ebenfalls atomar freigeben. Umsetzung und Zielbrowserunterstützung sind zu prüfen.

Beim Verbergen endet nur der Batch des betroffenen Dokuments, nicht irgendein Batch eines anderen sichtbaren Tabs. Undo, Timeout und Hintergrundfreigabe ändern den Batchzustand per atomarem Vergleich; nur ein Übergang gewinnt.

## 9. Gehaltene Löschung als Zustandsautomat

`HELD → UNDONE` oder `HELD → RELEASED → Umschlag → bestätigt`.

- Löschgeste: HELD einschließlich aller Nutzlasten dauerhaft speichern, dann lokal ausblenden.
- Weitere Löschgeste: denselben gültigen Batch erweitern und fünfsekündige Deadline neu setzen.
- Undo: HELD atomar beenden, ausdrückliches Restore dauerhaft vormerken und lokal projizieren. Nur eine unsent Delete-Absicht zu entfernen wäre falsch, wenn ein anderes Gerät schon gelöscht hat.
- Timeout/Hintergrund: RELEASED dauerhaft setzen und sofortigen Versand versuchen.
- Wiederöffnen nach hartem Abbruch: bereits gespeicherten verwaisten Batch freigeben; kein erneutes altes Undo-Angebot.
- RELEASED: kein lokales Undo mehr. Ein schon übertragener unveränderlicher Umschlag wird nicht nachträglich umgeschrieben.

## 10. Delta- und Snapshot-Lesen

Für Cursor `r` in einer konsistenten Lesetransaktion aktuelle Streamrevision `H`, alle derzeitigen Eintragszeilen mit `changedRevision > r` und bei geänderter Ordnungsrevision die komplette aktuelle Reihenfolge lesen. Gemeinsam mit Cursor `H` antworten. Index auf `(streamId, changedRevision)`.

Es werden aktuelle Endzustände übertragen, keine alten Zwischenversionen. Ein Delete gefolgt von Restore vor dem Pull kann als final aktiver Eintrag erscheinen; Restore gefolgt von Delete als Tombstone. Die kleine Identitätszeile bleibt erhalten und ermöglicht auch sehr alten Clients eine korrekte Löschinformation.

Beim Erstladen, Epochwechsel oder unbrauchbaren Cursor: konsistenter vollständiger Live-Snapshot plus Reihenfolge. Eine zu große alte Deltaantwort kann ebenfalls durch einen Live-Snapshot ersetzt werden. Der Snapshot muss nicht alle jemals gelöschten Texte oder Tombstone-IDs an ein neues Gerät senden. Lokale Absichten bleiben davon getrennt erhalten.

Keine mutabel paginierte Zeilensuche mit vorzeitig fortgeschriebenem Cursor. Falls später Snapshot-Paging nötig wird, benötigt es eine feste Snapshotversion statt unabhängiger „neuester“ Teilabfragen. Für den MVP wird die vollständige Antwortgröße gegen den vereinbarten 10.000-Einträge-Datensatz und das Telefon geprüft.

## 11. Anmeldung, Logout und Datenbankwiederherstellung

- 401/ungültige Authentifizierungsgeneration: Netzwerkversand pausiert, erneute Anmeldung anfordern, keine lokalen Daten/Absichten löschen.
- Erneute Anmeldung muss zur bisherigen unveränderlichen Konto-ID passen. Fremde Konten erhalten nicht den alten lokalen Stream.
- Bestätigtes Logout: lokale Aktionen/Versand stoppen, Kontogeneration sperren, Kontobasis, Warteschlange, gehaltene Payloads und private In-Memory-Suchdaten entfernen; andere Tabs informieren und beim Wiederaufwachen erneut prüfen lassen.
- Kein späterer Callback darf eine abgemeldete Partition wieder befüllen. Nicht versandte verworfene Absichten werden nicht später nachgesendet.
- Ein bereits am Server eingegangener Request lässt sich durch lokales Offline-Logout nicht rückwirkend zurückholen. Das ist eine Netzwerkgrenze, kein stiller Löschfehler. Online-Widerruf kann zukünftige Requests sperren, nicht frühere Commits ungeschehen machen.
- Backup umfasst Zustand, Tombstones und Schreiberfortschritt gemeinsam. Nach Wiederherstellung einer älteren Historie wird eine neue Serverepoche vergeben, bevor diese bedient wird.
- Epochwechsel: alte Callbacks sperren, Vollbasis laden, noch unbestätigte Absichten behalten und in einem kontrollierten Wiederherstellungspfad unter frischer Schreiberidentität erneut zuordnen. Originale Abhängigkeiten und Eintrags-IDs bleiben erhalten; kein blindes Fortsetzen einer lückenhaften alten Nummerierung.
- Schon bestätigte, aber nicht im wiederhergestellten Backup enthaltene Änderungen werden nicht als automatisch rekonstruierbar versprochen.

## 12. Testfälle für die Implementierung

Dies sind erwartete Abläufe, **keine bereits ausgeführten Tests**:

| Fall | Zu prüfendes Ergebnis |
|---|---|
| Edit committed, ACK verloren, fremdes Edit, erster Request als Retry | Retry setzt nicht den alten Text-/Statusstand erneut durch. |
| Delete committed, ACK verloren, fremdes Undo, Delete-Retry | Wiederholung löscht nicht erneut. |
| Undo committed, ACK verloren, fremdes Delete, Undo-Retry | Wiederholung stellt nicht erneut her. |
| Monatlich alter Offline-Edit auf Tombstone | Bestätigter No-op, keine Wiederbelebung. |
| Offline-Create, dann manueller Drag, danach Sync | Manuelle Position bleibt; unbekannte fremde Neuzugänge bleiben erhalten. |
| Gehaltenes Delete, danach unabhängiger Edit | Edit wird nicht vom Undo-Fenster blockiert. |
| Gehaltenes Delete, fremdes Delete, lokales Offline-Undo | Ausdrücklicher Restore wird versendet und kann als spätester Servereingang wiederherstellen. |
| Hard kill vor Lifecycle-Callback | Dauerhaft gehaltene Absicht wird bei Recovery freigegeben, kein verlorener Delete. |
| Zweiter Tab öffnet bei fremdem aktiven Undo | Kein vorzeitiges Beenden des anderen sichtbaren Eigentümers. |
| Zwei Tabs senden gleichzeitig, Antworten kommen vertauscht | Nur ein Effekt, keine Cursorregression, keine Entfernung eines neuen Umschlags. |
| Vollsnapshot bei ausstehenden Edit-/Drag-/Undo-Absichten | Nur Basis ersetzen; lokale Absichten bleiben erhalten. |
| Passwort-Reset während vorbereiteter Mutation | Transaktionsinterne Generationsprüfung; erneute Anmeldung ohne Datenverlust. |
| Offline-Logout und verspäteter Callback | Keine Wiederbefüllung oder spätere Sendung verworfener, nie versandter Absichten. |
| Älteres Backup bei größerem Clientcursor | Neue Epoche erzwingt kontrollierte Recovery, kein falsches „aktuell“. |

Die Netzwerkprüfung muss die Zurückhaltung einer Löschung am **Server** belegen, nicht nur eine unveränderte zweite Oberfläche. Der Restore-Fall muss einen ausdrücklichen Restore-Befehl belegen, auch wenn die lokale Delete-Absicht zuvor nie gesendet wurde.

## 13. Review und Belege

Der Entwurf übernimmt die invariantenbasierten Empfehlungen des unabhängig erstellten `research/SYNC-REVIEW.md`. Dort sind die geprüften SQLite-/IndexedDB-/Lifecycle-/Web-Locks-Primärquellen und die begrenzte Nachweistiefe genannt. Die Technologiequellen des Gesamtentwurfs stehen im Quellenregister von `ARCHITECTURE.md` und `research/sources-ledger.json`.

Offen sind konkrete Serialisierungsschemata, konservative Request-/Batchgrenzen oberhalb eines vollständigen 10.000-ID-Order-Befehls und die Ausführung der beschriebenen Tests. Das sind Implementierungs-/Testplanparameter, keine Erlaubnis zum Ändern der Konfliktregeln. Bei einer tatsächlich nicht erfüllbaren Hardware-/Browsergrenze ist Nils gemäß Eskalationsmandat zu beteiligen.
