# ADR-34 – Atomarer Mehrzieltransfer von Listeneinträgen

**Status:** Accepted (2026-11-21) – Entscheidungen von Nils siehe unten; unabhängiges Architekturreview PASS (Commit `8ec6e43`). Produktivmigration erst nach Implementierung, Review, grüner CI und eigenem Merge-Go.  
**Datum:** 2026-11-21  
**Entscheidungsgrundlage:** [#273](https://github.com/Schnielz/dream-stream-list/issues/273), AC 1–10, Issue und leere Kommentarliste am 21.11.2026 per `gh api` gelesen; untersuchte Basis `1ac493dcb2fdd651e005dfee01616d665dd4cac4` (`origin/main`, Schema 9).  
**Supersedes / Superseded by:** keine. Ergänzt [ADR-18](ADR-18-online-mutation-results.md), [ADR-30](ADR-30-stream-sharing.md), [ADR-31](ADR-31-entry-images.md) und [ADR-33](ADR-33-entry-reminders-web-push.md); ändert deren bestehende Verträge nicht still.

## Kontext und Abbruch der Implementierung

Ausgewählte Items sollen ohne neue Überschrift unten in mehrere zugängliche Streams gelangen. Eine Kette bestehender Create-/Delete-Requests kann weder atomar sein noch einen verlorenen Response sicher einem ganzen Transfer zuordnen. Text, Haken, Preis und Fälligkeit reichen als Datenmodell nicht: Bilder und Erinnerungen sind bereits implementiert, auch wenn der lokale Entwicklungsstand noch ältere Freigaben beschreibt.

**Der Stopp aus #273 AC 6/10 greift:** Der vollständige Weg benötigt eine persistente Vorbereitung für Bildkopien und Entscheidungen über Erinnerungen, Autorenzuordnung und die Quelle. Es gibt deshalb in diesem Branch weder Schemaänderung noch Runtime-/UI-Code. Die unten genannten Muss-Regeln sind Implementierungsgrenzen, keine Behauptung einer bereits angenommenen Gesamtentscheidung. Erst Nils' Antworten, die daraus aktualisierte Accepted-ADR und unabhängiges Review machen den Vorschlag zum vollständigen Implementierungsauftrag; eine Produktivmigration braucht zusätzlich ein ausdrückliches Merge-Go.

### Nachgewiesener Bestand

Alle Pfade beziehen sich auf die oben genannte Basis, nicht auf fremde Featureworktrees.

| Grenze              | Primärquelle und Befund                                                                                                                                                                                                                        | Folge                                                                                                                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identität           | `apps/api/src/storage/index.ts`, `migrationOne`, Trigger `entries_immutable_identity`: `stream_id`, Typ und Erstellzeit unveränderlich.                                                                                                        | Streamwechsel durch `UPDATE entries.stream_id` scheitert tatsächlich. Außerhalb der Quelle braucht jedes Ziel eine neue Item-ID; kein Aufweichen des Triggers.                                       |
| Ordnung             | `streams.active_order_json`, `revision`, `order_revision`; `storage/scoped.ts` bindet HMAC-Tokens an Writer-Epoche, Stream und Eintrag/Ordnung.                                                                                                | Quellreihenfolge und alle Ziele müssen in einem konsistenten Commit geprüft werden.                                                                                                                  |
| Bilder              | `migrationEight`: eine `entry_images`-Zeile hat genau einen Stream, ein Item und eine Position. `storage/images.ts`, `readImageForSession`/`readImageIndexForSession`, verlangt passende lebende Item-/Streamzuordnung.                        | Eine Bild-ID kann nicht in zwei unabhängige Zielitems übernommen werden. Ein Fremdstream-Verweis ist kein gültiger Transfer.                                                                         |
| Objekte             | `apps/api/src/media/keys.ts`, `objectKey`: `streams/{streamId}/{imageId}/{variant}.webp`; auch Cache und Purge-Tombstones sind so adressiert. `images/media-backend.ts`, `MediaBackend`, bietet Upload/Open/Remove/List, keinen Kopierauftrag. | Metadaten umhängen verschiebt keine Bytes. Server muss beide bereits bereinigten Varianten in neue Zieladressen kopieren, außerhalb der SQLite-Schreibsperre.                                        |
| Aufräumer/Quote     | `images/cleaner.ts` reserviert IDs und entfernt verwaiste Objekte; `storage/images.ts`, `imageQuotaUsed`, zählt alle nicht gepurgten Bytes je Uploader.                                                                                        | Vorbereitung braucht belastbare Besitz-/Abbruch-/Aufräumregeln, Quotenprüfung und Schutz gegen normales Anhängen ihrer vorbereiteten Bilder.                                                         |
| Erinnerungen        | `migrationNine`: gemeinsame Werte im Item; persönliche Zeilen mit `(user_id, entry_id)` und `stream_id`. `storage/reminders.ts`, `currentFireAt`, nutzt `due_remind_changed_at` und `armed_at`.                                                | Persönliche Erinnerungen anderer sind kein exportierbarer Inhaltsbestand. Neue IDs und neue Aktivierungszeit haben sichtbare Folgen.                                                                 |
| Push-Deduplizierung | `reminder_deliveries`-PK enthält `endpoint_hash`, **`entry_id`**, Art, Erinnerungsbenutzer und `fire_at`.                                                                                                                                      | Kopierte Item-IDs erzeugen neue Anlässe; bisherige Deduplizierung verhindert nicht mehrere Pushes für ein Mitglied mehrerer Ziele.                                                                   |
| Autor               | `storage/index.ts`, `readCreators`, zeigt `users.username` des `creator_user_id` auch ohne Zielmitgliedschaft dieses ursprünglichen Autors.                                                                                                    | Unverändertes Kopieren würde dessen Namen an neue Zielmitglieder weitergeben.                                                                                                                        |
| Receipts            | `migrationFour`: PK `(user_id, stream_id, actor_key, operation_id)`, `command_kind` freier Text, JSON-Ergebnis. `storage/online.ts`, `applyOnlineResolve`, versiegelt unter Schreiblock.                                                       | Neue Operation ist grundsätzlich ohne eigene Receipt-Tabelle möglich. **Receipts allein erzwingen keine Migration.** Generische bestehende Resolver dürfen keinen erweiterten Ergebnisbody erhalten. |
| Strikte Clients     | `packages/contracts/src/index.ts`, `onlineResultSchema`: genau `operationId/outcome/precondition/undo`, `additionalProperties: false`.                                                                                                         | Neue Opt-in-Routen und eigene Schemas; kein Hinzufügen von Transferfeldern zu alten Antworten.                                                                                                       |
| Webzustand          | `session-state.ts`: Konto-/Sitzungsgeneration, Entwurf, Actiondraft, Unsicherheit, Undo und Outbox; `stream-editor.ts`: Auswahl auch von Überschriften möglich, sichtbare Auswahl wird gefiltert.                                              | Nicht bloß `canSwitch` verwenden. Item-IDs explizit aus der eingefrorenen sichtbaren Auswahl bilden; keine impliziten Überschriften oder Sektionen.                                                  |

## Entscheidungsvorschlag

### 1. Sichtbare Semantik – von Nils am 21.11.2026 bestätigt (1A)

Empfehlung entsprechend #273 AC 5:

- Ohne Quelle als Ziel: Originale erst im vollständigen Commit tombstonen; keine vorzeitige Löschung.
- Quelle ebenfalls gewählt: Original-IDs bleiben genau einmal, aus ihrer bisherigen Position entfernt und in relativer Quellreihenfolge hinten angehängt. Bilder, Erstellzeit, Autor und bestehende Erinnerungsidentität dieser Originale bleiben erhalten.
- Nur Quelle gewählt: reine atomare Umordnung, keine Bildkopien und kein neu aktivierter Pushanlass.
- Andere Ziele: je Ziel und Quellitem neue, eigenständige Item-ID. Reihenfolge aus der vollständigen Quellordnung, nicht aus Klick-/Set-/Filterreihenfolge.
- Immer `Zielordnung vorher + ausgewählter Batch`; in der Quelle vorher die ausgewählten IDs entfernen. Keine Überschrift erzeugen oder bestehende Überschrift verschieben. Die letzte vorhandene Zielüberschrift umfasst dadurch wie gewohnt auch die neu angehängten Items.
- Text, Haken, Preis samt Währung und Fälligkeit samt Zone/Kalendertag werden serverseitig verlustfrei aus den geprüften Originalen übernommen. Keine Neuerkennung aus Text, keine Clientrekonstruktion der Inhalte.

### 2. Verbindliche technische Sicherheitsgrenzen

Unabhängig von den Antworten dürfen folgende Regeln nicht entfallen:

1. **Ein fachlicher Commit:** genau eine kurze `BEGIN IMMEDIATE`-Transaktion für Quelländerung, sämtliche Zielitems/-ordnungen, Bildzuordnungen, gewählte Erinnerungsregeln und finales Receipt. Fehler an einem Ziel rollt alle sichtbaren Änderungen zurück. Die vorbereitenden Media-Aufträge sind noch kein fachlicher Transfer.
2. **Prüfung im Commit:** aktive Sitzung inklusive Generation; Quelle und alle Ziele lebend und mit `owner`/`editor`; jede ausgewählte ID lebendes Item genau dieser Quelle; eindeutige Ziel-/Itemmengen; alle Preconditions und Bild-/Vorbereitungsbezüge gültig. Fremd-/fehlender Stream einheitlich `403`, kein Existenzorakel.
3. **Quellschutz:** Quell-Ordnungstoken plus Eintragstoken für exakt die ausgewählten IDs. So scheitert eine zwischenzeitlich geänderte Auswahl oder Quellordnung, aber nicht die Änderung eines unbeteiligten Itemtextes. Bildanhängen/-entfernen muss über den geprüften `changed_revision` erfasst sein. Die eigene persönliche Erinnerung wird separat in den Vorbereitungsstand einbezogen und im Commit verglichen, weil sie keine normale Itemrevision ist.
4. **Zielschutz:** frischer opaker Stream-Precondition je anderem Ziel, im Commit exakt vergleichen. Jede Zwischenmutation dort führt konservativ zu `409`, nicht zu Überschreiben oder stiller Neubasis. Für die Quelle als Ziel gilt nur ihr eben genannter Quellschutz, kein zweiter widersprüchlicher Token. Diese konservative Zielregel ergänzt ADR-30, ohne bestehende Scoped-Mutationen zu verschärfen.
5. **Revisionsfortschritt:** jeden tatsächlich veränderten Stream einmal pro Batch erhöhen (`revision` und `order_revision`), Streamtoken rotieren; neu angelegte/tombstonte Items bekommen dessen neue `changed_revision`. Source-only-Reorder lässt den Inhaltsstand unverändert. Kein Wiederbeleben alter IDs in anderen Streams.
6. **Keine Hash-/Netzwerkoperation unter Schreiblock:** Digests, HMAC-Prüfungen, UUIDs und Media-Arbeit vorher; unter Lock nur Zugriff, vorbereitete Vergleiche und Datenänderungen. Ein Writer bleibt Voraussetzung.
7. **Keine stillen Ausschlüsse:** Bild-/Erinnerungsitems nicht weglassen, Bilder nicht abschneiden. Kapazitäts-/Netzfehler blockieren den gesamten Transfer mit unveränderten Originalen. Große Auswahl nicht in mehrere sichtbare Teiltransfers zerlegen.

### 3. API-first und sichere Ergebnisaufklärung

Neue Cookie-/CSRF-/Origin-geschützte Routen, keine Agenten-/MCP-Erweiterung in diesem Block:

- `POST /v1/streams/:sourceStreamId/item-transfers/prepare`: unveränderlicher Envelope mit `operationId`, `entryIds`, `sourceOrderPrecondition`, `entryPreconditions` (Schlüssel exakt `entryIds`) und `targets` als eindeutige Liste `{ streamId, precondition }`; bei der Quelle wird statt eines zweiten Tokens ihre bereits vorhandene Quellprecondition verwendet. Vor Umsetzung in diskriminierte gemeinsame Schemas und positive/negative Beispiele überführen.
- Prepare prüft zunächst Rechte und Preconditions, friert IDs und Kopierplan ein und erzeugt/validiert Zielobjekte. Antwort `prepared` mit opakem `prepareToken`, aber **kein Erfolgstext „verschoben“**. Keine clientseitigen Inhaltstexte oder fremden Erinnerungen im Plan/Receipt.
- `POST .../item-transfers/commit`: `{ operationId, prepareToken }`, keine neue Zielmenge oder Datenänderung. Der Server nutzt den gebundenen Envelope. Nur der fachliche Commit liefert `applied`. Ohne Bildkopien bleibt derselbe Workflow verwendbar; reine Quellumordnung braucht keine Media-Arbeit.
- `POST .../item-transfers/resolve`: `{ operationId }`; Ergebnis `applied` oder dauerhaft `cancelled`, niemals „nicht gefunden = nicht übertragen“. Unter demselben Writerlock den bereits finalen Zustand liefern oder die noch offene/unbekannte Operation versiegeln. Ein später Prepare-/Commit-Callback darf dann keine Wirkung mehr haben. Aufklärung löst selbst keine Kopien aus.
- `POST .../item-transfers/abort`: gleiche dauerhafte Abbruchbarriere für den bereits bekannten Plan; keine neue Lösch-/Rollbackoperation nach einem angewendeten Transfer.
- Statuslesen, falls für die vorbereitende UI nötig, ist nur eine Momentaufnahme und **keine** Absenzbarriere. Kein Poll darf Prepare/Commit wiederholen.
- `400` für unpassende Mengen/Typen/Tokenform, `401/403` für Sitzung/Zugriff, `409` für Stale/ID-Wiederverwendung/abgelaufenen Plan, `413` für dokumentierte Requestgrenze, vorhandene Quoten-/Mediafehler für Vorbereitung. Jeder definitive Fehler hat unveränderte sichtbare Streams; Transport-/unlesbare Antwort bleibt dagegen unklar.
- Grenzen vor Contractimplementierung an den tatsächlich vorhandenen Batch-/Bodylimits ausrichten; nicht durch stilles Abschneiden erfüllen. Die UI listet alle Ziele, zeigt die Grenze und erlaubt bei zu großer Auswahl keine Bestätigung; eine neue produktseitige Zielgrenze nicht ungefragt einführen.

**Receipts ohne Schema-Erweiterung der alten Antwort:** finales Receipt an der Quelle und dem App-Akteur im vorhandenen `online_results`, mit routenmarkiertem Envelope-Digest, `undo: null` und unverändert gültigem `OnlineResult`. Ein eigenes Transferjournal liefert den neuen Routen Transferstatus und Zielzuordnung, nicht generisches `result_json`. Gleiche Operation mit anderem Envelope → `409`; exakte Wiederholung hat nie zweite Wirkung. Alte Resolver sehen höchstens das weiterhin gültige minimale Ergebnis, nicht den Transferplan. Generische unbekannte Absenzversiegelung und Transferjournal müssen dieselbe Schlüsselidentität atomar berücksichtigen; der neue Commit darf auch nach einem **alten** `resolve` nicht mehr anwenden.

**Entzogener Zugriff:** Prepare/Commit prüfen alle Streams; Resolve benötigt wie ADR-18 weiter gültige Schreibmitgliedschaft der Quelle. Fehlt diese, bleibt der Ausgang für die UI ausdrücklich unklar und darf nicht durch einen neuen Transfer ersetzt werden; kein Receiptinhalt über entzogene Streams. Eine sitzungsbasierte Aufklärung ohne Quellmitgliedschaft wäre eine eigene Rechteentscheidung und ist hier nicht vorgesehen. Zielrechte nach Commit müssen zum Aufklären des minimalen eigenen Ergebnisses nicht fortbestehen; keine neuen Zielinhalte dabei zurückliefern.

### 4. Bilder: empfohlener Weg mit persistenter Vorbereitung

**Empfehlung:** eigene physische Zielkopien, keine konten-/streamübergreifenden gemeinsamen Blobverweise und kein Umbau des bestehenden Bildmodells.

- Quelle als Ziel behält ihre bisherigen Bild-IDs. Jedes andere Ziel bekommt je Bild eine neue ID, gleiche Position, Maße und beide bereits bereinigten WebP-Varianten. Keine erneute verlustbehaftete Kodierung und keine Originalmetadaten beschaffen. Eine neue interne, adressvalidierte Media-Kopieroperation wird benötigt; keine beliebigen URLs oder neue öffentliche Zugriffsrechte.
- Neue Kopien werden dem **übertragenden Konto** für die 300-MB-Quote zugerechnet, nicht dem ursprünglichen Uploader. Die Quelldaten bleiben diesem wie bisher zugerechnet, bis ihr bestehender Lebenszyklus sie freigibt. Das kann vorübergehend doppelten Platz kosten; vollständige Zielquote vor Commit prüfen. Von Nils am 21.11.2026 gewählt (2A).
- Ein persistentes **Transferjournal** bindet Konto/App-Akteur, Quellstream, Operation-ID, Envelope-Digest, Zustand (`preparing`, `prepared`, `applied`, `cancelled`), vorbereitete Item-/Bild-IDs und Kopierbezüge. Keine DDL in diesem Entwurf. Schema 9 enthält diese Besitz-/Abbruchbezüge nicht; Umsetzung bedeutet eine neue vorwärtsgerichtete Migration, Versionsnummer erst bei Integration nach erneutem Kollisionscheck festlegen.
- Vor jedem externen Kopieren Ziel-IDs reservieren und den Plan speichern; nur vollständige bestätigte Paare aus `full` und `thumb` dürfen `prepared` werden. Normale Bildmutationen dürfen planreservierte `staged`-Bilder weder anhängen noch umwidmen. Cleaner und Kopierpfad teilen die Reservationsregeln, auch bei Neustart und abgelaufenen Plänen. Eine rein flüchtige Map reicht nicht.
- Vorbereitung ist an die aktuelle Writer-Epoche gebunden. Neustart/Restore kann einen alten Plan nicht neu committen; final bestätigte Receipts bleiben lesbar. Offene Pläne werden abgebrochen und bereinigt, nicht automatisch fortgesetzt. Gewählte Gültigkeitsfrist vor Implementierung anhand Upload-/Batchgrenzen testen; Ablauf **versiegelt** den Plan, er entfernt nicht seine Replaybarriere.
- Im fachlichen Commit erneut Quelle, alle Ziele, Originalbilder, Planbesitz, Quoten und vollständige Zielpaare prüfen. Danach Zielmetadaten atomar anhängen; erst dann Quelle tombstonen, falls nicht Ziel. Keine externe Arbeit unter Lock.
- Absturz/Abbruch vor Commit: Originale unverändert, keine sichtbaren Zielitems; vorbereitete Objekte sind kontrollierte Aufräumarbeit. Später erfolgreich endende Media-Aufträge eines abgebrochenen Plans dürfen nichts veröffentlichen und werden ebenfalls bereinigt. Angefangene IDs nicht durch TTL-Löschen einer Replaybarriere wiederverwendbar machen.
- Nach Commit sind NAS-/Media-Ausfälle dieselbe explizite Verfügbarkeitsgrenze wie bei normalen Bildern; keine Garantie gegen bereits akzeptierten NAS-Datenverlust erfinden.

Das Journal und die Media-Erweiterung sind **signifikante Architekturarbeit**, kein verstecktes UI-Detail. Eine vollständige Implementierung braucht ein eigenes Vertrags-/Persistenzmodul, Kopier-/Cleanerkoordination und deren Crash-/Race-Tests. Kein neuer Dienst, kein NAS-/Proxyumbau und keine neue Bibliothek sind dafür vorgeschlagen. Weitere Infrastrukturänderungen würden neue Freigabe benötigen.

### 5. Erinnerungen und Autor – offene Produktentscheidungen

**Empfehlung für neue Zielinstanzen:** gemeinsame Erinnerung samt Zone und ausschließlich die persönliche Erinnerung des übertragenden Kontos übernehmen; andere persönliche Erinnerungen niemals lesen/exportieren oder in Zielinstanzen übertragen. Die im Quellstream verbleibenden Originale behalten alle persönlichen Erinnerungen unverändert. Wird die Quelle entfernt, bleiben deren persönliche Zeilen beim Tombstone, sind aber nicht mehr wirksam; andere Mitglieder erhalten im Ziel keine automatisch gesetzte persönliche Erinnerung. Nicht einmal deren Existenz wird dem übertragenden Konto angezeigt.

Neue Zielinstanzen bekommen Aktivierungszeit = fachlicher Commit. Bereits vergangene Termine werden nicht rückwirkend nachgeholt und bereits verschickte Quellpushes nicht allein wegen neuer IDs wiederholt. Geplante zukünftige Erinnerungen bleiben jedoch je Zielinstanz eigenständig: Wer Mitglied mehrerer Ziele ist, kann **mehrere** Pushes erhalten. Die Bestätigung nennt das sichtbar; von Nils am 21.11.2026 so gewählt (3A); bestehende PK-Deduplizierung verhindert diese Vervielfachung nicht. Eine anlassübergreifende Zusammenfassung auf genau einen Push pro Gerät benötigte neue dauerhafte Anlassidentität, veränderte ADR-33 und wäre zusätzliche Architekturarbeit.

Die Originale bei Quelle-als-Ziel bleiben in derselben Identität und mit denselben Aktivierungs-/Deliverydaten; Source-only darf keine Erinnerung neu scharfstellen. Schon beim Relay/Provider befindliche Pushes lassen sich nicht atomar mit SQLite zurückholen. Bestehende letzte Versandprüfung erhalten; diese Grenze offen benennen und in einem kontrollierten Race testen, keine unmögliche Exactly-once-Garantie geben.

**Empfehlung Autor/Datum für neue Zielinstanzen:** übertragendes Konto als `creator_user_id`, Commitzeit als `created_at`, keine Übernahme fremder `created_by_token_id`; Quelle-als-Ziel behält den bestehenden Autor/die Erstellzeit. Damit zeigen Zielblasen tatsächlich denjenigen, der den Eintrag dort angelegt hat, statt fremde Namen ohne deren Zielmitgliedschaft zu verteilen. Erhalt des ursprünglichen Autors wäre eine andere sichtbare, datenschutzrelevante Wahl; Provenienz als neues Feld gehört nicht still in dieses Feature.

### 6. Client, Cache und bestehendes Undo

- Eigener Transferdialog/-zustandsdienst statt weiterer großer Logik im Streameditor. Berührungspunkte klein halten: Auswahlaktion/Öffnen, vorhandene Sitzungs-/Mutationssperre und Cacheinvalidierung. #271 und #272 besitzen ihre jeweiligen UI-Änderungen; bei Integration deren fertige APIs übernehmen, keine fremden Worktrees bearbeiten.
- Alle aktuell beschreibbaren eigenen/geteilten Streams samt Quelle listen, IDs als Identität, case-insensitiver Namensfilter. Gefilterte Zielauswahl bleibt erhalten; Anzahl/Zurücksetzen sichtbar. Bestätigung nennt Quelle, Ziele und Auswirkung auf Originale/Erinnerungen/Bildquote. Gemischte Auswahl mit Überschriften darf nicht still teilweise verarbeitet werden: Aktion mit Hinweis „Nur Listeneinträge auswählen“ sperren; keine ganze Sektion implizit mitnehmen.
- Transfer nur online, mit bestätigter Sitzung und frischen Daten; sperren bei unbestätigter Outbox in **irgendeinem** Stream, offenem Entwurf/Drag/Mutationsausgang und noch aktivem Delete-Undo. Hinweis benennt die Sperre; vorhandenes Undo nicht schließen, ersetzen oder verwerfen. Die vorhandene Queue bleibt erhalten und arbeitet normal weiter; keine Transferqueue.
- Vorbereiten hält die eingefrorene Auswahl und Zielmenge fest. Doppelklick verhindert ein synchron gesetzter Operation-Lock. Ein später Poll aktualisiert nicht den eingefrorenen Envelope. `409` verlangt Neu-Laden und bewusste neue Bestätigung, nie automatisches Neuaufbauen oder Commit-Retry.
- Vor Commit schließt Abbrechen/Escape/Zurück über die Abbruchbarriere und macht keinen fachlichen Transfer. Bei laufendem Commit oder unklarem Ausgang ist „Schließen“ kein Rollback: Status/Operation-Lock sichtbar erhalten und Aufklärung anbieten. Im Dialog klar zwischen „Vorbereiten“, „Verschieben läuft“ und „Ausgang unklar“ unterscheiden. Tastatur-Fokus, History-Layer und Live-Region mit #271 abstimmen.
- Alle Fortsetzungen inklusive Prepare, Mediafortschritt, Resolve, Poll und Cache-Schreiben an Konto, Sitzungsgeneration, ausgewählte Quelle und Operationsidentität binden. Logout/Kontowechsel entsperrt niemals durch eine späte Antwort ein neues Konto; vorhandene Sicherheitsregeln bleiben.
- Nach `applied` zuerst betroffene kontogebundene Eintrags-/Such-/Bild-/Erinnerungscaches invalidieren, laufende ältere Reads über Generation/Refreshnummer einzäunen, dann frische Streamliste und aktive Quelle laden. Fehlendes Reload ändert einen belegten Commit nicht in „fehlgeschlagen“; alte gecachte Quelle nicht als aktuellen Stand zeigen. Bei Zugriffsverlust vorhandenen Cacheentzug erhalten.
- **Kein neues Transfer-Undo** in #273. Ein Transfer-Undo würde alle Ziele, neue Änderungen, Bildkopien und Pushfolgen betreffen; bestehendes Delete-Undo dafür nicht missbrauchen. Aktives Undo im aktuellen Tab blockiert Transfer bis bewusst genutzt/geschlossen/abgelaufen. Ein anderer Tab kann durch echte neue Ordnung ein dortiges Undo wie bisher ungültig machen; das ist keine heimliche clientseitige Löschung des Undo-Zustands.

## Entscheidungen von Nils

Am 21.11.2026 wörtlich: „Alle Annahmen bei dem verschieben Task sind richtig. Jeweils die vorgeschlagene Lösung verwenden.“ Damit gilt für alle vier Fragen Option A (Empfehlung); die Abschnitte 1, 4 und 5 oben sind damit verbindlich, nicht mehr nur Vorschlag. Die jeweiligen B-Optionen sind verworfen. Die Antwort ersetzt nicht das spätere Produktions-Merge-Go für die Migration.

1. **Quelle und mehrere Ziele:** A (empfohlen): Ohne Quelle verschwinden die Originale erst bei vollständigem Erfolg; mit Quelle bleiben sie dort einmal ganz unten; jedes andere Ziel bekommt unabhängige Kopien. B: Quelle immer behalten (dann wäre die Aktion eher „Kopieren“). Bei abweichendem Wunsch vor Implementierung nachschärfen.
2. **Bilder:** A (empfohlen): Bilder vollständig mitkopieren; neue Kopien zählen zu deinem Bildkontingent. Das braucht Vorbereitung und eine Datenbankmigration; bei Platz-/NASfehler bleibt alles unverändert. B: Bildarchitektur zunächst getrennt entscheiden und das **gesamte** Transferfeature zurückstellen, nicht Bilditems still ausnehmen.
3. **Erinnerungen:** A (empfohlen): Gemeinsame und deine eigenen persönlichen Einstellungen in jedes Ziel übernehmen, nie persönliche Einstellungen anderer; keine vergangenen Erinnerungen erneut schicken. Für künftige Termine sind mehrere Pushes möglich, wenn du in mehreren Zielen bist (Bestätigung warnt). B: Höchstens ein Push pro Gerät für zusammengehörige Kopien; zusätzliches Konzept und neue Speicherung nötig, Umsetzung bleibt dafür angehalten. Andere gewünschte Regeln ausdrücklich nennen; kein stilles Weglassen von Erinnerungen.
4. **Name und Alter neuer Zielitems:** A (empfohlen): Dein Name und Zeitpunkt des Verschiebens, Quelle-Originale unverändert. B: Ursprünglicher Autor und Erstellzeit auch im Ziel; zeigt dessen Namen dort möglicherweise neuen Personen. Kein neues Provenienzfeld ohne separate Entscheidung.

## Alternativen

- Clientseitig nacheinander kopieren und löschen: Teilzustände, Datenverlust und Duplikate bei verlorenem ACK; ausgeschlossen.
- Nur bildlose/erinnerungslose Items unterstützen: unerbetene Einschränkung von AC 6; ausgeschlossen ohne neue ausdrückliche Produktentscheidung.
- `entries.stream_id` veränderlich machen: zerstört bestehende Identitätsgrenze und löst Mehrziel-/Bild-/Erinnerungsprobleme nicht; verworfen.
- Zielbilder über Originalstream ausliefern: Rechteweitergabe/Revocation-/Cleanerabhängigkeit; verworfen.
- Neues streamneutrales Blob-/Referenzmodell: könnte physische Kopien sparen, benötigt größere Migration, Referenzzählung/Quote/Purgeänderungen und verändert ADR-31; für diesen Wunsch nicht bevorzugt.
- SQLite-Lock während MinIO-Kopien halten: blockiert den einzigen Writer und erzeugt trotzdem keine verteilte Transaktion; ausgeschlossen.
- Nur flüchtiger Kopierplan und GET-Status: unzureichend für Neustart, späte Callbacks und Absenzbarriere; verworfen.
- Transfer-Undo/Agenten-Write-Endpunkt gleichzeitig: nicht angefordert, zusätzliche Rechte-/Recoveryarbeit; separat.

## Konsequenzen und Freigaben

Der kleine UI-Wunsch ist ein mehrschichtiger Fachblock (Contracts → Journal/Receipt → Media/Cleaner → atomarer Service/API → Sitzungs-/Cachezustand → Dialog). Vorbereitung kann zurückbleibende Objekte erzeugen, aber keine halben sichtbaren Listen. Zustands-/Replaymetadaten sind dauerhaft, gespeicherte Itemtexte im Journal nicht nötig.

Nach Annahme: vorwärtsgerichtete Migration samt befülltem Vorgängerschema, `DEFAULT_MIGRATIONS`, Shapeprüfung, Backupallowlist und Backuptests gemeinsam ändern; Schema-ID erneut gegen Main und parallele Branches prüfen. Alte Binaries sind danach kein Rollback. Vor Produktivmigration Backup und eigenes Merge-Go; anschließend Pi-Backupcheckout aktualisieren. Hier weder Infrastruktur- noch Merge-/Deployfreigabe, keine externen Tracker-/Listenwrites.

## Verifikation

### Tatsächlich ausgeführt (nur Untersuchung/Dokumentation)

- Eigener Worktree `273-stream-transfer` / Branch `feat/273-stream-transfer` von `origin/main` bei `1ac493d`; Rootänderungen sowie #271/#272 nicht angefasst. Issue #273 samt Kommentarliste exakt gelesen. ADR-34/35 waren in `git log --all -- docs/adr/ADR-34* docs/adr/ADR-35*` und bei Dateisuche in den Worktrees unbelegt.
- Node aus `/workspace/projects/tmp/node-v26.13.0-linux-arm64/bin/node --version`: `v26.13.0`. Kein `npm ci`/Produktbuild für den Doku-only-Branch; Formatierung mit vorhandenem gepinntem Repository-Prettier, keine fremden `node_modules` verlinkt.
- `python3 /workspace/projects/tmp/273/probe.py` erfolgreich: reale Migrationen 1–9 über vorhandenen Helfer `scripts.test_backup_snapshot.app_schema`, isolierte SQLite-Datei, `foreign_keys = ON`. Tatsächliche `stream_id`-Änderung scheitert am Identitätstrigger; zweite Bildzuordnung mit gleicher ID scheitert am PK; zwei Deliveryzeilen für dieselbe Geräte-/Zeit-/Artkombination mit **verschiedenen Item-IDs** sind erlaubt; `command_kind = transfer` ist ohne neue Spalte speicherbar. `foreign_key_check` leer, `integrity_check = ok`; temporäre Datenbank automatisch entfernt. Das ist Bestandsnachweis, **kein** Test einer implementierten Transferfunktion.
- Abschlussgates für diese Markdownänderung bestanden: `npm run check:baseline` (8 Baseline-, 35 Regel- und 5 Featurelistenprüfungen plus Agentassetvalidierung), `npm run check:upstream`, gepinntes `prettier --check` auf beiden geänderten Markdowndateien und `git diff --check`. Die Regelprüfung enthält die lokalen ADR-/Instruction-Linkprüfungen. Unabhängiges Architekturreview bleibt Aufgabe des Orchestrators. Kein Produkt-/Browser-/NAS-Test und keine Transferabnahme daraus abgeleitet.

### Vor einer späteren Implementierungsabnahme erforderlich

1. Risk-based RED/GREEN an echter temporärer SQLite/Fastify-Grenze: atomarer Rollback am letzten Ziel, entzogene Quelle/Ziele/Sitzung, veraltete Inhalte/Ordnung/Bilder/eigene Erinnerung, Restore/Neustart, klassische Resolverbarriere und wiederverwendete IDs; Quellenvarianten, exakte Reihenfolge und kompletter Werterhalt.
2. Echte isolierte Media-/API-Integration: beide Varianten, neue IDs, Quote des übertragenden Kontos, unterbrochene Vorbereitung, Cleaner gegen Copy/Attach/Purge, fremdes Anhängen planreservierter Bilder, abgestürzter Writer, verspäteter Kopierabschluss nach Abort/Resolve, fehlendes Objekt und NAS-Ausfall. Keine Behauptung über reales NAS ohne Betriebssmoke.
3. Erinnerungen: eigene/fremde persönliche Werte, gemeinsamer Wert/Zone, bereits gesendeter/vergangener/zukünftiger Anlass, Mitglied mehrerer Ziele, Quelle als Ziel und Inflight-Pushgrenze. Kein unbeabsichtigtes Re-Arm auf Quellreorder; exakte freigegebene Mehrpushregel prüfen.
4. Web-Unit unter `TZ=UTC` und `TZ=Europe/Berlin`; echte Browserläufe für ACK-Verlust vor/nach Commit, Doppelklick, Logout/Kontowechsel, ältere Cacheantwort, Outbox-/Undo-/Entwurfssperren, Fokus/Escape/Zurück und bestehende Suche/Drag/Edit/Delete-Undo. Responsive 320/390/1200, Hell/Dunkel, lange und gleiche Namen, viele Ziele und Leerfilter.
5. Reale lokale Zwei-Konten-API-/Browserintegration mit geteilten Streams und Rechteentzug; vollständiges `npm run check` einmal am fertigen Codeblock; unabhängiges Review; erst anschließend Nils' Telefonabnahme. Keine realen Nutzereinträge übertragen.

## Umsetzung (#273)

Branch `feat/273-stream-transfer`, schichtweise: Verträge (`itemTransfers.targets|prepare|commit|resolve|abort`, `itemTransferApiErrorSchema`), Schema 10 (`item_transfers` als nie gelöschtes Journal, `item_transfer_images` als Kopienreservierung), `apps/api/src/storage/transfers.ts` (je Schritt ein kurzes `BEGIN IMMEDIATE`, keine Krypto- und Media-Arbeit unter dem Lock), `apps/api/src/transfer-routes.ts`, Media-Route `POST /internal/copies/…` (fertige Varianten byte-gleich, keine Neukodierung), Cleaner-Versiegelung abgelaufener Pläne und Web (`item-transfer-{api,model,state,dialog}.ts`, lazy Dialog mit eigener Verlaufsebene, Aktion „Verschieben“ in der Auswahlleiste). Auf Telefonen (≤ 600 px) steht die Auswahlzahl wegen der fünften Aktion in eigener Zeile über den Aktionen. Nach `409` bleibt die Auswahl für die neue bewusste Bestätigung stehen. Details zum Vertrag: [Onlinevertrag](../ONLINE-MUTATIONS.md#verschieben-zwischen-streams-adr-34-273).

## Implementierungspräzisierung: dauerhafte Browser-Recovery (21. November 2026)

Die Ergebnisbarriere aus Abschnitt 3 gilt auch nach gewöhnlichem Reload,
Logout und Kontowechsel: Vor Prepare muss die originale Operation-ID mit Konto,
Quelle und allen gewählten Ziel-IDs erfolgreich in IndexedDB liegen. Nur das
bestätigte gleiche Konto stellt sie wieder her; „Klären“ sendet Resolve mit dieser
Identität, niemals Prepare/Commit erneut. Ohne dauerhaften Recovery-Speicher
bleibt die normale Onlinebedienung möglich, der Transfer wird vor Sendung mit
Speicherhinweis abgewiesen. Recovery enthält keine Texte oder Tokens.

Ein bestätigter terminaler Serverausgang und eine erfolgreiche lokale
Cachebereinigung sind verschiedene Tatsachen. Terminalbestätigung bleibt bei
Bereinigungsfehlern als Metadatum erhalten; alle betroffenen Eintrags-/Bildkopien
und die offene Reservierung werden zusammen atomar bereinigt. Erst dann ist der
Transfer lokal abgeschlossen. Preparefehler/definitive Refusals entfernen die
Reservierung ebenfalls erst nach bestätigter Resolve-/Abbruchbarriere; bei
unerreichbarer Aufklärung oder fehlender Autorität (401/403) bleibt sie offen.

Cachebesitzer, offene Reservierung und Ticketgeneration werden in derselben
Transaktion wie der Cachezugriff geprüft. Der monotone Takt bleibt nach Abschluss
bestehen; eine neue DB erhält eine neue Inkarnation. Tickets werden vor dem
asynchronen Read erfasst, vor Anzeige erneut und beim Persistieren atomar geprüft.
Frische autorisierte Serverreads können während offener Recovery weiter nutzbar
sein, ohne betroffene veraltete Offlinekopien freizugeben. Benachrichtigungen
zwischen Tabs sowie Fokus/Wiederaufnahme veranlassen Invalidierung und Discovery;
sie ersetzen nicht die Transaktionsprüfung.

Bewusste Grenze: Vollständiges Löschen des Site-Speichers vernichtet auch die
lokale Operation-ID; historische exakte Wiederherstellung danach ist nicht
versprochen. Keine Serverdiscovery für andere Geräte und keine neue Sync-Engine.
Mehrtabgarantien betreffen aktuelle Clients, nicht bereits ausgelieferte alte
Versionen; alte Tabs beim Rollout schließen/neu laden. Details und reproduzierbare
Runner: [Recovery-/Cache-Nachweis](../273-transfer-recovery-follow-up.md).

## Referenzen

- [Onlinevertrag](../ONLINE-MUTATIONS.md), [V1-Scope](../V1-SCOPE.md), [Workflow](../WORKTREE-REVIEW-CONVENTIONS.md)
- [ADR-18](ADR-18-online-mutation-results.md), [ADR-24](ADR-24-minimal-offline-outbox.md), [ADR-30](ADR-30-stream-sharing.md), [ADR-31](ADR-31-entry-images.md), [ADR-32](ADR-32-entry-due-date.md), [ADR-33](ADR-33-entry-reminders-web-push.md)
