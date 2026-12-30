# Dream Stream – fachliche MVP-Spezifikation

**Version:** 1.3 · **Stand:** 23. Oktober 2026 (UTC)  
**Status:** Konsolidierter fachlicher Stand nach O1–O13 und den Architekturklärungen C1/C2: kein Hintergrundbetrieb im MVP, Synchronisierung im Heimnetz/WLAN, VPN grundsätzlich erlaubt, aber außerhalb der MVP-Einrichtung und -Abnahme. Technische Entscheidungen stehen im Architekturentwurf 0.2; praktische Nachweise und Implementierungsfreigabe sind weiterhin ausstehend.

**Projekt:** `dream-stream-list`  
**Vorgesehenes Repository:** `https://github.com/Schnielz/dream-stream-list`  
**Visuelle Referenz:** [HTML-Mock V3](../mockups/stream-screen.html) · [Revisionsnotizen](../mockups/REVISION-NOTES.md)

## 1. Zweck, Verbindlichkeit und Quellen

Die Anwendung sammelt Aufgaben, Einkaufsartikel und beliebige weitere Gedanken in einem persönlichen Stream. Neue Inhalte stehen unten; bestehende Inhalte wandern durch das Hinzufügen neuer Einträge visuell nach oben. Eine automatische Änderung der Reihenfolge oder zeitabhängige Priorisierung findet nicht statt.

Dieses Dokument unterscheidet:

- **Festgelegt:** Im Gespräch ausgewählte Anforderungen oder ausdrücklich bestätigtes Verhalten des Mocks. Die Anforderungs-IDs in den Abschnitten 3–12 bezeichnen diesen konsolidierten Sollzustand.
- **Bestätigte Qualitätsziele:** Die zunächst abgeleiteten Ziele in Abschnitt 13 wurden unter O12.1 ausdrücklich als verbindlicher MVP-Umfang bestätigt. Ihre konkrete technische Ausgestaltung bleibt im Architekturentwurf zu klären.
- **Entscheidungsstand und Nachweise:** Abschnitt 16 unterscheidet fachlich beantwortete Punkte, noch offene Architekturpunkte und ausstehende Prüfungen. Eine entschiedene Anforderung ist noch kein bestandener Test.
- **Nach MVP:** Bekannte Erweiterungen aus Abschnitt 14; sie sind keine MVP-Abnahmekriterien.

Spätere Nutzerentscheidungen ersetzen widersprechende frühere Entscheidungen. Insbesondere gilt jetzt: **Bearbeiten über das Menü, abgehakte Einträge durchgestrichen, Löschen ohne Bestätigung mit Undo.** Neuere Q8-Regeln haben Vorrang: gemeinsame Text-/Statusstände statt Feld-Merge; vorzeitiges Undo-Ende beim Hintergrundwechsel; bewusstes Undo darf eine fremde Löschung wiederherstellen.

### Quellenverzeichnis

| Kürzel | Herkunft und Bedeutung |
|---|---|
| Q1 | Erste Produktbeschreibung: Stream, visuelle Überschriften, Drag-and-drop, Benutzerkonten, serverseitige Persistenz, Suche, mobile/desktopfähige und auf Android installierbare Anwendung. |
| Q2 | Ergänzte Anforderungen: Angular, Datenbank, Bearbeitung, Checkboxen sowie die ausdrücklich späteren Themen Bilder, Erscheinungsmodi, Hintergründe und KI-Vorschläge. |
| Q3 | Beantwortete Auswahlfragen und anschließende ausdrückliche Freigabe der Anforderungsbaseline. Enthält unter anderem Offline-Funktionen, Konfliktregeln, Konten, Deployment, Leistungsziel und die später geänderte Undo-Entscheidung. |
| Q4 | Ergänzung: Erinnerungen an Listeneinträgen mit Benachrichtigung, ausdrücklich außerhalb des MVP. |
| Q5 | Feedback zu Mock V1: kompaktere Zeilen/Kopfbereich, Tap zum Abhaken, eigener Bearbeiten-Button, Anlegezeitpunkte und Entfernen des H1-Symbols. |
| Q6 | Feedback zu Mock V2 und anschließende Zustimmung zum Mock: Bearbeiten ins Menü, Suche hinter dem Lupensymbol, vertikale Ausrichtung der Überschriften und Durchstreichen statt Hintergrundtönung. |
| Q7 | Ergänzungen nach der Spezifikation v1.0: mehrere Streams je Benutzer im späteren Datenmodell berücksichtigen, geteilte Streams zur gemeinsamen Bearbeitung, Bilder mit Captions, Certificate Platform als mögliche Betriebs-/Deploymentreferenz und eigener Notion-Abschnitt mit gebündelten Aktualisierungen. |
| Q8 | Anschließende konkrete Chat-Antworten zu O1–O13: gemeinsame Text-/Statusstände, Servereingangsreihenfolge, Offline-Umordnung, Sync-Grenze, Zeitstempel, Undo einschließlich Hintergrundwechsel und Wiederherstellung, Validierung, Sitzungen, Reset, Suchmessung, Offline-Aufbewahrung, Qualitätsziele, Kapazität, Backups und inaktiver Drag bei fremder Auswahl. |
| Q9 | Architekturklärungen: Hintergrundbetrieb vorerst nicht nötig. Bestehender Cloudflare-Tunnel mit öffentlicher Domain wird nicht als Dream-Stream-Syncweg verwendet; MVP-Sync im Heimnetz/WLAN. VPN ist erlaubt, wird jedoch nicht im MVP eingerichtet oder abgenommen. |
| M3 | Aktuelle Referenzdatei `mockups/stream-screen.html`, gekennzeichnet als V3, und deren `mockups/REVISION-NOTES.md`. Der Mock illustriert den Stream, ersetzt jedoch keine serverseitige Umsetzung. |

Die Gesprächsentscheidungen sind die fachliche Quelle; M3 präzisiert das bestätigte Erscheinungsbild. Tests des Mocks belegen ausschließlich dessen lokale Demo-Funktionen, nicht die Erfüllung der späteren MVP-Abnahme.

## 2. Begriffe und fachliches Modell

| Begriff | Definition |
|---|---|
| Stream | Eine geordnete Folge von Einträgen eines Benutzerkontos. Im MVP gibt es genau einen privaten Stream je Konto. |
| Eintrag | Oberbegriff für Listeneintrag oder Überschrift. |
| Listeneintrag | Ein mehrzeiliger Text mit dem Erledigungszustand offen oder abgehakt. |
| Überschrift | Ein einzeiliger Text zur visuellen Unterteilung. Kein Container, keine Kategoriezugehörigkeit und kein Erledigungszustand. |
| Abgehakt | Fachlicher Erledigungszustand eines Listeneintrags. Verändert nicht dessen Position. |
| Ausgewählt | Vorübergehender Bedienzustand für gemeinsames Verschieben oder Löschen. Unabhängig vom Erledigungszustand. |
| Reihenfolge | Manuell veränderbare Position der Einträge im Stream. Unten bedeutet höhere aktuelle Relevanz; daraus entsteht kein separates Prioritätsfeld. |
| Anlegezeitpunkt | Zeitpunkt des ursprünglichen Anlegens eines Eintrags. Im Dokument als `createdAt` bezeichnet; keine Festlegung eines Datenbankspaltennamens. |
| Synchronisierung | Übertragung lokaler Änderungen zum Server und Aktualisierung weiterer geöffneter Geräte desselben Kontos. |
| Undo-Batch | Gemeinsam rückgängig machbare Folge aufeinanderfolgender Löschaktionen während des laufenden Undo-Fensters. |

Das fachliche Modell benötigt mindestens die folgenden Informationen. Dies ist **kein Datenbankentwurf**:

| Information | Für welche Einträge? | Bedeutung |
|---|---|---|
| Stabile Identität | Alle | Einträge auch über Geräte, Bearbeitungen, Verschiebungen und Undo eindeutig wiedererkennen. |
| Streamzuordnung | Alle | Zugehörigkeit zu einem eindeutig identifizierbaren Stream. Im MVP ist dieser privat und einem Benutzer zugeordnet; spätere Mehrfachstreams und Freigaben dürfen durch diese MVP-Grenze nicht ausgeschlossen werden. |
| Typ | Alle | Listeneintrag oder Überschrift. |
| Text | Alle | Ein mehrzeiliges Textfeld bzw. eine einzeilige Überschrift. |
| Erledigungszustand | Nur Listeneinträge | Offen oder abgehakt. |
| Position | Alle | Aktuelle Reihenfolge innerhalb des Streams. |
| Anlegezeitpunkt | Alle | Unveränderlicher Zeitpunkt des ursprünglichen Anlegens. |

Technische Informationen für Synchronisierung, Versionierung, Sitzungen oder die Erkennung bereits gelöschter Identitäten werden erst im Architekturkonzept festgelegt. Eine technische Löschmarkierung ist nicht mit einem für Nutzer zugänglichen Papierkorb gleichzusetzen.

### Erweiterbarkeit als Planungsleitplanke

Quelle: Q7. Diese Leitplanken gelten bereits für den späteren Architektur- und Datenmodellentwurf, erweitern aber nicht den funktionalen MVP-Umfang:

- **Mehrere Streams je Benutzer:** Benutzer, Stream und Eintrag sind fachlich getrennt zu betrachten. „Ein Stream pro Benutzer“ ist die vorläufige MVP-Nutzungsgrenze, keine dauerhaft festgeschriebene Eins-zu-eins-Annahme des Datenmodells. Bestehende Einträge müssen auch später einem bestimmten Stream eindeutig zugeordnet bleiben. Siehe LATER-06.
- **Gemeinsame Bearbeitung geteilter Streams:** Zugriff darf im künftigen Entwurf nicht unauflöslich an die Annahme gebunden sein, dass ausschließlich ein einzelner Benutzer auf einen Stream zugreifen kann. Spätere Freigaben und mehrere berechtigte Benutzer je Stream sind vorzusehen. Einladungen, Rollen und die konkrete Umsetzung von Berechtigungen bleiben offen; eine Freigabefunktion wird nicht schon im MVP gebaut. Siehe LATER-07.
- **Bilder mit Captions:** Der künftige Entwurf muss eine Erweiterung um Bildeinträge einschließlich zugehöriger Bildunterschrift erlauben. Ein Stream darf nicht dauerhaft nur auf reine Textinhalte festgelegt sein. Uploads und Captions bleiben nach MVP; konkrete Medienstruktur und Caption-Regeln werden noch nicht festgelegt. Siehe LATER-01.

Damit sind Erweiterbarkeit und spätere Funktionen zu unterscheiden: Heute werden die Leitplanken dokumentiert; weder ein konkretes Schema noch vorgezogene Funktionen sind dadurch genehmigt.

## 3. Stream und Anzeige

Quellen: Q1, Q3, Q5, Q6, Q8, M3.

- **STR-01:** Jedes Benutzerkonto besitzt im MVP genau einen privaten Stream. Andere Konten dürfen dessen Inhalte nicht lesen oder verändern. Teilen und gemeinsame Streams sind nicht Bestandteil des MVP.
- **STR-02:** Der Stream enthält ausschließlich Listeneinträge und Überschriften. Beide Typen stehen in derselben geordneten Folge.
- **STR-03:** Neu angelegte Einträge werden unten angefügt. Dadurch bewegt sich vorhandener Inhalt animiert nach oben; die relative Reihenfolge vorhandener Einträge bleibt unverändert.
- **STR-04:** Weder Alter noch Erledigungszustand verändern die Reihenfolge automatisch. Manuelles Verschieben ist eine davon unabhängige Aktion.
- **STR-05:** Überschriften partitionieren nur die Darstellung. Einträge besitzen keine durch die Überschrift begründete Gruppenzugehörigkeit.
- **STR-06:** Beim normalen Öffnen der Anwendung wird das aktuelle untere Streamende angezeigt. Maßgeblich ist die bestehende Reihenfolge, nicht das Alter der dort stehenden Einträge.
- **STR-07:** Befindet sich die Ansicht unten, folgt sie neu hinzukommenden Einträgen. Beim Lesen weiter oben bleibt die Leseposition erhalten; eine Schaltfläche weist auf neue Einträge hin und führt nach unten. Das Hinzufügen eines eigenen Eintrags führt nach unten.

Abnahme: AC-01, AC-02, AC-03, AC-04, AC-24.

## 4. Anlegen und Bearbeiten

Quellen: Q2, Q3, Q5, Q6, Q8, M3.

- **TXT-01:** Ein Listeneintrag hat genau ein mehrzeiliges Textfeld mit maximal **2.000 Zeichen einschließlich Zeilenumbrüchen**. Gesonderte Titel, Beschreibungen, Mengen, Einheiten und Fälligkeiten sind keine MVP-Eingabefelder. Technische Metadaten wie der Anlegezeitpunkt bleiben hiervon unberührt.
- **TXT-02:** Eine Überschrift besitzt einen einzeiligen Text mit maximal **200 Zeichen** und keine Checkbox. Ein Wechsel des Typs eines bestehenden Eintrags ist im MVP nicht vorgesehen.
- **TXT-03:** Leere oder ausschließlich aus Leerraum bestehende Einträge und Überschriften werden nicht gespeichert. Beim Bearbeiten bleibt in diesem Fall der bisherige Text erhalten. Löschen erfolgt über eine ausdrückliche Löschaktion.
- **ADD-01:** Listeneinträge werden über eine am unteren Bildschirmrand angeordnete Eingabe ergänzt. Eine getrennte Aktion „Überschrift hinzufügen“ aktiviert die Anlage einer Überschrift; ein H1-Symbol neben dieser Aktion entfällt.
- **ADD-02:** Enter übermittelt einen neuen Eintrag. Shift+Enter fügt in Listeneinträgen einen Zeilenumbruch ein. Variante A wurde unter O1 ausdrücklich bestätigt: auch mobil Enter zum Hinzufügen und Shift+Enter für einen Zeilenumbruch. Die Nutzbarkeit mit Gboard ist noch praktisch nachzuweisen; bei einem Problem ist eine Alternative neu abzustimmen (OPEN-01). Die Hinzufügen-Schaltfläche ist ebenfalls bedienbar.
- **ADD-03:** Wiederholungen identischer Texte sind ohne Warnung erlaubt. Beispielsweise können mehrere Einträge „Milch“ existieren.
- **EDIT-01:** „Bearbeiten“ wird für beide Eintragstypen über deren ⋮-Menü aufgerufen. Es gibt keinen separaten Bearbeiten-Button in der Streamzeile. Das Bearbeiten erfolgt anschließend direkt am bestehenden Text im Stream.
- **EDIT-02:** Enter speichert die Bearbeitung und beendet den Editor. Ein Fokusverlust des Editors, beispielsweise durch Tippen außerhalb oder einen Wechsel zum nächsten Bedienelement per Tabulatortaste, speichert ebenfalls. Shift+Enter erlaubt mehrzeiligen Text bei Listeneinträgen. Das Referenzverhalten des Mocks bietet mit Escape einen Abbruch ohne Übernahme der laufenden Textänderung.
- **EDIT-03:** Die lokale Bearbeitung eines Textes ändert weder Identität noch Anlegezeitpunkt, Position oder Erledigungszustand des Eintrags. Bei konkurrierenden Übertragungen gilt dagegen der gemeinsame Text-/Statusstand gemäß CON-01.

Abnahme: AC-01, AC-05, AC-06, AC-07, AC-08, AC-33, AC-34.

## 5. Abhaken, Auswahl und Drag-and-drop

Quellen: Q1, Q2, Q3, Q5, Q6, Q8, M3.

- **DONE-01:** Ein kurzer Tap auf einen Listeneintrag schaltet dessen Erledigungszustand um. Die Checkbox bleibt als direkte Alternative bedienbar. Beide Wege müssen jeweils genau eine Umschaltung auslösen.
- **DONE-02:** Abgehakte Listeneinträge bleiben an ihrer bisherigen Position sichtbar. Ihr Text ist durchgestrichen und dezent kontrastärmer, jedoch weiterhin lesbar. Die frühere Hintergrundtönung allein aufgrund des Abhakens entfällt.
- **DONE-03:** Abhaken startet keine Bearbeitung und verändert weder Reihenfolge noch Anlegezeitpunkt. Überschriften sind nicht abhakbar.
- **SEL-01:** Langes Drücken startet den Auswahlmodus. Weitere kurze Taps wählen zusätzliche Einträge aus oder nehmen sie aus der Auswahl. Die Auswahl umfasst bei Bedarf beide Eintragstypen und darf nicht zusammenhängend sein.
- **SEL-02:** Im Auswahlmodus ändern Taps die Auswahl und nicht den Erledigungszustand. Auswahl und Abhaken sind getrennte Zustände mit getrennten Bedienelementen. Farbige Hintergrundhervorhebung und Auswahlrahmen kennzeichnen die Auswahl; ein abgehakter Eintrag kann zugleich ausgewählt sein.
- **SEL-03:** Die gemeinsame Auswahl unterstützt im MVP Verschieben und Löschen, aber kein gemeinsames Abhaken/Öffnen und kein Duplizieren.
- **MOVE-01:** Separate Drag-Handles starten das Verschieben. Ohne Mehrfachauswahl wird ein Eintrag verschoben; über das Handle eines ausgewählten Eintrags werden die ausgewählten Einträge gemeinsam bewegt. Wird bei bestehender Auswahl das Handle eines nicht ausgewählten Eintrags gezogen, geschieht **nichts**: keine Verschiebung und keine Änderung oder Aufhebung der bestehenden Auswahl.
- **MOVE-02:** Nicht benachbarte ausgewählte Einträge werden beim gemeinsamen Verschieben zu einem Block zusammengeführt. Ihre relative Reihenfolge bleibt erhalten. Nicht ausgewählte Einträge behalten untereinander ihre relative Reihenfolge.
- **MOVE-03:** Das Verschieben einer Überschrift verschiebt keine nicht ausgewählten Nachbareinträge automatisch mit. Einträge dürfen beliebig über Überschriften hinweg bewegt werden.
- **MOVE-04:** Eine abgeschlossene Verschiebung verändert die Reihenfolge, aber nicht Texte, Anlegezeitpunkte oder Erledigungszustände.

Abnahme: AC-08, AC-09, AC-10, AC-11, AC-12.

## 6. Löschen und Undo

Quellen: Q3, Q5, Q6, Q8, M3. Die spätere Entscheidung „ohne Bestätigung mit fünf Sekunden Undo“ ersetzt die ursprüngliche Zwei-Klick-Bestätigung.

- **DEL-01:** Einzelne Einträge können über ihr ⋮-Menü gelöscht werden. Beim Drag-and-drop steht ein Papierkorb-Ziel zur Verfügung. Eine Mehrfachauswahl kann gemeinsam gelöscht werden.
- **DEL-02:** Eine Löschaktion entfernt betroffene Einträge sofort aus der lokalen Ansicht. Es folgt kein Bestätigungsdialog, sondern ein Undo-Angebot für fünf Sekunden, sofern die App sichtbar bleibt. Ein Wechsel in den Hintergrund beendet das Fenster gemäß DEL-07 vorzeitig.
- **DEL-03:** Weitere Löschaktionen innerhalb eines laufenden Undo-Fensters werden mit der vorigen Aktion zu einem Undo-Batch zusammengefasst. Jede weitere Löschaktion startet das gemeinsame Fünf-Sekunden-Fenster neu.
- **DEL-04:** Eine Undo-Aktion stellt den gesamten aktuellen Batch einschließlich aller enthaltenen Überschriften wieder her. Ohne zwischenzeitlichen Positionskonflikt werden die bisherigen Positionen wiederhergestellt. Inhalte, Erledigungszustände, Identitäten und Anlegezeitpunkte bleiben erhalten. Bei paralleler Umordnung oder Einfügung besteht Umsetzungsspielraum für eine einfache robuste Positionslösung; eine aufwendige Nachbarrekonstruktion ist nicht verlangt. Fremde Reihenfolgeänderungen werden nicht pauschal zurückgesetzt. Die relative Reihenfolge des wiederhergestellten Batches bleibt erhalten. Eine zwischenzeitliche fremde Löschung verhindert das lokale Undo nicht; für die ausdrückliche Wiederherstellung gilt CON-05.
- **DEL-05:** Solange das aktuelle Undo-Fenster aktiv ist, wird die Löschaktion nicht an den Server gesendet und verändert dessen Bestand noch nicht. Nach regulärem Ablauf oder vorzeitigem Ende gemäß DEL-07 wird sie sofort zur Übertragung freigegeben. Offline bzw. bei fehlgeschlagener Übertragung bleibt sie dauerhaft zur späteren Synchronisierung vorgemerkt; das Fenster wartet nicht auf eine Verbindung.
- **DEL-06:** Nach Ende des eigenen Undo-Fensters gibt es auf diesem Gerät keine reguläre Wiederherstellung aus diesem Batch und keinen zugänglichen Papierkorb. Ein noch zulässiges ausdrückliches Undo auf einem anderen Gerät kann gemäß CON-05 trotzdem wiederherstellen. Technische Löschinformationen verhindern unbeabsichtigte Wiederbelebung durch gewöhnliche alte Bearbeitungsstände, nicht bewusstes Undo.
- **DEL-07:** Sobald die App in den Hintergrund wechselt, etwa beim App-Wechsel oder Sperren des Bildschirms, endet ein laufendes Undo-Fenster sofort und die Übertragung wird unmittelbar versucht. Eine garantierte Übertragung vor harter Beendigung wird nicht zugesagt. Nicht übertragene Änderungen müssen lokal erhalten bleiben und beim nächsten Öffnen mit Verbindung nachgeholt werden; es wird kein altes Undo-Fenster neu gestartet. Synchronisierung bei vollständig geschlossener App ist weiterhin nicht erforderlich.

Abnahme: AC-13, AC-14, AC-15, AC-16, AC-21, AC-35, AC-36, AC-37.

## 7. Suche

Quellen: Q1, Q3, Q6, M3.

- **FIND-01:** Die Suche ist zunächst ausgeblendet. Ein Lupensymbol direkt neben dem Profilbutton öffnet die Suche und fokussiert das Eingabefeld. Derselbe Button schließt sie wieder.
- **FIND-02:** Als bestätigtes Referenzverhalten öffnet Strg/Cmd+K die Suche ebenfalls. Escape schließt sie, sofern gerade kein Texteditor oder Detaildialog vorrangig zu schließen ist. Das Schließen entfernt Suchtext und Hervorhebungen.
- **FIND-03:** Die Suche ist unabhängig von Groß-/Kleinschreibung und findet Teiltexte. Beispiel: „mil“ findet „Milch“. Eine Eingabe mit mehreren Wörtern wird als zusammenhängende Zeichenfolge gesucht, nicht als beliebig angeordnete Einzelwörter. Tippfehlertoleranz ist nicht erforderlich.
- **FIND-04:** Der vollständige Stream bleibt sichtbar. Treffer werden im Text hervorgehoben; die Liste wird weder gefiltert noch nach Relevanz umsortiert.
- **FIND-05:** Vorheriger-/Nächster-Treffer-Aktionen navigieren durch die Treffer in Streamreihenfolge. Der Mock zeigt außerdem Trefferposition und Trefferanzahl an und bietet eine umlaufende Navigation als Referenzverhalten.
- **FIND-06:** Die Suche umfasst Texte von Listeneinträgen einschließlich abgehakter Einträge sowie Überschriftentexte. Im MVP gibt es keine Suchfilter. Eine Suche in Anlegezeitpunkten oder anderen technischen Metadaten ist nicht zugesagt.

Abnahme: AC-17, AC-18, AC-25.

## 8. Anlegezeitpunkte und Details

Quellen: Q5, Q6, Q8, M3.

- **DATE-01:** Jeder Eintrag besitzt einen Anlegezeitpunkt. Dieser wird aus der Gerätezeit beim ursprünglichen Anlegen bestimmt, auch offline, als eindeutiger Zeitpunkt gespeichert und später nicht korrigiert oder durch den Synchronisationszeitpunkt ersetzt. Eine falsche Geräteuhr kann daher einen falschen Anlegezeitpunkt erzeugen. Die Anzeige erfolgt in der jeweils aktuellen lokalen Zeitzone des betrachtenden Geräts; Synchronisationskonflikte richten sich unabhängig davon nach dem Servereingang.
- **DATE-02:** Überschriften zeigen ihr Anlegedatum direkt neben dem Titel im deutschen Datumsformat. Titel und Datum sind vertikal mittig und passend zu den übrigen Bedienelementen ausgerichtet.
- **DATE-03:** Bei normalen Listeneinträgen erscheint der Anlegezeitpunkt nicht in der Streamzeile, sondern ausschließlich im Detaildialog. Im Mock wird dieser über ⋮ → „Details anzeigen“ geöffnet.
- **DATE-04:** Der Anlegezeitpunkt wird zusammen mit dem Eintrag dauerhaft gespeichert und bleibt beim Bearbeiten, Abhaken, Verschieben und Undo unverändert.

Abnahme: AC-07, AC-08, AC-11, AC-14, AC-19.

## 9. Konten, Anmeldung und Abmeldung

Quellen: Q1, Q3, Q8.

- **AUTH-01:** Jede Person, die die Anwendung erreichen kann, darf sich mit Benutzername und Passwort registrieren. E-Mail-Adresse, Einladungen und öffentliche Registrierung über das Internet sind dafür nicht erforderlich. Die Registrierung ist im MVP nicht auf administrativ vorab angelegte Konten beschränkt.
- **AUTH-02:** Benutzernamen unterscheiden nicht nach Groß-/Kleinschreibung. „Nils“ und „nils“ bezeichnen dasselbe Konto und dürfen keine unterschiedlichen Konten anlegen. Zulässig sind **3–32 Zeichen** aus ASCII-Buchstaben `a–z`/`A–Z`, Ziffern und `.`, `_`, `-`; Leerzeichen sind nicht erlaubt.
- **AUTH-03:** Passwörter haben **1–128 Zeichen**; Leerzeichen sind erlaubt. Darüber hinaus gibt es keine Komplexitätsregeln. Leere Passwörter sind nicht zulässig. Passwörter dürfen nicht durch automatisches Entfernen von Leerzeichen verändert werden. Sichere Speicherung bleibt gemäß Abschnitt 13 erforderlich.
- **AUTH-04:** Eine Sitzung gilt **90 Tage seit der letzten erfolgreichen Verbindung zum Server** und wird bei weiterer erfolgreicher Nutzung entsprechend verlängert. Nach Ablauf bleiben lokale Daten und wartende Änderungen erhalten und Offline-Arbeit bleibt möglich; vor der nächsten Synchronisierung ist eine erneute Anmeldung erforderlich.
- **AUTH-05:** Vergessene Passwörter können durch einen Administrator über einen serverseitigen Wartungsbefehl zurückgesetzt werden. Der Reset macht **alle bestehenden Sitzungen des Kontos ungültig**. Vor dem nächsten Serverzugriff muss jedes Gerät sich mit dem neuen Passwort anmelden. Lokale Daten und wartende Änderungen bleiben erhalten und können nach erneuter Anmeldung synchronisiert werden. Offline-Geräte erfahren beim nächsten Serverkontakt vom Reset. Eine Administrator-Weboberfläche und E-Mail-Versand sind nicht erforderlich.
- **AUTH-06:** Bei Abmeldung mit noch nicht synchronisierten Änderungen muss vor deren Verwerfen gewarnt werden. Bestätigt der Nutzer die Abmeldung, werden lokale Streamdaten und wartende Änderungen entfernt. Es verbleibt keine weiter nutzbare Offline-Kopie aus der abgemeldeten Sitzung. Eine abgebrochene Abmeldung darf diese Daten nicht verwerfen.

Abnahme: AC-20, AC-21, AC-22, AC-24, AC-33, AC-38, AC-39.

## 10. Persistenz, Offline-Betrieb und Synchronisierung

Quellen: Q1, Q2, Q3, Q8, Q9.

- **DATA-01:** Die produktive Anwendung speichert Benutzerstreams serverseitig und benutzerbezogen in einer Datenbank. Ein geeigneter NoSQL-Ansatz ist fachlich zulässig. Der technische Architekturentwurf 0.2 wählt SQLite; die fachliche Persistenzanforderung wird dadurch nicht auf einen Produktnamen reduziert.
- **OFF-01:** Auf jedem angemeldeten Gerät steht der gesamte zuvor synchronisierte Textstream offline zur Verfügung, nicht nur ein jüngerer Ausschnitt. Eine erste Anmeldung und das erstmalige Laden auf einem neuen Gerät setzen eine Verbindung voraus; dort noch nie geladene Serverdaten können nicht offline erwartet werden.
- **OFF-02:** Ohne Verbindung sind Lesen, Suchen, Anlegen, Bearbeiten, Abhaken, Löschen mit Undo und manuelles Umordnen möglich. Änderungen werden lokal für die spätere Synchronisierung vorgehalten. Ein normales Schließen und Wiederöffnen darf diese wartenden Änderungen nicht wie der jetzige Mock auf Beispieldaten zurücksetzen; die Ausnahme ist die bewusst bestätigte Abmeldung.
- **OFF-03:** Die Anwendung synchronisiert bei sichtbarer, aktiver Ansicht sowie beim Wiederöffnen, Wiederaktivieren und Wiederverbinden, sofern der Server über den erlaubten privaten Weg erreichbar ist. Hintergrundbetrieb und Synchronisierung bei vollständig geschlossener Anwendung sind keine MVP-Anforderungen. Der unmittelbare bestmögliche Übertragungsversuch beim Hintergrundwechsel gemäß DEL-07 bleibt davon unberührt; daraus entsteht keine fortlaufende Hintergrundsync-Pflicht.
- **OFF-04:** Es gibt keine fachliche Ablauffrist für lokale Daten oder wartende Änderungen. Auch nach mehreren Monaten offline werden sie nicht allein wegen ihres Alters verworfen. Nach gegebenenfalls erneuter Anmeldung erfolgt Synchronisierung nach den geltenden Konfliktregeln. Bewusst bestätigte Abmeldung bleibt die festgelegte Ausnahme zur lokalen Datenaufbewahrung.
- **SYNC-01:** Bei funktionierender Heimnetz-/WLAN-Verbindung und auf beiden Seiten sichtbarer, aktiver und angemeldeter Anwendung müssen Änderungen **spätestens innerhalb von 5 Sekunden** von der lokalen Änderung bis zur sichtbaren Übernahme auf dem zweiten Gerät erscheinen. Bei Löschungen beginnt diese Frist erst mit dem regulären oder durch Hintergrundwechsel vorzeitigen Ende des Undo-Fensters. Die Frist gilt nicht während fehlender Verbindung, erforderlicher erneuter Anmeldung oder bei angehaltener, im Hintergrund befindlicher bzw. geschlossener Ansicht. Beim Wiederaktivieren erfolgt sofortiger Abgleich. VPN ist kein verpflichtender MVP-Testweg.
- **SYNC-02:** Offline angelegte Einträge werden beim Eintreffen am Server unten angefügt. Ihre relative Reihenfolge vom anlegenden Gerät bleibt dabei erhalten. Ihr ursprünglicher Anlegezeitpunkt wird nicht als nachträgliches Einsortierkriterium verwendet. Wird ein offline neu angelegter Eintrag anschließend manuell umgeordnet, hat diese spätere Verschiebung Vorrang vor dem ursprünglichen Anfügen: Die Synchronisierung darf ihn nicht allein aufgrund seiner Neuanlage wieder nach unten versetzen.
- **SYNC-03:** Nur manuelles Drag-and-drop darf eine Ersetzung der Streamreihenfolge auslösen. Anlegen, Textänderungen, Checkboxänderungen und bloßes Synchronisieren ohne neue Umordnung dürfen keine alte vollständige Reihenfolge hochladen und dadurch neuere Umordnungen überschreiben.

### Festgelegte Konfliktregeln

| ID | Konflikt | Gewählte Auflösung |
|---|---|---|
| **CON-01** | Gleichzeitige Änderungen an Text und/oder Checkboxzustand desselben Eintrags. | Der zuletzt am Server eingetroffene vollständige **Bearbeitungsstand aus Text und Erledigungszustand** gewinnt. Kein feldweises Zusammenführen: Eine spätere Textänderung kann Abhaken rückgängig machen; ein späteres Abhaken kann einen älteren Text zurückbringen. Auch bei konkurrierenden Checkboxänderungen gewinnt der zuletzt eingetroffene Zustand. Überschriften haben nur den Text als Bearbeitungsinhalt. Position und Anlegezeitpunkt gehören ausdrücklich nicht zu diesem ersetzten Stand. Keine Konfliktrückfrage und kein automatischer zusätzlicher Eintrag. |
| **CON-02** | Ein Gerät löscht einen Eintrag, ein anderes übermittelt einen gewöhnlichen Text-/Checkbox-Bearbeitungsstand. | Die wirksame Löschung gewinnt unabhängig von der Eingangsreihenfolge gegenüber gewöhnlichen Bearbeitungen. Diese dürfen den Eintrag nicht wiederherstellen. Bewusstes Undo ist hiervon gemäß CON-05 ausgenommen. |
| **CON-03** | Mehrere Geräte ordnen den Stream manuell um. | Die zuletzt synchronisierte Umordnung liefert die Reihenfolge für die Einträge, die dieses Gerät kennt. Frühere Umordnungen können dadurch ersetzt werden. Einzelne Verschiebeoperationen werden nicht nach einer zusätzlich erfundenen Regel zusammengeführt. |
| **CON-04** | Eine eintreffende Umordnung kennt inzwischen anderweitig neu angelegte Einträge noch nicht. | Diese Einträge bleiben erhalten und stehen nach Übernahme der bekannten Reihenfolge unten. Sie dürfen nicht aufgrund ihrer Abwesenheit in einer Reihenfolge gelöscht werden. |
| **CON-05** | Ausdrückliches Undo trifft auf eine wirksame Löschung auf einem anderen Gerät. | Undo ist eine bewusste Wiederherstellungsaktion für dieselbe Eintragsidentität und darf die fremde Löschung aufheben. Zwischen ausdrücklichem Undo und Löschung gewinnt die zuletzt beim Server eingetroffene entsprechende Aktion. Auch ein früher offline ausgeführtes Undo gewinnt gegen eine danach ausgeführte, aber früher am Server eingetroffene Löschung, wenn das Undo zuletzt eintrifft. Eine wiederum später eintreffende Löschung löscht erneut. Gerätezeiten sind nicht ausschlaggebend. |

Text-/Status-Bearbeitungsstände, Existenzänderungen durch Löschen/Undo und manuelle Reihenfolgeänderungen sind fachlich getrennt. Ein gewöhnlicher alter Stand oder eine alte Umordnung darf keinen gelöschten Eintrag allein durch Mitführen seiner ID wiederbeleben. Eine Offline-Warteschlange muss die bestätigte Priorität einer späteren manuellen Verschiebung über das ursprüngliche Anfügen erhalten. Das konkrete Übertragungsformat bleibt Architekturarbeit.

Abnahme: AC-03, AC-04, AC-20, AC-21, AC-23, AC-26, AC-27, AC-28, AC-34, AC-35, AC-36, AC-40, AC-42.

## 11. Darstellung, Bedienbarkeit und Leistungsziel

Quellen: Q1, Q2, Q3, Q5, Q6, Q8, M3.

- **UI-01:** Die Oberfläche verwendet im MVP deutsche Bedientexte und eine helle Darstellung. Nutzereingaben sind nicht auf deutsche Texte beschränkt.
- **UI-02:** Die Gestaltung ist minimal und kompakt: überwiegend Text, dünne Trennlinien, zurückhaltende Farben. Der Untertitel „Alles im Kopf. Jetzt an einem Ort.“ entfällt. Der aktuelle Mock V3 ist die visuelle Referenz, keine Vorgabe für ein bestimmtes Komponentenpaket.
- **UI-03:** Einzeilige Listeneinträge sind gegenüber V1 ungefähr 15 % flacher. Referenzwerte des aktuellen Mocks sind 44 CSS-Pixel mobil und 45 CSS-Pixel am Desktop. Mehrzeiliger Text darf mehr Höhe beanspruchen. Die Aktionsflächen im Mock bleiben mindestens 44 × 44 CSS-Pixel groß; eine Verdichtung darf ihre Bedienbarkeit nicht unterlaufen.
- **UI-04:** Die Anwendung ist auf Mobilgeräten und im Desktopbrowser bedienbar. Der Frontend-Rahmen ist Angular. Der HTML-Mock ist keine alternative Festlegung des produktiven Frontend-Stacks.
- **UI-05:** Die Anwendung soll auf Android über den Browser installierbar sein und anschließend als installierte Webanwendung nutzbar bleiben. Ein nativer Android-Client oder eine Veröffentlichung im Play Store ist nicht verlangt.
- **PERF-01:** Der MVP unterstützt Streams mit insgesamt 10.000 geladenen Listeneinträgen und Überschriften. Für Suchhervorhebung und Treffernavigation müssen auf dem vereinbarten Testtelefon **mindestens 95 % der Messungen bei höchstens 100 ms** liegen. Das Ziel gilt für bereits lokal geladene Daten, nicht für den erstmaligen Download. Verwendet werden gemischte Textlängen einschließlich maximal langer Listeneinträge, Überschriften sowie Suchanfragen ohne, mit wenigen und mit sehr vielen Treffern. Gemessen wird von der Eingabe bis zur sichtbaren Aktualisierung der Markierungen und Trefferanzeige; die Navigation zum nächsten Treffer wird gesondert bis zur sichtbaren Aktualisierung gemessen. Einzelne Ausreißer werden dokumentiert. Anzahl der Wiederholungen und reproduzierbare Durchführung sind vor Ausführung im Testplan festzuhalten; die fachliche Grenze ist entschieden.
- **CAP-01:** Planungs- und Abnahmegröße sind **10 registrierte Benutzerkonten und 5 gleichzeitig aktive Geräte**, darunter mehrere Geräte desselben Kontos. Dies sind keine fest eingebauten Registrierungs- oder Zugriffslimits. Das Ziel von 10.000 Einträgen gilt pro Stream.

### Verbindlicher Testumfang nach Gerät und Browser

- Primäres Mobilgerät: **Samsung Galaxy S25 mit Android 16, Vivaldi und Gboard**.
- MVP-Browserabdeckung: Android- und Desktop-Chromium-Browser einschließlich Vivaldi.
- Andere Browser, insbesondere Firefox und Safari, sind best-effort und keine zugesagte vollständige MVP-Abdeckung.
- Die reale Installation, Tastaturbedienung und das Offline-Verhalten sind auf dem genannten Telefon zu prüfen. Ein Chromium-Test mit einem mobilen Viewport ersetzt diese Prüfung nicht.

Abnahme: AC-01, AC-05, AC-09, AC-17, AC-19, AC-25, AC-29, AC-30, AC-42.

## 12. Betrieb und Datensicherung

Quellen: Q3, Q7, Q8, Q9.

- **OPS-01:** Die Anwendung wird per Docker auf dem vorhandenen Raspberry Pi oder Server selbst betrieben. Im MVP ist Synchronisierung über das eigene Heimnetz/WLAN vorgesehen, nicht über den vorhandenen öffentlichen Cloudflare-Tunnel. Die installierte App bleibt außerhalb des erlaubten Netzes lokal/offline nutzbar. VPN ist grundsätzlich erlaubt, wird aber nicht im MVP eingerichtet, angepasst oder abgenommen; eine zusätzliche gezielte VPN-Sperre wird nicht verlangt. Eine Einschränkung auf das physische Funkmedium/SSID statt auf das private Heimnetz ist nicht vereinbart.
- **OPS-02:** Serverdaten müssen persistent liegen und normale Container-Neustarts oder den Austausch eines Anwendungscontainers überstehen. Konkrete Volumes, Dienste und Datenbankprozesse sind noch zu planen.
- **OPS-03:** Zum MVP gehören eine dokumentierte manuelle Datenbanksicherung und eine dokumentierte Wiederherstellung. Automatische Backup-Zeitpläne sind nicht verlangt. Die Wiederherstellung muss praktisch geprüft werden, nicht nur als theoretischer Befehl beschrieben sein. Vorerst werden Backups manuell verwaltet; es gibt keine automatische Bereinigung oder feste Aufbewahrungsfrist. Der Sicherungsvorgang darf vorhandene Sicherungen nicht unbeabsichtigt überschreiben.

Abnahme: AC-31, AC-32. Erreichbarkeit und Installierbarkeit im Heimnetz/WLAN zusätzlich AC-29. VPN ist kein MVP-Abnahmekriterium.

### Betriebsreferenz und Dokumentationsort

- Betrieb und Deployment dürfen sich, soweit sinnvoll, an der bestehenden **Certificate Platform** orientieren: Docker, GitHub Actions und Portainer. Vor einer konkreten Übernahme ist deren bestehendes Setup zu prüfen. Dies ist eine Referenz, keine Freigabe zur unveränderten Übernahme aller Komponenten oder zu Änderungen an der laufenden Plattform.
- Für Dream Stream gehört die Dokumentation in einen **eigenen Projektabschnitt in Notion**. Dort werden insbesondere die aktuelle Spezifikation und später die Betriebsanleitungen, etwa Datenbanksicherung und Wiederherstellung, geführt.
- Notion wird bei **signifikanten Änderungen bzw. konsolidierten Dokumentständen** aktualisiert, nicht nach jedem einzelnen Arbeitsschritt. Die lokalen Projektunterlagen bleiben die Arbeitskopie.
- Die Antworten zu O1–O13 wurden in Version 1.2 gebündelt eingearbeitet; Version 1.3 ergänzt die bestätigten Architekturklärungen C1/C2 zu aktivem Betrieb, Heimnetz und VPN außerhalb des MVP. Signifikante Dokumentstände werden gesammelt im eigenen Notion-Projektabschnitt veröffentlicht. Der tatsächliche Veröffentlichungsstand wird separat anhand eines Read-backs dokumentiert; der Spezifikationstext allein behauptet keinen erfolgreichen Upload.

## 13. Bestätigte Qualitäts- und Sicherheitsziele

Die zunächst abgeleiteten Ziele wurden unter O12.1 ausdrücklich als **verbindlicher MVP-Umfang** bestätigt. Die bestehenden DER-IDs bleiben zur Nachverfolgbarkeit erhalten. Konkrete Bibliotheken, Transport- und Authentifizierungsverfahren sind weiterhin Architekturentscheidungen.

- **DER-01 – Kontentrennung:** Die Eigentumsprüfung muss unabhängig von der sichtbaren Oberfläche wirksam sein. Ein bekanntes oder erratenes Eintragskennzeichen darf keinen Zugriff auf fremde Daten ermöglichen. Dies konkretisiert STR-01, ohne eine konkrete API festzulegen.
- **DER-02 – Passwörter und Sitzungen:** Passwörter dürfen nicht im Klartext gespeichert oder protokolliert werden. Die Übertragung ist zu schützen; massenhaft wiederholte Anmeldeversuche werden begrenzt. Fehlende Passwort-Komplexitätsregeln ersetzen diese Schutzmaßnahmen nicht. Die konkreten Schutzverfahren und Parameter der Begrenzung gehören in den Architekturentwurf; Sitzungsdauer und Reset-Verhalten sind bereits in AUTH-04 und AUTH-05 festgelegt.
- **DER-03 – Wiederholte Synchronisation:** Wiederholung oder Unterbrechung einer Übertragung darf keine unbeabsichtigten Dubletten erzeugen, bestätigte Änderungen verlieren oder durch einen gewöhnlichen alten Bearbeitungsstand eine Löschung rückgängig machen. Ausdrückliches Undo gemäß CON-05 bleibt erlaubt. Bewusst durch den Nutzer angelegte identische Texte bleiben gemäß ADD-03 erlaubt.
- **DER-04 – Erkennbare Speicherzustände:** Offline-Zustand, noch ausstehende Synchronisierung und fehlgeschlagene Übertragungen müssen erkennbar sein. Eine rein lokale Änderung darf nicht fälschlich als bereits serverseitig gespeichert dargestellt werden. Die konkrete Anzeige ist noch zu gestalten.
- **DER-05 – Zugänglichkeit:** Bedienzustände dürfen nicht ausschließlich durch Farbe unterscheidbar sein. Ausreichender Textkontrast, sinnvolle Fokusführung und Rücksicht auf reduzierte Bewegung sind bei der Umsetzung zu berücksichtigen. Der aktuelle Mock liefert hierfür Referenzen, aber noch keinen vollständigen Barrierefreiheitsnachweis.

Die fünf Ziele sind fachlich bestätigt. Die konkrete Umsetzung und ihre Prüfungen stehen noch aus; eine vollständige Barrierefreiheitszertifizierung ist nicht zugesagt.

## 14. Ausdrücklich nach dem MVP

| ID | Thema | Bereits bekannter Rahmen; weitere Details nicht entschieden |
|---|---|---|
| LATER-01 | Bilder mit Captions als Einträge | Bilder hochladen und mit zugehöriger Bildunterschrift im Stream verwenden. Die Erweiterbarkeit ist bereits bei der Modellplanung zu berücksichtigen; konkrete Upload- und Caption-Funktionen bleiben nach MVP. |
| LATER-02 | Helle und dunkle Darstellung | Beide Modi später unterstützen; MVP bleibt hell. |
| LATER-03 | Hintergrundbilder | Sehr dezent sichtbare Bilder, feste Auswahl und zufälliger Wechsel aus einer zentralen Bibliothek. Verwaltung, Wechselintervall und Zuordnung noch offen. |
| LATER-04 | KI-Vorschläge für den nächsten Eintrag | Nur bei konfiguriertem API-Schlüssel. Berücksichtigung jüngerer Daten, Historie und eines natürlichsprachlichen Steuerprompts, beispielsweise übliche Einkäufe des letzten Monats und „Never miss Milk!“. Anbieter, Schlüsselverwaltung und Datenübermittlung sind nicht entschieden. |
| LATER-05 | Erinnerungen und Benachrichtigungen | Erinnerungen an einzelnen Listeneinträgen mit Benachrichtigung. Zeitpunkt, Wiederholung, Kanal und Verhalten bei abgehakten Einträgen noch offen. |
| LATER-06 | Mehrere Streams je Benutzer | Später voraussichtlich mehrere Streams pro Benutzer. Bereits bei der Modellplanung berücksichtigen; Bedienung und Verwaltung mehrerer Streams bleiben außerhalb des MVP. |
| LATER-07 | Geteilte Streams zur gemeinsamen Bearbeitung | Als spätere Funktion ausdrücklich vorgesehen. Erweiterbarkeit für mehrere zugriffsberechtigte Benutzer je Stream berücksichtigen; Freigabeablauf und Berechtigungsdetails sind noch nicht entschieden. |
| LATER-08 | VPN-Betrieb | Grundsätzlich erlaubt, aber Einrichtung, Anpassung und Abnahme gehören nicht zum MVP. Keine zusätzliche absichtliche VPN-Blockade als Ersatzanforderung. |

Ebenfalls nicht im zugesagten MVP: gemeinsame Streams/Teilen, Typwechsel bestehender Einträge, zusätzliche fachliche Eingabefelder, Bulk-Abhaken, Duplizieren per Mehrfachauswahl, Suchfilter, Tippfehlertoleranz, E-Mail-basierte Passwortwiederherstellung, Administrator-Weboberfläche, Papierkorb, geschlossene-App-Hintergrundsync und automatische Backup-Planung.

## 15. Abnahmeszenarien

Dies sind **Sollprüfungen für die echte Anwendung**, keine Behauptung bereits bestandener MVP-Tests. Die Referenzen verknüpfen die Fälle mit den fachlichen Anforderungen. Die fachlichen Antworten sind berücksichtigt; praktische Ausführung und technische Testverfahren stehen noch aus.

### AC-01 – Neue Einträge unten und Animation

Gegeben ist ein Stream mit bekannten Einträgen. Wenn ein Listeneintrag oder eine Überschrift ergänzt wird, steht der neue Eintrag unten. Vorhandene Einträge behalten ihre relative Reihenfolge und werden beim Platzschaffen animiert nach oben bewegt. Die eigene Ergänzung führt zur unteren Ansicht. Referenzen: STR-02, STR-03, STR-07, ADD-01, UI-03.

### AC-02 – Keine tatsächlichen Gruppen

Gegeben sind zwei Überschriften mit dazwischenliegenden Listeneinträgen. Wenn nur eine Überschrift verschoben wird, bleiben nicht ausgewählte Nachbareinträge an ihrer relativen Position. Beim Verschieben eines Listeneintrags über eine Überschrift hinweg entsteht keine zusätzliche Gruppenzugehörigkeit. Referenzen: STR-05, MOVE-03.

### AC-03 – Öffnen und neue Einträge während des Lesens

Beim Öffnen wird das untere Streamende angezeigt. Während der Nutzer weiter oben liest, trifft eine Ergänzung vom zweiten Gerät ein. Die Ansicht springt nicht nach unten; ein Hinweis ermöglicht den Sprung. Ist die Ansicht bereits unten, folgt sie der Ergänzung. Referenzen: STR-06, STR-07, SYNC-01.

### AC-04 – Andere Aktionen ändern die Reihenfolge nicht

Gegeben ist eine bekannte Reihenfolge. Abhaken, Öffnen eines abgehakten Eintrags, Bearbeiten und das Verstreichen von Zeit verändern sie nicht. Eine Synchronisierung dieser Aktionen darf keine abweichende ältere Gerätereihenfolge übernehmen. Referenzen: STR-04, EDIT-03, DONE-03, SYNC-03.

### AC-05 – Eingabe mit Zeilenumbrüchen auf dem Testtelefon

Auf dem Galaxy S25 mit Android 16, Vivaldi und Gboard wird ein mehrzeiliger Eintrag eingegeben. Enter übermittelt; Shift+Enter erzeugt einen Zeilenumbruch, ohne zu übermitteln. Die Hinzufügen-Schaltfläche funktioniert ebenfalls. Die Bedienentscheidung ist unter O1 bestätigt, der reale Gboard-Nachweis ist noch ausstehend. Falls die gewünschte Tastenkombination dort nicht funktioniert, ist eine Alternative neu abzustimmen. Referenzen: TXT-01, ADD-02, UI-04.

### AC-06 – Bewusste Dubletten

„Milch“ wird zweimal angelegt. Es entstehen zwei unterschiedliche Einträge ohne Dublettenwarnung. Beide lassen sich unabhängig bedienen. Referenz: ADD-03.

### AC-07 – Bearbeiten über das Menü

Für einen Listeneintrag und für eine Überschrift wird jeweils ⋮ → „Bearbeiten“ gewählt. Der Text wird inline editierbar. Enter bzw. Fokusverlust speichert; geprüft werden sowohl Tippen außerhalb als auch Tab zum nächsten Bedienelement. Escape verwirft eine laufende Änderung. Ohne konkurrierende Remote-Änderung ändern sich Position, Identität, Anlegezeitpunkt und Erledigungszustand durch die lokale Bearbeitung nicht. Konkurrierende Text-/Statusstände werden separat in AC-34 geprüft. In den Zeilen erscheint kein zusätzlicher Stift-Button. Referenzen: EDIT-01, EDIT-02, EDIT-03, DATE-04.

### AC-08 – Tap und Checkbox

Ein kurzer Tap auf den Text eines offenen Listeneintrags hakt ihn genau einmal ab; ein weiterer öffnet ihn wieder. Die Checkbox funktioniert entsprechend, ohne doppelte Umschaltung durch Ereignisweitergabe. Weder Aktion öffnet den Editor oder ändert den Anlegezeitpunkt. Eine Überschrift lässt sich nicht abhaken. Referenzen: TXT-02, DONE-01, DONE-03, DATE-04.

### AC-09 – Abgehakt ist nicht ausgewählt

Ein abgehakter Eintrag bleibt an derselben Position sichtbar, durchgestrichen und mit dezentem Textkontrast, ohne Auswahlhintergrund. Eine Auswahl hat dagegen eine eigene Hervorhebung. Ein zugleich abgehakter und ausgewählter Eintrag stellt beide Zustände dar. Referenzen: DONE-02, SEL-02, UI-01, UI-02.

### AC-10 – Mehrfachauswahl ohne Bulk-Abhaken

Langes Drücken startet die Auswahl. Weitere Taps wählen nicht benachbarte Listeneinträge und Überschriften aus und ab, ohne Checkboxzustände zu verändern. Die angebotenen gemeinsamen Aktionen sind Verschieben und Löschen, nicht Bulk-Abhaken oder Duplizieren. Referenzen: SEL-01, SEL-02, SEL-03.

### AC-11 – Gemeinsames Verschieben

Gegeben ist die Folge `[A, B, C, D, E]`. Ausgewählt sind `B` und `D`. Werden sie gemeinsam hinter `E` abgelegt, lautet die Folge `[A, C, E, B, D]`. Texte, Anlegezeitpunkte und Erledigungszustände bleiben gleich. Die Prüfung wird auch mit einer Überschrift in der Auswahl durchgeführt. Referenzen: MOVE-01, MOVE-02, MOVE-04, DATE-04.

### AC-12 – Verschieben ist von Long-press getrennt

Ohne Auswahl bewegt das Drag-Handle den gezogenen Eintrag; über das Handle eines ausgewählten Eintrags wird die aktuelle Auswahl bewegt. Das Ziehen eines nicht ausgewählten Handles bei bestehender Auswahl bewirkt weder eine Verschiebung noch eine Änderung der Auswahl. Auch nach Abbruch bzw. Loslassen bleiben Positionen und Auswahl unverändert. Langes Drücken zum Auswählen löst nicht versehentlich ein Abhaken aus. Auf dem Mobilgerät sind Berührung und Scrollen der Liste praktisch zu prüfen. Referenzen: SEL-01, MOVE-01, UI-04.

### AC-13 – Sofort löschen, noch nicht verteilen

Ein Eintrag wird per Menü bzw. durch Ablegen im Papierkorb gelöscht. Er verschwindet sofort lokal, ohne Bestätigung. Undo erscheint. Solange die App sichtbar bleibt und das Undo-Fenster noch läuft, wird keine Löschaktion an den Server gesendet und der serverseitige Eintrag bleibt durch diese Aktion unverändert; dies ist zusätzlich zur fehlenden Sichtbarkeit auf einem zweiten Gerät zu prüfen. Referenzen: DEL-01, DEL-02, DEL-05.

### AC-14 – Undo stellt den ganzen Batch wieder her

Mehrere ausgewählte Einträge einschließlich einer Überschrift werden gelöscht und innerhalb von fünf Sekunden wiederhergestellt. Danach stimmen Identitäten, Inhalt, Erledigungszustände, Anlegezeitpunkte und Positionen mit dem Ausgangszustand überein. Dieser Fall enthält zunächst keine parallele Umordnung auf einem anderen Gerät. Referenzen: DEL-04, DATE-04.

### AC-15 – Weitere Löschung startet Undo neu

Eine erste Löschung erfolgt zum Testzeitpunkt `t = 0 s`, eine zweite bei `t = 3 s`. Beide gehören zu einem Batch. Die App bleibt während dieses Falls sichtbar. Bei `t = 6 s` ist Undo noch möglich und für keine der beiden Löschungen wurde bereits eine Löschaktion an den Server gesendet. Ohne weitere Löschung endet das gemeinsame Fenster bei `t = 8 s`. Eine Undo-Aktion innerhalb des Fensters stellt beide Löschaktionen gemeinsam wieder her. Referenzen: DEL-02, DEL-03, DEL-04.

### AC-16 – Kein Papierkorb nach Ablauf

Das Undo-Fenster läuft bei sichtbar gebliebener App ohne Rücknahme ab. In der normalen Bedienung gibt es keine anschließende Wiederherstellung oder Papierkorbansicht. Eine vorhandene Verbindung erlaubt jetzt die Verteilung der Löschung; ohne Verbindung wird sie vorgemerkt. Nach Ende des Fensters muss die Änderung bei funktionierender Verbindung innerhalb von fünf Sekunden auf dem zweiten geöffneten Gerät sichtbar sein. Referenzen: DEL-05, DEL-06, OFF-02.

### AC-17 – Suche nur bei Bedarf

Anfangs ist kein Suchfeld eingeblendet. Das Lupensymbol neben dem Profilbutton öffnet und fokussiert es. Erneutes Betätigen schließt die Suche und entfernt Markierungen. Strg/Cmd+K und die priorisierte Escape-Behandlung werden ebenfalls geprüft. Referenzen: FIND-01, FIND-02, UI-02.

### AC-18 – Suchsemantik und vollständiger Stream

Ein Stream enthält unter anderem „Milch“, „Hafermilch“, einen abgehakten passenden Eintrag und eine passende Überschrift. „MIL“ findet die passenden Teiltexte unabhängig von Groß-/Kleinschreibung. Eine Phrase wie „rote Äpfel“ findet die zusammenhängende Folge, aber nicht allein „Äpfel, rote“. Der gesamte Stream bleibt sichtbar und geordnet; Vorheriger/Nächster navigiert die Markierungen. Referenzen: FIND-03, FIND-04, FIND-05, FIND-06.

### AC-19 – Anlegedaten an der richtigen Stelle

Jede Überschrift zeigt ihr deutsches Anlegedatum neben dem vertikal ausgerichteten Titel. Normale Listeneinträge zeigen keinen Zeitpunkt in ihrer Zeile, sondern im Detaildialog. Für einen offline neu angelegten Eintrag bleibt der ursprüngliche Anlegezeitpunkt auch nach späterer Synchronisierung erhalten, auch wenn die Uhr des anlegenden Geräts absichtlich falsch gestellt wird. Ein zweites Gerät in einer anderen lokalen Zeitzone zeigt denselben Zeitpunkt in seiner eigenen Zeitzone an; eine Korrektur anhand der Serverzeit erfolgt nicht. Referenzen: DATE-01, DATE-02, DATE-03, DATE-04.

### AC-20 – Vollständige Offline-Arbeit und Wiederöffnen

Nach vollständiger Synchronisierung wird die Verbindung getrennt. Der gesamte geladene Stream bleibt les- und durchsuchbar. Neue Einträge, Textänderungen, Checkboxänderungen, Löschungen mit Undo und Umordnungen funktionieren lokal. Nach normalem Schließen und Wiederöffnen sind der lokale Stand und wartende Änderungen weiterhin vorhanden. Nach Wiederverbinden werden sie gemäß den festgelegten Regeln synchronisiert. Referenzen: DATA-01, OFF-01, OFF-02, OFF-03, AUTH-04.

### AC-21 – Abmeldung und verworfene Änderungen

Offline liegen wartende Änderungen vor. Abmelden zeigt eine Warnung. Wird abgebrochen, bleiben Daten und Änderungen erhalten. Wird bestätigt, sind lokale Streamdaten und die Warteschlange entfernt; diese verworfenen Änderungen werden auch bei späterer Wiederverbindung nicht mehr synchronisiert. Referenzen: AUTH-06, OFF-02.

### AC-22 – Registrierung, Anmeldung und administrativer Reset

Ein Konto kann ohne E-Mail und Einladung registriert werden. Eine zweite Registrierung desselben Namens in anderer Groß-/Kleinschreibung legt kein zweites Konto an; Anmeldung ist unabhängig von der Schreibweise möglich. Es wird keine nicht vereinbarte Passwort-Komplexitätsregel erzwungen. Ein Administrator kann das Passwort über einen Wartungsbefehl zurücksetzen. Leere Passwörter werden abgewiesen, ansonsten gelten ausschließlich die bestätigten Längen- und Zeichenvorgaben. Bestehende Sitzungen verlieren nach dem administrativen Reset ihre Gültigkeit, ohne lokale Änderungen zu löschen. Referenzen: AUTH-01, AUTH-02, AUTH-03, AUTH-05.

### AC-23 – Textkonflikt nach Servereingang

Zwei Geräte bearbeiten denselben Text unabhängig. Die zuerst empfangene Änderung wird anschließend durch die später am Server eintreffende Textänderung ersetzt. Es entstehen weder eine Rückfrage noch ein zusätzlicher Listeneintrag. Ein später eingetroffener alter Gerätezeitstempel ändert diese Entscheidungsregel nicht. Referenz: CON-01.

### AC-24 – Trennung zweier Benutzerkonten

Zwei Konten besitzen jeweils einen eigenen Stream. Einträge und spätere Änderungen eines Kontos erscheinen nicht beim anderen. Ein gezielter Zugriff auf einen fremden Eintrag darf ebenfalls keine Lese- oder Schreibmöglichkeit liefern. Referenzen: STR-01, DATA-01; ergänzend DER-01.

### AC-25 – Suche mit 10.000 geladenen Einträgen

Auf dem Galaxy S25 mit Android 16 und Vivaldi wird ein bereits vollständig lokal geladener Stream aus insgesamt 10.000 Listeneinträgen und Überschriften verwendet. Gemischte Längen enthalten auch Listeneinträge mit 2.000 Zeichen. Suchanfragen decken keine, wenige und sehr viele Treffer ab. Gemessen wird von der Eingabe bis zur sichtbaren Aktualisierung der Markierungen und Trefferanzeige sowie getrennt die sichtbare Reaktion auf Navigation zum nächsten Treffer. Mindestens 95 % der Messungen müssen höchstens 100 ms benötigen; Ausreißer werden dokumentiert. Anzahl der Wiederholungen und Durchführung werden im Testprotokoll festgehalten. Ein ausschließlich im Mock gemessener Wert genügt nicht. Referenzen: FIND-03, FIND-05, PERF-01.

### AC-26 – Löschung gewinnt gegen Bearbeitung

Ein Gerät löscht einen Eintrag und lässt das Undo-Fenster ablaufen. Ein anderes, zunächst offline befindliches Gerät bearbeitet denselben Eintrag. Nach Synchronisierung bleibt der Eintrag gelöscht, unabhängig davon, welche der beiden Änderungen zuerst verarbeitet wurde. Ein erneuter Sync oder eine alte Umordnung stellt ihn nicht wieder her. Referenzen: CON-02, DEL-06, SYNC-03.

### AC-27 – Letzte manuelle Umordnung gewinnt

Zwei Geräte ordnen denselben bekannten Stream unabhängig um. Nach Verarbeitung beider Umordnungen entspricht die Reihenfolge der zuletzt synchronisierten Umordnung. Eine anschließende reine Checkbox- oder Textänderung vom anderen Gerät ersetzt diese Reihenfolge nicht. Referenzen: CON-03, SYNC-03.

### AC-28 – Unbekannte Neuzugänge bleiben erhalten

Ein Gerät ist offline. Das andere legt zusätzliche Einträge an. Das offline arbeitende Gerät ordnet seinen bekannten Bestand um und legt ebenfalls neue Einträge an. Nach Synchronisierung werden keine zwischenzeitlich anderweitig angelegten Einträge durch die Reihenfolgeübernahme gelöscht; unbekannte Neuzugänge stehen unten. Offline-Ergänzungen werden bei Servereingang unter Wahrung ihrer geräteinternen relativen Reihenfolge angefügt. Zusätzlich wird ein offline neu angelegter Eintrag anschließend bewusst zwischen zwei bekannte Einträge verschoben. Nach der Synchronisierung bleibt er an dieser manuell gewählten Stelle statt allein wegen seiner Neuanlage nach unten zurückzukehren. Zwischenzeitlich anderweitig angelegte und dieser Umordnung unbekannte Einträge bleiben unten erhalten. Referenzen: SYNC-02, SYNC-03, CON-03, CON-04.

### AC-29 – Android-Installation und Netzbetrieb

Die Anwendung lässt sich im vorgesehenen Heimnetz-/WLAN-Betrieb auf dem Galaxy S25 aus Vivaldi installieren und anschließend öffnen. Textanlage, Suche, Offline-Arbeit nach vorherigem Laden und Wiederverbindung werden auch im installierten Modus geprüft. Nach Verlassen des Heimnetzes bleibt die zuvor geladene App lokal benutzbar; wartende Änderungen werden nicht über den öffentlichen Cloudflare-Tunnel synchronisiert. Nach Rückkehr und Aktivierung erfolgt Abgleich. Einrichten und Abnehmen eines VPN-Wegs gehört nicht zu diesem MVP-Fall. Konkrete Bereitstellungsvoraussetzungen werden im Architekturkonzept geklärt, nicht als bereits funktionierend vorausgesetzt. Referenzen: UI-04, UI-05, OFF-01, OFF-03, OPS-01.

### AC-30 – Kompakte deutsche Oberfläche

Die Oberfläche verwendet deutsche Bedientexte und die helle, kompakte Gestaltung des Mocks. Der entfernte Untertitel, das entfernte H1-Symbol und die entfernten Zeilen-Stiftbuttons kehren nicht zurück. Überschriften sind mittig ausgerichtet, der Composer bleibt bedienbar und mehrzeilige Texte werden lesbar dargestellt. Mobil und Desktop werden getrennt betrachtet. Referenzen: ADD-01, EDIT-01, DATE-02, UI-01, UI-02, UI-03, UI-04.

### AC-31 – Serverdaten überstehen Containerwechsel

Mit gespeicherten Benutzern und Streamdaten wird die Anwendung neu gestartet und ein Anwendungscontainer anhand der Betriebsanleitung ersetzt. Nach Anmeldung sind Streaminhalte, Reihenfolge, Erledigungszustände und Anlegezeitpunkte weiterhin vorhanden. Ein absichtliches Löschen des persistenten Datenbestands ist nicht Bestandteil dieser Prüfung. Referenzen: DATA-01, OPS-01, OPS-02.

### AC-32 – Manuelle Sicherung und Wiederherstellung

Nach der dokumentierten Anleitung wird ein Datenbank-Backup erstellt und in einer geeigneten getrennten Testumgebung wiederhergestellt. Konten und der zugehörige Streamstand einschließlich Reihenfolge und Anlegezeitpunkten sind wieder nutzbar. Eine Anleitung ohne erfolgreich ausgeübte Wiederherstellung erfüllt die Abnahme nicht. Eine weitere Sicherung überschreibt nicht unbeabsichtigt die vorhandene; keine automatische Aufbewahrungsfrist oder Bereinigung wird erzwungen. Referenz: OPS-03.

### AC-33 – Eingabegrenzen und Leerwerte

Benutzernamen mit 3 bzw. 32 zulässigen Zeichen werden akzeptiert; kürzere/längere Namen sowie Leerzeichen oder andere als die erlaubten ASCII-Zeichen werden abgewiesen. Groß-/Kleinschreibung erzeugt weiterhin kein zweites Konto. Passwörter mit 1 bzw. 128 Zeichen einschließlich erlaubter Leerzeichen werden akzeptiert; leere oder längere Passwörter werden abgewiesen. Listeneinträge mit 2.000 und Überschriften mit 200 Zeichen sind zulässig, längere Texte nicht. Ein leerer bzw. nur aus Leerraum bestehender neuer Text wird nicht gespeichert; bei einer entsprechenden Bearbeitung bleibt der alte Text erhalten. Referenzen: AUTH-02, AUTH-03, TXT-01, TXT-02, TXT-03.

### AC-34 – Gemeinsamer Text-/Checkboxstand statt Feld-Merge

Ein Gerät bearbeitet den Text eines noch offenen Eintrags; ein anderes hakt ihn auf Basis des alten Textes ab. Trifft der Text-Bearbeitungsstand zuletzt ein, gilt dessen Text und der Zustand offen: Das Abhaken wird rückgängig gemacht. Trifft der Abhakstand zuletzt ein, gilt der alte Text mit Zustand abgehakt. Konkurrierende reine Checkboxänderungen verwenden ebenfalls den zuletzt eingetroffenen Zustand. Position und Anlegezeitpunkt bleiben jeweils unverändert. Referenzen: CON-01, EDIT-03, DATE-04.

### AC-35 – Hintergrundwechsel beendet Undo

Ein Eintrag wird gelöscht. Vor dem regulären Ende des Undo-Fensters wechselt die App in den Hintergrund, etwa durch App-Wechsel oder Bildschirmsperre. Undo endet sofort und die Löschübertragung wird unmittelbar versucht. Ohne Verbindung bzw. bei Fehlschlag bleibt die Änderung lokal erhalten und wird beim nächsten Öffnen mit Verbindung übertragen. Es erscheint kein neu gestartetes altes Undo-Fenster. Ein harter Prozessabbruch wird gesondert auf Datenerhalt geprüft; eine garantiert noch vor diesem Abbruch abgeschlossene Übertragung wird nicht verlangt. Referenzen: DEL-05, DEL-07, OFF-02, OFF-03, SYNC-01.

### AC-36 – Ausdrückliches Undo gewinnt nach Servereingang

Ein Gerät besitzt noch ein gültiges lokales Undo-Fenster für einen Eintrag, der auf einem anderen Gerät bereits wirksam gelöscht wurde. Undo stellt denselben Eintrag mit ursprünglicher Identität, Anlegezeitpunkt, Text und Erledigungszustand wieder her. Zusätzlich wird geprüft: Ein offline ausgeführtes Undo trifft erst nach einer zwischenzeitlichen erneuten Löschung am Server ein und stellt wieder her. Trifft anschließend eine weitere Löschung ein, ist der Eintrag wieder gelöscht. Entscheidend ist der Servereingang; gewöhnliche alte Bearbeitungen dürfen weiterhin nicht wiederherstellen. Referenzen: DEL-04, DEL-06, CON-02, CON-05.

### AC-37 – Undo bei paralleler Umordnung

Während eines Undo-Fensters ändert ein anderes Gerät die Reihenfolge oder ergänzt Einträge. Ein anschließend ausgeführtes Undo darf eine einfache robuste Wiederherstellungsposition verwenden, setzt aber nicht pauschal die fremde Reihenfolge zurück und verliert keine fremden Ergänzungen. Die relative Reihenfolge der wiederhergestellten Einträge bleibt erhalten. Eine exakte Rekonstruktion ehemaliger Nachbarpositionen wird für diesen Randfall nicht verlangt. Referenz: DEL-04.

### AC-38 – Sitzungsdauer und Offline-Arbeit nach Ablauf

Innerhalb der gültigen Sitzung erfordert normales Wiederöffnen keine erneute Passworteingabe. Eine erfolgreiche Serververbindung verlängert die Gültigkeit auf 90 Tage seit dieser Verbindung. Nach Ablauf bleiben lokale Daten und wartende Änderungen erhalten und offline nutzbar, aber die nächste Synchronisierung verlangt erneute Anmeldung. Die Zeitgrenzen sind reproduzierbar zu prüfen, nicht durch tatsächliches Abwarten mehrerer Monate. Referenzen: AUTH-04, OFF-02, OFF-04.

### AC-39 – Passwort-Reset auf mehreren Geräten

Nach administrativem Reset sind alle bestehenden Sitzungen ungültig. Ein verbundenes Gerät muss sich vor dem nächsten berechtigten Serverzugriff neu anmelden; ein offline gebliebenes Gerät erfährt dies beim nächsten Kontakt. Lokale Daten und wartende Änderungen bleiben erhalten und werden erst nach erneuter Anmeldung mit dem neuen Passwort synchronisiert. Referenz: AUTH-05.

### AC-40 – Lange offline ohne Altersverfall

Ein Gerät mit wartenden Änderungen wird als seit mehreren Monaten offline simuliert. Weder Daten noch Änderungen werden allein wegen ihres Alters verworfen. Nach nötiger erneuter Anmeldung gelten die bestätigten Regeln für Text-/Statusstände, Löschen, ausdrückliches Undo, Anfügen und manuelle Umordnung unverändert. Dieser Fall setzt vorhandene lokale Daten voraus; ein bewusstes Löschen des lokalen Browserbestands ist keine Anwendungsaufbewahrung. Referenzen: OFF-04, AUTH-04, CON-01, CON-02, CON-05.

### AC-41 – Bestätigte Qualitätsziele

Gezielte fremde Eintragszugriffe werden abgewiesen; Passwortspeicher und Protokolle enthalten keine Klartextpasswörter; Übertragung ist geschützt und massenhafte Login-Versuche werden begrenzt. Wiederholte und abgebrochene Synchronisationsübertragungen verlieren keine bestätigten Änderungen und erzeugen keine unbeabsichtigten Dubletten. Offline-, Warte- und Fehlerzustand sind sichtbar unterscheidbar, lokale Speicherung wird nicht als bestätigter Serverstand ausgegeben. Fokuszustände und verständliche Bedienelemente sowie nicht ausschließlich farbliche Zustandsanzeigen und reduzierte Bewegung werden geprüft. Konkrete Schutzparameter und Prüftechnik werden mit dem Architekturentwurf festgelegt. Referenzen: DER-01, DER-02, DER-03, DER-04, DER-05.

### AC-42 – Planungsgröße ohne eingebaute Sperre

Mit 10 registrierten Konten und 5 gleichzeitig aktiven Geräten, darunter mehrere desselben Kontos, werden Kontentrennung und Synchronisationsabläufe geprüft. Die Fünf-Sekunden-Grenze gilt unter den festgelegten Heimnetz-/WLAN-Bedingungen für sichtbare, aktive Ansichten. Hintergrund- und VPN-Abnahme sind nicht Bestandteil dieses MVP-Falls. Diese Testgröße erzeugt keine Sperre gegen ein weiteres Konto oder Gerät. Referenzen: CAP-01, STR-01, SYNC-01.

## 16. Entscheidungsstand und ausstehende Nachweise

Die ursprünglichen OPEN-IDs bleiben als Entscheidungsregister erhalten. „Fachlich entschieden“ bedeutet nicht „implementiert“ oder „praktisch nachgewiesen“. Die Antworten stammen aus Q8; ihre Regeln stehen in den jeweiligen Anforderungsabschnitten. Technische Details dürfen keine dieser Entscheidungen stillschweigend verändern.

| ID | Stand nach den Chat-Antworten | Verbleibende Arbeit |
|---|---|---|
| OPEN-01 | **Bedienung entschieden:** Variante A, Enter zum Hinzufügen und Shift+Enter für Zeilenumbrüche, auch mobil. | Reale Gboard-/Vivaldi-Prüfung auf dem Galaxy S25. Bei Nichtfunktion ist eine Alternative neu abzustimmen; kein erfolgreicher Nachweis behauptet. |
| OPEN-02 | **Fachlich entschieden:** Der letzte gemeinsame Text-/Statusstand nach Servereingang gewinnt; kein Feld-Merge. Eine spätere manuelle Verschiebung eines offline neuen Eintrags hat Vorrang vor dem Anfügen. | Robustes Übertragungs- und Verarbeitungsmodell im Architekturentwurf sowie AC-28/AC-34. |
| OPEN-03 | **Fachlich entschieden:** höchstens 5 Sekunden lokale Änderung bis sichtbare Übernahme bei sichtbaren, aktiven, angemeldeten und im Heimnetz/WLAN verbundenen Ansichten. Bei Löschungen ab Ende des Undo-Fensters. | Messung unter den bestätigten Heimnetz-/WLAN-Bedingungen; kein Hintergrund- oder VPN-Nachweis im MVP. |
| OPEN-04 | **Fachlich entschieden:** Gerätezeit bei Anlage, keine Korrektur, Anzeige in lokaler Betrachter-Zeitzone. Konflikte nach Servereingang. | Technische Darstellung des eindeutigen Zeitpunkts und Tests, nicht erneute Zeitpolitikentscheidung. |
| OPEN-05 | **Fachlich entschieden:** Einfache robuste Positionslösung bei paralleler Umordnung genügt; fremde Reihenfolge nicht pauschal zurücksetzen. Hintergrundwechsel beendet Undo sofort und versucht Sync. Ausdrückliches Undo darf fremde Löschungen wiederherstellen; zwischen Undo und Löschung entscheidet der letzte Servereingang. | Lifecycle-/Persistenzkonzept mit ehrlicher Best-effort-Grenze bei harter Beendigung sowie AC-35/AC-36/AC-37. Keine garantiert vor Prozessende abgeschlossene Übertragung zugesagt. |
| OPEN-06 | **Fachlich entschieden:** Benutzername 3–32 erlaubte ASCII-Zeichen; Passwort 1–128 Zeichen einschließlich Leerzeichen ohne Komplexitätsregeln; Listeneintrag maximal 2.000, Überschrift maximal 200 Zeichen. Leere/Leerraum-Texte nicht speichern; leere Bearbeitung behält vorherigen Text. | Konsistente Validierung und Grenzwerttests. |
| OPEN-07 | **Fachlich entschieden:** 90 Tage seit letzter erfolgreicher Serververbindung, Verlängerung bei Nutzung. Nach Ablauf Daten und Offline-Arbeit erhalten, vor Sync neu anmelden. Reset widerruft alle Sitzungen ohne lokale Daten zu löschen. | Konkretes Sitzungsverfahren und AC-38/AC-39. |
| OPEN-08 | **Fachlich entschieden:** 10.000 geladene Einträge, gemischte Längen einschließlich Maximallänge, keine/wenige/viele Treffer, Messung bis sichtbare Aktualisierung; mindestens 95 % höchstens 100 ms, Ausreißer dokumentieren. | Wiederholungszahl und reproduzierbare Durchführung im Testplan festhalten; realer Gerätenachweis ausstehend. |
| OPEN-09 | **Zugangspolitik entschieden:** MVP im Heimnetz/WLAN, kein öffentlicher Cloudflare-Syncweg. VPN erlaubt, aber außerhalb des MVP. | Private HTTPS-Bereitstellung, Zertifikatsautomatisierung und Host-/Bootstrapvoraussetzungen vor Deployment prüfen; keine Rechte oder Dienste stillschweigend ändern. |
| OPEN-10 | **Im Architekturentwurf 0.2 entschieden:** Angular, Node/Fastify, SQLite, IndexedDB/Dexie und explizites HTTP-Syncprotokoll. | Technische Umsetzung und Nachweise stehen aus. Leitplanken für mehrere/geteilte Streams und Bilder mit Captions sind im Entwurf berücksichtigt. Keine Implementierungsfreigabe aus diesem Register ableiten. |
| OPEN-11 | **Fachlich entschieden:** keine feste Ablauffrist für lokale Daten oder wartende Änderungen, auch nach Monaten offline. Gewöhnliche alte Bearbeitungen dürfen Löschungen nicht aufheben; ausdrückliches Undo darf dies nach CON-05. | Robustes Verfahren für alte Gerätestände, technische Löschinformationen und wiederholte Übertragungen ohne Verletzung der Aufbewahrungspolitik. |
| OPEN-12 | **Fachlich entschieden:** alle fünf Qualitätsziele verbindlich; Planung/Test mit 10 Konten und 5 gleichzeitig aktiven Geräten ohne eingebaute Sperre; Backups vorerst manuell ohne automatische Bereinigung/Aufbewahrungsfrist und ohne unbeabsichtigtes Überschreiben. | Technische Schutzparameter, Kapazitätsprüfung und dokumentierte Sicherungs-/Wiederherstellungsprüfung. |
| OPEN-13 | **Fachlich entschieden:** Bei bestehender Auswahl bewirkt Ziehen eines nicht ausgewählten Eintrags nichts; Auswahl und Positionen bleiben unverändert. | Desktop- und Touch-Prüfung von MOVE-01/AC-12. |

## 17. Ablösung früherer Anforderungen

| Frühere Formulierung / Version | Aktuell geltende Regel | Referenzen |
|---|---|---|
| Zwei Klicks bzw. Löschung mit Bestätigung. | Sofortige lokale Löschung ohne Bestätigung, fünf Sekunden gemeinsames Undo mit Neustart bei weiteren Löschaktionen. | DEL-02, DEL-03 |
| Abgehakte Einträge ohne Durchstreichen und mit Hintergrundtönung. | Durchgestrichen und dezenter Textkontrast; Auswahlhintergrund nur bei tatsächlicher Auswahl. | DONE-02, SEL-02 |
| Tap auf Text startet die Bearbeitung. | Normaler Tap schaltet Abhaken um; Bearbeiten wird über ⋮ aufgerufen. | DONE-01, EDIT-01 |
| Eigener Stift-Button pro Streamzeile in V2. | Kein Zeilen-Stiftbutton; Menüaktion für beide Eintragstypen. | EDIT-01 |
| Suchfeld dauerhaft sichtbar. | Zunächst verborgen, aufrufbar über das Lupensymbol neben dem Profil. | FIND-01 |
| Nur 1.000 Einträge als Suchbeispiel. | Vereinbartes Abnahmeziel: insgesamt 10.000 geladene Listeneinträge und Überschriften; mindestens 95 % der Messungen höchstens 100 ms auf dem Testtelefon, Ausreißer dokumentieren. | PERF-01 |
| Frühere Zusammenfassung ordnete KI-Vorschläge ungefragt außerhalb des MVP ein. | Dies wurde später ausdrücklich bestätigt: KI-Vorschläge sind nach MVP. | LATER-04 |
| Vorstellung einer serverseitigen Suche als bereits festgelegte technische Lösung. | Fachliches Ziel ist schnelle Suche auch offline; Sucharchitektur noch nicht entschieden. | OFF-02, PERF-01, OPEN-10 |

## 18. Dokument- und Umsetzungsgrenze

Diese Spezifikation bündelt den fachlichen Sollzustand einschließlich der bestätigten Antworten auf O1–O13 und benennt verbleibende Architekturarbeit sowie Nachweise. Sie enthält weder eine Aufwands- oder Terminplanung noch einen Datenbank-, API- oder Deploymententwurf. Die Spezifikation selbst ist als konsolidierter Entwurf zur Prüfung vorzulegen.

Der aktuelle HTML-Mock nutzt Beispieldaten und einen flüchtigen Zustand im Browser-Tab. Seine vorhandenen lokalen Browserprüfungen belegen nicht: produktive Konten, Datenbankpersistenz, dauerhafte Offline-Warteschlangen, echte geräteübergreifende Synchronisierung, Android-Installierbarkeit oder die reale Erfüllung des Leistungsziels.

**Keine Implementierung, Anwendungsveröffentlichung, Push-Aktion oder Änderung bestehender Dienste wird durch dieses Dokument ausgeführt oder genehmigt. Die ausdrücklich beauftragte Veröffentlichung der Dokumentation im eigenen Notion-Projektabschnitt ist davon getrennt.**
