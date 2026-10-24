# Dream Stream – Mock-Revision V3

Diese Datei dokumentiert die Änderungen am HTML-Entwurf, nicht eine implementierte Produktions-App. Die folgenden Interaktionsregeln ersetzen die entsprechenden älteren Anforderungen.

## Geänderte Anforderungen

- Einzeilige Listeneinträge sind etwa 15 % flacher. Die sichtbare Zeilenhöhe beträgt im Mock mobil 44 px statt 52 px, am Desktop 45 px statt 53 px. Mehrzeilige Inhalte dürfen weiterhin mehr Platz benötigen. Die Aktionsbuttons behalten mindestens 44 × 44 px große Bedienflächen.
- Der Untertitel „Alles im Kopf. Jetzt an einem Ort.“ entfällt; der Kopfbereich wird kompakter.
- Ein kurzer Tap auf einen Listeneintrag schaltet zwischen abgehakt und offen um. Auch die Checkbox bleibt bedienbar.
- „Bearbeiten“ liegt im ⋮-Menü jedes Eintrags, einschließlich Überschriften. In den Zeilen gibt es keinen separaten Stift-Button mehr. Die Aktion öffnet weiterhin die Inline-Bearbeitung. Enter bzw. Tippen außerhalb speichert; Shift+Enter fügt in Listeneinträgen einen Zeilenumbruch ein. Escape verwirft eine laufende Bearbeitung.
- Im Auswahlmodus wählt ein Tap aus bzw. ab, ohne den Erledigungszustand zu ändern. Überschriften besitzen weiterhin keinen Erledigungszustand.
- Alle Einträge, einschließlich Überschriften, besitzen einen Anlegezeitpunkt `createdAt`. Dieser bleibt beim Bearbeiten, Abhaken, Verschieben und Wiederherstellen über Undo unverändert.
- Überschriften zeigen ihr Anlegedatum direkt neben dem Titel im deutschen Datumsformat. Titel und Datum sind vertikal mittig zur Zeile ausgerichtet.
- Normale Listeneinträge zeigen ihren Anlegezeitpunkt ausschließlich im Detaildialog. Zugang im Mock: Eintragsmenü → „Details anzeigen“.
- Das H1-Symbol neben „Überschrift hinzufügen“ entfällt. Der Buttontext bleibt erhalten; der Seitentitel „Dein Stream“ bleibt ebenfalls erhalten.

- Die Suche ist zunächst ausgeblendet. Ein Lupensymbol unmittelbar neben dem Profilbutton öffnet das Suchfeld und fokussiert es. Derselbe Button schließt die Suche wieder. Strg/Cmd+K öffnet sie ebenfalls; Escape schließt sie, sofern gerade kein Editor oder Detaildialog aktiv ist. Schließen entfernt Suchtext und Hervorhebungen.
- Abgehakte Listeneinträge bleiben an ihrer Position, sind nun durchgestrichen und verwenden eine dezentere, weiterhin gut lesbare Textfarbe. Die bisherige Hintergrundtönung für erledigte Einträge entfällt. Diese Regel ersetzt ausdrücklich die frühere Anforderung „kein Durchstreichen“.
- Hintergrundtönung und Auswahlrahmen kennzeichnen nur noch ausgewählte Einträge. Ein Eintrag kann gleichzeitig abgehakt und ausgewählt sein; dann werden beide Zustände dargestellt.

## Grenzen dieses Entwurfs

- `stream-screen.html` ist die aktuelle Version am bisherigen Netzwerk-Dateipfad.
- `stream-screen-v1.html` enthält den ursprünglichen Entwurf; `stream-screen-v2.html` enthält die unveränderte vorherige Version V2.
- Statische Beispiel-Einträge verwenden ausdrücklich beispielhafte Anlegezeitpunkte. Neu im Mock angelegte Einträge verwenden den aktuellen Zeitpunkt des Browsers.
- Der Mock hält Daten nur im Arbeitsspeicher dieses Browser-Tabs. Ein Neuladen setzt die Beispiele zurück.
- Die dauerhafte, serverseitige Speicherung der Anlegezeitpunkte gehört zur späteren datenbankgestützten App und ist noch nicht implementiert.
- Keine Angular-Implementierung, kein Backend, keine Konten und keine Synchronisierung wurden angelegt.
