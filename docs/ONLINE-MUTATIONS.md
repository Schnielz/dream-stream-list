# V1 Onlinevertrag

Für die nachträgliche private Mehrstream-Anlage und Namensmigration siehe [MVP-S1-Vertrag](MVP-S1-STREAMS.md); die hier beschriebenen Eintrags-/Ergebnisoperationen bleiben streamgebunden.

Normativ sind die gemeinsamen Schemata/Typen/Beispiele in `packages/contracts/src/index.ts`, umgesetzt in Fastify und SQLite. [ADR-18](adr/ADR-18-online-mutation-results.md) ist nach unabhängigem Review und gezielter Nachprüfung Accepted. Die historischen `/v1/sync/*`-Routen bleiben contract-only.

## Lesen und Precondition

`GET /v1/streams/:streamId/entries` liefert `StreamEntriesResponse`:

```json
{
  "revision": "0",
  "precondition": "opaque-token",
  "orderRevision": "0",
  "order": [],
  "entries": []
}
```

`order` enthält jede lebende Eintrags-ID genau einmal; Tombstones erscheinen nicht. Numerische Revisionen sind Dezimalstrings, **kein Ersatz** für die opake Precondition. Jeder Writerstart rotiert Precondition-Tokens, auch nach Restore. Ein frisches GET ist vor bewusster Neubearbeitung erforderlich. API und UI verwenden `no-store`.

## Schreiben

`POST /v1/streams/:streamId/mutations` mit Sessioncookie, gleicher Origin, übereinstimmendem CSRF-Cookie und `x-dream-stream-csrf`:

```json
{
  "operationId": "client-generated-unique-id",
  "precondition": "token-from-last-read",
  "command": {
    "kind": "create",
    "type": "item",
    "content": { "text": "Beispiel", "checked": false }
  }
}
```

Befehle:

| kind     | Weitere Felder                                                                                          | Wirkung                                                      |
| -------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `create` | `type: item`, `content: {text, checked, price?, due?, remind?}` oder `type: heading`, `content: {text}` | Server vergibt ID/Erstellzeit, hängt Eintrag an              |
| `edit`   | `entryId`, unveränderter `type`, vollständiges passendes `content`                                      | Nur Inhalt eines lebenden Eintrags; kein Upsert/Typwechsel   |
| `delete` | `entryId`                                                                                               | Tombstone und Entfernung dieser ID aus der Ordnung           |
| `undo`   | `deleteOperationId`                                                                                     | Ausschließlich zugeordneten Delete serverseitig zurücknehmen |

Text nicht leer/blank; Item maximal 2000 Zeichen, Überschrift maximal 200 Zeichen und einzeilig.

**Preis (#202, Schema 5):** Der Inhalt eines `item` hat optional `price: { amountMinor, currency }` – ganze Cent (Ganzzahl 0 bis 99 999 999, nie Gleitkomma) und ein Code aus `PRICE_CURRENCIES` (`EUR`, `USD`, `GBP`, `CHF`; die Liste steht nur in `packages/contracts/src/price.ts`). Überschriften haben keinen Preis. Der Preis gehört wie `checked` zum **vollständigen Inhaltsstand**: `create` und `edit` schreiben Text, Haken und Preis zusammen unter derselben Precondition; ein `edit` ohne `price` entfernt den Preis, ein veralteter Write ändert nichts (409). Undo und Ergebnisdatensätze bewahren ihn mit: der Request-Digest umfasst `price` (dieselbe Operation-ID mit anderem Preis ist ein Konflikt), Undo setzt den gelöschten Eintrag samt Preis zurück. Ungültige Preise (Bruchzahl, negativ, über dem Maximum, unbekannte Währung, Zusatzfelder, `null`, Preis an Überschrift) werden mit `400` abgelehnt. **Fälligkeitsdatum (#125, ADR-32, Schema 7):** Der Inhalt eines `item` hat optional `due` in genau einer von zwei Formen: ein reiner Kalendertag `{ date: 'YYYY-MM-DD' }` oder ein Zeitpunkt `{ at: 'YYYY-MM-DDTHH:MM:00Z', zone }` (UTC, Sekunden immer `00`, `zone` die IANA-Zeitzone der Eingabe, 1–64 Zeichen aus `A–Z a–z 0–9 _ + / -`); Jahre 2000–2099. Überschriften haben kein Datum. Wie der Preis gehört `due` zum **vollständigen Inhaltsstand**: `create`/`edit` schreiben es mit Text, Haken und Preis unter derselben Precondition (klassischer Stream-Token wie Phase-2-Eintragstoken), ein `edit` ohne `due` entfernt es, Undo setzt es mit dem Eintrag zurück, der Request-Digest umfasst es. Das Schema prüft die Form; echte Kalendertage und bekannte Zonen prüft `isValidDue` (`packages/contracts/src/due.ts`) **einmal** am Anfang von `applyGuardedMutation` für alle drei Routen (klassisch, Phase 2, Agent) vor Receipt und Schreibtransaktion: `2026-02-30`, `2025-02-29`, unbekannte Zone → `400 INVALID_REQUEST` ohne Receipt und ohne Teilmutation; beide Formen zugleich, `null`, `24:00`, Sekunden ≠ `00`, Zusatzfelder und `due` an Überschriften lehnt schon das Schema mit `400` ab. Die `CHECK`-Regeln von Schema 7 sind nur letzte Sicherung. Der Server erkennt keine Daten im Text. Die Auto-Erkennung (`detectPrice`, seit #247 auch `extractDue`) läuft **nur in der App beim Anlegen** über die Eingabezeile (Composer, auch Warteschlange; #250: nie im Bearbeiten-Dialog), nie auf dem Server und nie für Agenten; die Suche (`/v1/search`) bleibt reine Textsuche. **Gemeinsame Erinnerung (#262, ADR-33, Schema 8):** Der Inhalt eines `item` hat optional `remind: { before: { value, unit }, zone }` – `unit` `minutes` (0–999, 0 = „zur Fälligkeit“), `hours` (1–999) oder `days` (1–365 Kalendertage bei gleicher Wanduhrzeit), ganze Zahlen; `zone` ist die IANA-Zone des setzenden Geräts (Bezug 09:00 bei einer Kalendertag-Fälligkeit, bei `{ at, zone }` nur mitgeführt), Schema- und Schreibpfadprüfung wie `due.zone`. `remind` gehört wie `due` zum vollständigen Inhaltsstand (gleiche Precondition, Digest, Undo; ein `edit` ohne `remind` entfernt sie). `remind` ohne `due` und unbekannte Zonen ergeben `400 INVALID_REQUEST` ohne Receipt und ohne Teilmutation (dieselbe Fachprüfung am Anfang von `applyGuardedMutation`, alle drei Routen); wer `due` entfernt, muss `remind` mit entfernen. Ein Agenten-Token ohne `edit` (nur `check`) darf `remind` weder setzen noch ändern (`403`). Der Auslösezeitpunkt (`reminderFireAt`, `packages/contracts/src/reminder.ts`) wird nie gespeichert; geändert wird er nur über `due`/`remind`. Composer, Teilen-Menü und Texterkennung setzen nie eine Erinnerung. **Persönliche Erinnerungen** sind kein Inhalt: eigene Routen ohne Precondition, Receipt oder Undo (`GET /v1/streams/:streamId/personal-reminders`, idempotentes `PUT`/`DELETE …/entries/:entryId/personal-reminder`, siehe [API-Verträge](contracts/API-CONTRACTS.md)); sie ändern weder Revision noch Token und liegen nie in der Warteschlange (ADR-24). Die App schreibt erst das `edit`, danach nur bei Änderung die persönliche Erinnerung; scheitert der zweite Schritt, bleibt der Dialog mit „erneut versuchen“ offen (kein automatisches Retry). Zusätzliche Felder, fehlende Checkbox oder falsche Typen werden abgelehnt; keine AJV-Typkonvertierung. Command und erwarteter Token sind unveränderlich für dieselbe Operation-ID. Der gespeicherte SHA-256-Digest bezieht sich auf `JSON.stringify` des validierten Requests einschließlich Feldreihenfolge. Identisches Wiederholen ist nur Ergebnisabruf ohne erneute Wirkung, nicht die UI-Recoverystrategie.

Erfolg `200 OnlineResult`:

```json
{
  "operationId": "client-generated-unique-id",
  "outcome": "applied",
  "precondition": "token-after-commit",
  "undo": null
}
```

Delete liefert statt `null` `{ "deleteOperationId": "client-generated-unique-id", "expiresAt": "2026-10-27T14:00:05.000Z" }`. Die Frist beträgt fünf Sekunden **ab serverseitigem Commitzeitpunkt**, nicht ab Empfang. Prüfung unter dem Schreiblock: `now < expiresAt` und unveränderter Delete-Precondition-Token. Bereits eine Zwischenänderung an einem anderen Eintrag sperrt Undo. Wiederholtes Undo/abgelaufene Frist/zwischenzeitliche Änderung stellt nichts wieder her. Inhalt und ursprüngliche Position stammen ausschließlich vom Server.

## B3: Reihenfolge und Auswahl

`reorder` mit `order: string[]` akzeptiert ausschließlich eine exakte Permutation aller lebenden Stream-IDs. Fehlende, zusätzliche, doppelte oder fremde IDs werden abgelehnt; keine implizite Löschung und keine Inhaltsänderung. `deleteMany` mit nichtleeren, eindeutigen `entryIds` löscht die angegebene Auswahl atomar. Eine unzulässige ID verwirft den gesamten Batch. Ein Undo stellt die gesamte Auswahl samt ursprünglicher Ordnung wieder her; dieselbe Fünfsekundenfrist und Stream-Precondition wie beim Einzeldelete gelten. Alte B2-Einzeldelete-Receipts bleiben lesbar, keine neue Schemaversion.

Beide Befehle nutzen dieselbe Autorisierung, CAS- und Ergebnisaufklärung wie B2. Die UI verändert die bestätigte Liste nicht vor Serverbestätigung. Bei Ablehnung oder unklarem Ausgang bleibt eine sichtbare Aktionsvorschau erhalten. Wiederholtes Laden entsperrt die Aktion nicht; erneutes Speichern erfordert ausdrückliche Prüfung. Neue IDs nach einem Fremdwrite werden nicht still in einen alten Ordnungsentwurf eingefügt: verwerfen und bewusst neu anordnen.

## Geteilte Streams (ADR-30 Phase 1)

Der stream-weite CAS bleibt unverändert: Mitglieder eines geteilten Streams schreiben mit demselben Vertrag, ein Write eines anderen Kontos rotiert den Token für alle. Die App hält ihn per Polling frisch (alle 5 s bei sichtbarer App, sofort bei Fokus/Online; Hintergrund-Refresh ohne Ladezustand, zurückgestellt bei offenem Entwurf, Drag, Dialog oder Write). Nach `409` lädt die App wie bisher neu; ist das Ziel im frischen Stand unverändert (Eintrag gleich, alle Einträge eines Reorder/`deleteMany` noch vorhanden, `create`), bietet sie „Erneut speichern“ als bewusste Bestätigung an – nie automatisches Senden. Ein Undo nach einer Fremdänderung meldet „Nicht mehr möglich: Stream wurde inzwischen geändert“. Ergebnisse, `resolve` und Undo bleiben je Konto und Akteur gebunden; ohne Mitgliedschaft antworten sie `403`.

## Engerer Konfliktumfang (ADR-30 Phase 2, #223)

Zusätzliche Opt-in-Routen nur mit Cookie; alle bisherigen Routen und Schemas (`streams.entries`, `streams.mutate`, `streams.resolve`, alle `agent.*`) bleiben byte-gleich (Hash-Test in `packages/contracts/test/sharing-contracts.test.ts`). Der MCP-Server und `/v1/agent/*` nutzen weiter den Stream-CAS.

- `GET /v1/streams/:streamId/scoped-entries` → `ScopedStreamEntriesResponse`: alle Felder von `StreamEntriesResponse` plus `epoch`, `orderPrecondition` und `entryPreconditions` (genau die IDs aus `order`), aus derselben Lesetransaktion.
- `POST /v1/streams/:streamId/scoped-mutations` mit `ScopedOnlineMutationRequest` → unverändertes `OnlineResult` (`precondition` ist der rotierte Stream-Token). CSRF/Origin, Sitzung, Mitgliedschaft und Rolle wie bei `mutations`.

| Befehl                         | `precondition`                                       | Prüfung unter `BEGIN IMMEDIATE` (sonst `409`, keine Teilwirkung)                                                                    |
| ------------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `create`                       | `{ "scope": "epoch", "epoch" }`                      | aktuelle Prozess-Epoche                                                                                                             |
| `edit`, `delete`, `deleteMany` | `{ "scope": "entries", "entries": { "<id>": "…" } }` | Schlüssel genau die betroffenen IDs (sonst `400`); jeder Eintrag lebt und sein Token ist unverändert                                |
| `reorder`                      | `{ "scope": "order", "order": "…" }`                 | Ordnungstoken unverändert und exakte Permutation der lebenden IDs                                                                   |
| `undo`                         | `{ "scope": "epoch", "epoch" }`                      | Frist läuft; der Delete lief über diese Route und `epoch`/`orderRevisionAfter` aus `undo_json` gleichen Epoche und `order_revision` |

Eine zum Befehl unpassende `precondition`, Zusatzfelder oder ein String-Token ergeben `400`. Tokens sind opak: Die Epoche ist zufällig je Writerstart und nur im Speicher (Neustart oder Restore macht jeden Scoped-Token ungültig, keine Migration); ein Eintragstoken bildet sich aus Epoche, Stream, Eintrag und `entries.changed_revision`, der Ordnungstoken aus Epoche, Stream und `order_revision`. Serverintern hat ein Token die Form `<Revision>-<MAC>` (HMAC-SHA-256 mit einem zufälligen, nur im Speicher gehaltenen Schlüssel je Writerstart über Art, Epoche, Stream, Eintrag und Revision, gekürzt): Die API prüft den MAC **vor** dem Schreiblock und vergleicht darunter nur noch Ganzzahlen (keine Hasharbeit unter dem Schreiblock); auch die Tokens einer Leseantwort entstehen erst nach der Lesetransaktion. Der MAC bindet die Revision an genau Stream und Eintrag, die der Server ausgegeben hat: ein Token eines anderen Eintrags, Streams oder Writerstarts oder eine selbst erhöhte Revision ergibt `409`. Ein Fälschen brächte ohnehin keine zusätzlichen Rechte (Vergleich mit der aktuellen Revision unter dem Lock, ein Mitglied kann jederzeit neu lesen); der MAC hält Tokens nur eindeutig. Inhaltsänderungen (Text, Haken, Preis, Fälligkeitsdatum) erhöhen `order_revision` nicht; `create`, `delete`, `deleteMany`, `reorder` und `undo` schon. Folge: Änderungen an anderen Einträgen stören weder einen Write noch ein Undo; ein Konflikt am selben Eintrag oder an der Ordnung bleibt `409` mit Neuladen und bewusster Prüfung – kein automatisches Mergen.

Ein Delete über `scoped-mutations` speichert im vorhandenen `undo_json` zusätzlich `epoch` und `orderRevisionAfter`. Ein Undo über `scoped-mutations` für einen klassisch gelöschten Snapshot antwortet `409`; die klassische Route prüft jeden Snapshot weiter nach der Stream-Precondition (strenger). Der Requestdigest der Scoped-Route ist `SHA-256("scoped:1\n" + JSON)`: Dieselbe Operation-ID über die andere Route ist ein Konflikt (`409`), `resolve` ist gemeinsam und unverändert. Die Body-Grenze bleibt 16 KB; die App sendet ein sehr großes `deleteMany` deshalb klassisch.

**Ersteller (#232, Opt-in):** `GET /v1/streams/:streamId/scoped-entries?include=creators` liefert `AttributedStreamEntriesResponse`: alle Felder von `ScopedStreamEntriesResponse` plus `creators` – genau die IDs aus `order`, je `{ "self": boolean, "name": "<Benutzername>" }`, aus derselben Lesetransaktion. `self` heißt „angelegt vom angemeldeten Konto“ (auch über dessen Agenten-Tokens, `entries.creator_user_id`); `name` bleibt erhalten, wenn der Ersteller den Stream verlassen hat. Keine Konto-IDs. Nur Mitglieder (sonst `403`, ohne Sitzung `401`). Ohne Parameter bleibt die Antwort byte-gleich (Hash-Test für `scopedStreamEntriesResponseSchema` und die Scoped-Routen in `sharing-contracts.test.ts`); jeder andere Query-Parameter oder Wert ergibt `400`. Klassische und Agenten-Routen ignorieren den Parameter und liefern nie Ersteller. Keine Migration.

**Zurückgestellt:** Der Hinweis „inzwischen von anderen geändert“ am offenen Entwurf (ADR-30 §5, Phase 2) ist nicht umgesetzt; die App stellt den ganzen Hintergrund-Refresh bei offenem Entwurf zurück (strenger, sicher), und eine Fremdänderung am bearbeiteten Eintrag zeigt sich erst beim Speichern als `409` mit „Erneut speichern“ nach bewusster Prüfung.

## Bilder an Einträgen (ADR-31 Phase 1, #267)

Eigene Routen nur mit Cookie; Eintrags-, Mutations-, Resolve- und alle Agentenantworten bleiben byte-gleich (Hash-Test in `sharing-contracts.test.ts`). Bilder hängen nur über den Index und `image-mutations` an Einträgen; `edit` lässt sie unberührt. Fehler im eigenen Umschlag `imageApiErrorSchema` (gemeinsame Codes plus `NOT_FOUND`, `IMAGE_ID_CONFLICT`, `QUOTA_EXCEEDED`, `IMAGE_UNSUPPORTED`, `IMAGE_INVALID`, `BUSY`, `IMAGE_STORAGE_UNAVAILABLE`, `REQUEST_TIMEOUT`); Meldungen nennen nie Dateinamen, Schlüssel, Endpunkte oder Zugangsdaten. `streamId` in Bildpfaden hat die Serverform `stream-<uuid>`, `imageId` ist eine vom Client gewählte UUID (sonst `400`).

- `PUT /v1/streams/:streamId/images/:imageId`, Körper = Rohbytes (`image/jpeg|png|webp`, höchstens 10 MiB; maßgeblich sind die Magic Bytes, Abweichung `415`), CSRF/Origin, Eigentümer oder `editor`. Reihenfolge: Sitzung/Mitgliedschaft (`401`/`403`) → 60 Uploads je Konto und Stunde (`429` mit `Retry-After`) → `Content-Length` (`413`) → Kontingent 300 MB (`409 QUOTA_EXCEEDED`) → Slot (2 gesamt, 1 je Konto, sonst `503 BUSY`, `Retry-After: 5`) → ID-Prüfung und -Reservierung **vor** jedem `media`-Aufruf → Körper gestreamt an `media` (Hash nebenbei, Leerlauf 10 s/gesamt 60 s → `408 REQUEST_TIMEOUT`) → `media` schreibt beide Objekte → `BEGIN IMMEDIATE` prüft Sitzung, Mitgliedschaft, Stream und Kontingent erneut und legt die Zeile `staged` an → `201 { imageId, width, height }`. Scheitert der Commit, löscht die API nur die eigenen Objekte und antwortet passend. Ist die ID vergeben (jeder Stream, jedes Konto) oder gerade in Verarbeitung: `409 IMAGE_ID_CONFLICT` ohne `media`-Aufruf; nur derselbe Uploader mit gleichem Stream, gleichem Inhalt und Zustand `staged`/`attached` erhält `200` (idempotente Wiederholung ohne neue Kodierung). NAS/MinIO weg: `503 IMAGE_STORAGE_UNAVAILABLE`, keine Zeile.
- `GET /v1/streams/:streamId/images/:imageId?variant=thumb|full` (Standard `full`): jede Mitgliedsrolle; `attached` an lebendem Eintrag für alle Mitglieder, `staged` nur für den Uploader, sonst einheitlich `404` (auch fremder Stream, gelöschter Eintrag, `detached`, `purged`). Bytes gestreamt mit `Content-Type: image/webp`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, no-store`, `Vary: Cookie`. Nicht gecacht und NAS weg: `503`.
- `GET /v1/streams/:streamId/images` → `{ revision, images: [{ entryId, imageId, position, width, height }] }`, nur `attached` an lebenden Einträgen, aus einer Lesetransaktion.
- `POST /v1/streams/:streamId/image-mutations` → unverändertes `OnlineResult` (`undo: null`), CSRF/Origin, Eigentümer oder `editor`. `createWithImages { type: 'item', content, imageIds[1..4] }` mit `{ scope: 'epoch' }` legt Eintrag und Anhänge in einer Transaktion an (die `entryId` findet die App über den Index). Der `content` folgt denselben Regeln wie `create`, einschließlich gemeinsamer Erinnerung `remind` (ADR-33, Schema 9): ohne `due` ergibt `remind` `400`, ohne dass ein Bild angehängt wird. `attach`/`detach { entryId, imageId }` mit dem Eintragstoken genau dieses Eintrags (andere Schlüssel `400`); beide erhöhen `entries.changed_revision` und `streams.revision` wie `edit`, nicht `order_revision`. Anhängen nur eigener `staged`-Bilder desselben Streams an lebende Items, höchstens 4 (freie Position wird genutzt, keine Umnummerierung); `detach` darf jedes Mitglied mit Schreibrecht, ohne Rückweg und ohne Undo. Jede andere Lage: `409` ohne Teilwirkung. Ergebnisse in `online_results` (`command_kind` `images:…`, Digest `SHA-256("images:1\n" + JSON)`), `resolve` über die bestehende Route; dieselbe Operation-ID mit anderem Körper `409`.
- Unklarer Ausgang: weder `PUT` noch `image-mutations` blind wiederholen; prüfen per `GET …/images/:imageId` bzw. `resolve`/Index. Bilder liegen nicht in der Warteschlange (ADR-24).

## Verschieben zwischen Streams (ADR-34, #273)

Eigene Routen nur mit Cookie, CSRF und Origin; Eintrags-, Mutations-, Resolve-, Bild- und Agentenantworten bleiben byte-gleich. Fehler im Umschlag `itemTransferApiErrorSchema` (gemeinsame Codes plus `QUOTA_EXCEEDED`, `IMAGE_STORAGE_UNAVAILABLE`). Körper höchstens 16 KiB; je Vorgang höchstens 1000 Einträge und 1000 Ziele.

- `GET /v1/streams/:sourceStreamId/item-transfers/targets`: alle beschreibbaren Streams (Eigentümer oder `editor`) mit frischem, opakem Streamtoken; die Quelle ist dabei (erkennbar an `sourceStreamId`, ihr Token wird nie benutzt).
- `POST …/item-transfers/prepare` `{ operationId, entryIds, sourceOrderPrecondition, entryPreconditions, includeSource, targets: [{ streamId, precondition }] }`: friert den Umschlag ein, reserviert und kopiert Bilder (fertige Varianten, keine Neukodierung) **außerhalb** des Schreiblocks und antwortet `{ outcome: 'prepared', prepareToken, expiresAt, imageCopies }`. Sichtbar ändert sich nichts. Die Quelle als Ziel heißt `includeSource: true`, nie zweites Token; ihre Einträge wandern dann einmal ans Ende in Quellreihenfolge. Kontingent zu klein: `409 QUOTA_EXCEEDED`, NAS weg: `503 IMAGE_STORAGE_UNAVAILABLE` – beide versiegeln den Vorgang ohne Änderung.
- `POST …/item-transfers/commit` `{ operationId, prepareToken }`: **ein** `BEGIN IMMEDIATE` schreibt Quelle und alle Ziele oder nichts. Geprüft werden darunter Sitzung, Rollen, Ordnungs- und Eintragstokens der Quelle sowie das Streamtoken jedes Ziels; jede Zwischenänderung ergibt konservativ `409` (Neu laden, bewusst neu bestätigen). Ohne Quelle als Ziel werden die Originale gelöscht (Tombstones). Kopiert werden nur die eigenen persönlichen Erinnerungen des Verschiebenden; Aktivierungszeit ist der Commit.
- `POST …/item-transfers/resolve` `{ operationId }`: Antwort auf einen unklaren Ausgang (`applied` oder `cancelled`); ein noch offener Plan wird dabei versiegelt. `POST …/item-transfers/abort` versiegelt ausdrücklich.

Quittung: gewöhnliches minimales `OnlineResult` in `online_results` (`undo: null`, `command_kind = 'transfer'`, Schlüssel `(Konto, Quellstream, '', operationId)`); dieselbe ID mit anderem Umschlag ergibt `409`. Das Journal `item_transfers` (Schema 10) hält nur IDs, Revisionen und eigene Erinnerungswerte, nie Eintragstexte, und wird nie gelöscht. Was den Schlüssel versiegelt – generisches `…/mutations/resolve`, Transfer-Resolve/-Abort, Ablauf nach 15 Minuten im Cleaner, Writerneustart oder ein endgültiger Fehler – beendet den offenen Plan in derselben Transaktion; ein späterer Commit wendet nichts mehr an. Bildkopien eines Plans (`item_transfer_images`) sind bis zum Commit für `image-mutations` gesperrt; verworfene Kopien räumt der Cleaner, sonst der 48‑h‑Waisenlauf. Der Client wiederholt nie automatisch; ein unklarer Ausgang bleibt sichtbar, bis er geklärt ist.

## Aufklärung statt blindem Retry

Bei Netzwerkfehler, Timeout, verlorenem ACK, 5xx oder nicht eindeutig validierbarer Antwort bleibt die Operation unbestätigt. Keine weitere kollidierende Mutation und kein automatisches Replay beim Wiederverbinden.

`POST /v1/streams/:streamId/mutations/resolve` mit `{ "operationId": "..." }`, derselben Konto-/Streamberechtigung und CSRF/Origin:

- Vorhandener Ergebnisdatensatz: exakt zugeordnetes `OnlineResult`, auch nach späteren Änderungen/Neustart. Das Ergebnis beschreibt die historische Operation, **nicht** den neuesten Streamzustand; danach autoritativ lesen.
- Kein Ergebnisdatensatz: atomar als `cancelled` versiegeln und `OnlineResult` mit `outcome: cancelled`, aktuellem Token und `undo: null` liefern. Ein verspätetes Original erhält ebenfalls `cancelled` und mutiert nichts. Erst diese Barriere beweist Nichtausführung, nicht eine leere GET-Abfrage.
- Fehler/uneindeutige Antwort: unbestätigt und gesperrt bleiben. Kontowechsel/Logout verwirft alte UI-Callbacks und entfernt private Daten.
- Akteur ([ADR-28](adr/ADR-28-agent-tokens-mcp.md) §4): Ergebnisdatensätze, Wiederholung, `resolve` und `undo` gelten je Akteur – App-Sitzung oder ein Agenten-Token (`/v1/agent/streams/:streamId/mutations` und `…/resolve`, gleiche Schemata). Gleiche Operation-IDs verschiedener Akteure beeinflussen sich nicht; niemand versiegelt oder widerruft die Operation eines anderen Akteurs.

Die UI validiert Result-Schema und Operation-ID, erhält unbestätigte Texte/Checkboxwerte als sichtbaren Entwurf und lädt nach bestätigtem Ergebnis neu. Ein stale/abgelehnter Entwurf wird nicht automatisch gemergt oder erneut gesendet; aktueller Inhalt und Entwurf müssen ausdrücklich geprüft werden. Ist der Read nicht möglich, bleiben weitere Writes bis zu einem erfolgreichen Read gesperrt.

Entwürfe und unklare Schreiboperationen liegen **nur im Tab-Speicher**, nicht in einer Offlinequeue. `beforeunload` warnt vor Verlassen mit Entwurf/ausstehendem/unklarem Write; bewusstes Verlassen, Browserabsturz oder Logout kann diesen lokalen Entwurf entfernen. Logout/Kontowechsel entfernt private Entwürfe absichtlich. Keine Crash-/Offline-Durabilitygarantie für Entwürfe. Seit [ADR-24](adr/ADR-24-minimal-offline-outbox.md) Phase 1 speichert ein Lesecache bestätigte Streams und Einträge je Konto in IndexedDB (keine Tokens, keine Precondition); er ist nie Grundlage eines Writes und wird beim Logout gelöscht.

## Fehlervertrag

| Status                | code                                         | Wirkung                                                                                                                        |
| --------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 400 / 413             | `INVALID_REQUEST`                            | Schema/Größe abgelehnt, keine Mutation                                                                                         |
| 401                   | `UNAUTHENTICATED`                            | Kein gültiges Cookie, widerrufen/abgelaufen oder falsche Sitzungsgeneration                                                    |
| 403                   | `FORBIDDEN`                                  | Origin/CSRF, fremder Stream, beendete Mitgliedschaft oder keine Schreibrolle                                                   |
| 409                   | `CONFLICT`                                   | Stale Token, unerlaubter Typwechsel, fehlender/gelöschter Eintrag, ID-Reuse oder unzulässiges Undo; atomar ohne Domainänderung |
| 500 / Transportfehler | `INTERNAL_ERROR` / kein belastbares Ergebnis | Ausgang nicht aus dem Fehler ableiten; aufklären                                                                               |

Alle Fach-/Rechteprüfungen erfolgen gemeinsam mit Mutation/Ergebnis in einer kurzen SQLite-Transaktion. Kein Hashing von Passwörtern und kein Netzwerkzugriff unter Schreiblock. Requestdigest ist begrenzt auf den kleinen validierten JSON-Request. Ein Backendwriter, bestehende sichere Authentifizierung und Kontentrennung bleiben Voraussetzung.

## Prüfung und Grenzen

`apps/api/test/v1-mutations.test.ts`, `apps/web/src/app/online-state.spec.ts` und `e2e-real/mutations.spec.ts` sind ausführbare Nachweise; für Phase 2 `apps/api/test/scoped-mutations.test.ts`, `apps/web/src/app/scoped-session.spec.ts` und `e2e-real/sharing.spec.ts`. Für Bilder (ADR-31 Phase 1) `apps/api/test/images-upload.test.ts`, `images-mutations.test.ts`, `images-cleaner.test.ts` und `media-server.test.ts` mit echtem `media`-Prozess und S3-Attrappe. `npm run test:e2e:real` nutzt echte API/SQLite über isoliertes lokales HTTPS, keine synthetischen API-Responses. Die Tests ersetzen weder unabhängiges Review noch privaten Zielbetrieb/Backup-/Restorefreigabe oder echten Galaxy-/Vivaldi-/Gboard-Smoke. Schema 2 hat keine Downmigration; alter B1-Code verweigert die neuere Datenbank. Keine Infrastrukturänderung oder Deploymentfreigabe durch diesen Vertrag.
