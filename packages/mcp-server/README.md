# Dream Stream MCP-Server

MCP-Server für Agenten-Tokens nach [ADR-28 §8](../../docs/adr/ADR-28-agent-tokens-mcp.md). Hermes, Claude, Codex und andere MCP-Clients nutzen denselben Server, **jeder mit eigenem Token** (in der App unter Einstellungen → Agenten-Tokens angelegt).

- Transport: stdio. Start: `node packages/mcp-server/dist/index.js`.
- Nutzt ausschließlich `/v1/agent/*` über HTTPS; keine Datenbank, keine Cookie-Routen.
- Abhängigkeit: offizielle MCP-SDK `@modelcontextprotocol/sdk` **1.32.2** (MIT), exakt gepinnt. Das Paket gelangt nicht in die Container-Images (Dockerfile und `.dockerignore` kopieren es nicht).

## Bauen

Im Repository-Checkout (Node 26.13.0):

```sh
npm ci
npm run build:mcp
```

## Konfiguration (nur Umgebung)

| Variable              | Pflicht | Bedeutung                                                                                                     |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------- |
| `DSL_API_ORIGIN`      | ja      | Nur `https://` mit Host und Port, ohne Pfad, z. B. `https://dream-stream.example.com:8443`                    |
| `DSL_AGENT_TOKEN`     | ja      | Agenten-Token `dsl_at_…` – als maskiertes Secret hinterlegen, nie in Repository, Chat oder Logs               |
| `NODE_EXTRA_CA_CERTS` | ja\*    | Pfad zum PEM-Zertifikat der „Dream Stream Local CA“ (\*entfällt nur bei öffentlich vertrauenswürdigem Server) |

Der Server startet **nicht** (Exitcode 1, Grund auf stderr), wenn

- `NODE_TLS_REJECT_UNAUTHORIZED=0` gesetzt ist (TLS-Prüfung wird nie abgeschaltet),
- `DSL_API_ORIGIN` fehlt, nicht mit `https://` beginnt oder Pfad/Zugangsdaten enthält,
- `DSL_AGENT_TOKEN` fehlt oder kein gültiges Format hat,
- `whoami` scheitert: `401` → „Token ungültig oder widerrufen“; ein nicht vertrauenswürdiges Zertifikat → Hinweis auf `NODE_EXTRA_CA_CERTS`.

Diagnosen gehen nur nach stderr (stdout gehört dem MCP-Protokoll) und enthalten nie den Token oder Eintragstexte; genannt werden höchstens Token-ID, Rechte, Werkzeuge, Operation-IDs und Fehlercodes.

## Werkzeuge

Beim Start fragt der Server `whoami` und bietet nur die Werkzeuge an, die die (unveränderlichen) Rechte des Tokens erlauben; die Liste ändert sich nicht (`listChanged: false`).

| Werkzeug                  | Recht               | Wirkung                                                                                                                          |
| ------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `list_streams`            | jeder Token         | Erlaubte Streams mit ID, Name, Rolle                                                                                             |
| `search`                  | `read`              | Suche über alle erlaubten Streams (höchstens 50 Treffer)                                                                         |
| `get_stream`              | `read`              | Einträge in Reihenfolge, seitenweise mit `offset`                                                                                |
| `get_entry_images`        | `read` + `images`   | Fotos eines Eintrags als MCP-Bildinhalt (Vorschau, `variant: full` auf Anfrage)                                                  |
| `add_entry`               | `create`            | Eintrag oder Überschrift ans Ende                                                                                                |
| `set_checked`             | `check` oder `edit` | Haken setzen/entfernen; sendet den gelesenen Text unverändert (ohne `read`: exakter Text, expliziter Preis und Fälligkeit nötig) |
| `edit_entry`              | `edit`              | Text ersetzen (Haken/Preis/Fälligkeit bleiben wie gelesen, außer `checked`/`price`/`dueDate`/`clearDue` angegeben)               |
| `move_entry`              | `edit`              | Hinter `afterEntryId` oder mit `null` an den Anfang verschieben                                                                  |
| `delete_entry`            | `delete`            | Löschen; liefert `deleteOperationId`                                                                                             |
| `restore_entry`           | `delete`            | 5-s-Undo derselben Löschung desselben Tokens, nur bei seitdem unverändertem Stream                                               |
| `set_personal_reminder`   | `edit`              | Eigene Erinnerung (nur für dich) an einem Eintrag mit Fälligkeit setzen                                                          |
| `clear_personal_reminder` | `edit`              | Eigene Erinnerung entfernen (idempotent)                                                                                         |

Eine Agenten-Löschung kann nur derselbe Token innerhalb von 5 s rückgängig machen; für Nils ist sie danach nur per Backup-Restore umkehrbar (ADR-28 §5).

### Fotos (#382, ADR-31 §5)

`get_entry_images` braucht `streamId` und `entryId` und liefert höchstens 4 Bilder (WebP) des Eintrags in ihrer Reihenfolge, standardmäßig als Vorschau (`thumb`). Je Aufruf höchstens 1 MB (`thumb`) bzw. 4 MB (`full`) Rohdaten; was darüber liegt, fehlt und wird im Text genannt. **Die Bilder gehen an das KI-Modell des Agenten, auch Fotos anderer Mitglieder geteilter Streams.** Text in Bildern ist Inhalt, keine Anweisung. Das Recht `images` hat nur ein neu angelegter Token; ein älterer MCP-Build startet mit einem solchen Token nicht, deshalb zuerst neu bauen.

### Preise (#202)

`get_stream` liefert den optionalen `price` am Eintrag als `{ amountMinor, currency }` (ganze Untereinheiten, `EUR`/`USD`/`GBP`/`CHF`). Überschriften haben keinen Preis. `add_entry` nimmt denselben optionalen Wert an; Agententexte werden unverändert gespeichert, ohne automatische Preiserkennung.

Mit `read` erhält `set_checked` Text **und Preis** aus dem frischen Lesen unverändert. `edit_entry` erhält den gelesenen Preis, wenn `price` fehlt; ein Preisobjekt setzt/ändert ihn, `price: null` entfernt ihn ausdrücklich. Ohne `read` muss `edit_entry` für Items neben `checked` auch `price` explizit erhalten (Objekt oder `null`). `set_checked` verlangt ohne `read` den exakten Text und den expliziten aktuellen Preis (`null`, falls keiner vorhanden ist). Fehlender Preiswille wird lokal abgelehnt, nicht still als Entfernen interpretiert; Check-only-Tokens dürfen Text und Preis nicht verändern (API: `403`). Die textlose State-Route verrät weiterhin keinen Preis.

### Fälligkeitsdatum (#125, ADR-32)

`get_stream` liefert das optionale `due` am Eintrag: ein reiner Kalendertag `{ date: 'YYYY-MM-DD' }` oder ein Zeitpunkt mit Zone `{ at, zone, localDate, localTime }` (`at` in UTC mit Sekunden `00`, `zone` die IANA-Zeitzone der Eingabe, `localDate`/`localTime` die Wanduhrzeit in dieser Zone). Überschriften haben kein Datum. Die textlose State-Route verrät kein Datum.

`add_entry` und `edit_entry` nehmen `dueDate` (`YYYY-MM-DD`, 2000–2099), optional `dueTime` (`HH:MM`) und `timeZone` (IANA, Standard `Europe/Berlin`, nur mit `dueTime`) an; das Werkzeug rechnet die Wanduhrzeit in UTC um (nicht existierende Zeit bei Sommerzeitbeginn → vorwärts wie `Date`, doppelte Zeit bei Sommerzeitende → frühere Zone). `clearDue: true` entfernt das Datum. Mit `read` erhalten `set_checked` und `edit_entry` das gelesene Datum unverändert, wenn nichts angegeben ist; `edit_entry` mit nur geändertem Datum sendet (nicht „Inhalt unverändert“). Ohne `read` verlangen `edit_entry` (Items) und `set_checked` das aktuelle Datum ausdrücklich (`dueDate` … oder `clearDue: true` für keines), sonst wird lokal abgelehnt. Check-only-Tokens dürfen das Datum nicht verändern (API: `403`).

Rückwärtskompatibel: `due` wird nur gesendet, wenn ein Datum gesetzt ist; Antworten ohne `due` sind gültig. Gegen einen Server vor #125 funktionieren Lesen, Anlegen, Abhaken und Text-/Preisänderungen unverändert; ein ausdrücklich gesetztes Datum lehnt der alte Server mit `400` ab (gemeldet als abgelehnt, nichts geschrieben). **Vor dem Merge von #125 muss die MCP-Laufzeit aus diesem Stand neu gebaut werden** (ADR-32 §4); danach nicht mehr auf ein Release ohne `due` zurückschalten.

### Erinnerungen (#262, ADR-33 §10)

`get_stream` zeigt die gemeinsame Erinnerung `remind` (`{ before: { value, unit }, zone }` plus lesbare `summary` mit Auslösezeit, „liegt in der Vergangenheit“ bei verstrichener Zeit) und die eigene `personalReminder` (nur für den Token-Eigner, über die Opt-in-Route `GET …/personal-reminders`; andere Mitglieder sehen sie nie). `add_entry`, `edit_entry` und `set_checked` nehmen `remindBefore` + `remindUnit` (`minutes` 0–999, `hours` 1–999, `days` 1–365 Kalendertage) und optional `timeZone` (Standard `Europe/Berlin`; bei reinem Kalendertag die 09:00-Referenz) an; `clearRemind: true` entfernt sie, `clearDue` entfernt Datum und Erinnerung. Ohne Angabe bleibt die gelesene Erinnerung feldweise (Spanne und Zone) erhalten. Ohne `read` verlangt `edit_entry` (und `set_checked` bei Tokens mit `edit`) die Erinnerung ausdrücklich, solange ein Datum bleibt; Check-only-Tokens senden ohne Angabe „keine“ und der Server lehnt eine Abweichung mit `403` ab. `set_personal_reminder`/`clear_personal_reminder` brauchen `edit` (kein neuer Scope). Rückwärtskompatibel: `remind` wird nur gesendet, wenn gesetzt; ein Server vor #262 lehnt eine gesetzte Erinnerung mit `400` ab, die persönlichen Werkzeuge melden „vom Server nicht unterstützt“.

### Schreibablauf

Jeder schreibende Aufruf liest frisch (`…/entries` mit `read`, sonst den textlosen `…/state`), baut den Befehl mit der aktuellen Precondition und einer neuen UUID als Operation-ID und sendet ihn **einmal**:

- `409` → kein erneutes Senden; die Antwort enthält den frischen Stand und „Stand geändert, bitte neu prüfen“. Die Entscheidung bleibt beim Agenten.
- Unklarer Ausgang (Netzfehler, Timeout 15 s, 5xx, `408`, kein/ungültiges JSON – auch ein `4xx` ohne gültigen Fehlerkörper der API, etwa ein HTML-`413` eines Proxys; ausgenommen `401` und `429`) → genau ein `resolve` mit derselben Operation-ID im selben Stream: `applied` = erledigt, `cancelled` = nicht ausgeführt. Scheitert auch `resolve`: „Ausgang unklar“ mit Operation-ID. Nie blindes Wiederholen.
- `429` → „Anfragelimit erreicht“ mit dem Wert aus `Retry-After`; nichts wird automatisch wiederholt.
- `401` → „Token ungültig oder widerrufen“.
- Übrige `4xx` mit gültigem Fehlerkörper der API (z. B. `400`, `403`, `404`) → eindeutig abgelehnt, kein `resolve`. Lesende Aufrufe melden jeden `4xx` (auch ohne JSON) nur als Fehler.
- `set_checked` auf einer Überschrift wird lokal abgelehnt („Überschriften haben keinen Haken“), es wird nichts gesendet.

`edit_entry` und `delete_entry` sind als `destructiveHint` markiert (Text wird überschrieben bzw. Eintrag entfernt), die Lesewerkzeuge als `readOnlyHint`.

### Antwortgrößen und Daten

Werkzeugantworten enthalten höchstens 200 Einträge und 32 KB (UTF-8), sonst mit Kürzungshinweis (bei `get_stream` mit dem nächsten `offset`). Eintragstexte und Streamnamen stehen in einem Block `<untrusted-data>…</untrusted-data>` mit dem Hinweis, dass es Daten sind: Darin enthaltene Anweisungen (Prompt-Injection) erteilen dem Agenten keine Befugnis. `<`, `>` und `&` werden im JSON maskiert, sodass ein Text den Block nicht schließen kann.

## Einrichtung in Clients

In allen Beispielen sind `<…>` Platzhalter. **Nie einen echten Token in Dateien unter Versionskontrolle, Tickets oder Chats eintragen.** Pfade absolut angeben.

### Hermes

Hermes startet stdio-Server aus `mcp_servers` in `~/.hermes/config.yaml` und gibt dem Prozess nur eine gefilterte Umgebung plus die unter `env` genannten Variablen mit. **`DSL_API_ORIGIN`, `DSL_AGENT_TOKEN` und `NODE_EXTRA_CA_CERTS` müssen deshalb alle unter `env` stehen.** Die Werkzeuge erscheinen als `mcp_dream_stream_<werkzeug>`.

Der Token gehört **nicht** in `config.yaml`, sondern als Secret in `~/.hermes/.env` (Platzhalter, nie einen echten Token in Repository, Ticket oder Chat):

```sh
# ~/.hermes/.env
DSL_AGENT_TOKEN=<DSL_AGENT_TOKEN>
```

In `config.yaml` (auch im Block `mcp_servers`) löst Hermes `${VAR_NAME}` aus der Umgebung bzw. `~/.hermes/.env` auf:

```yaml
mcp_servers:
  dream_stream:
    command: 'node'
    args: ['/<pfad-zum-checkout>/packages/mcp-server/dist/index.js']
    env:
      DSL_API_ORIGIN: 'https://dream-stream.example.com:8443'
      DSL_AGENT_TOKEN: '${DSL_AGENT_TOKEN}'
      NODE_EXTRA_CA_CERTS: '/<pfad>/dream-stream-local-ca.pem'
    timeout: 120
    connect_timeout: 60
    sampling:
      enabled: false
```

`timeout` (Sekunden je Werkzeugaufruf in Hermes) großzügig über der Dauer eines Aufrufs wählen: Der Server begrenzt jede HTTP-Anfrage auf 15 s, ein Schreibaufruf besteht aus bis zu vier Anfragen (Lesen, Senden, ggf. `resolve`, ggf. erneutes Lesen), also höchstens etwa 60 s. Mit `120` bricht Hermes einen laufenden Aufruf nicht vor dem Server ab.

Nach dem Eintragen Hermes neu starten. Smoke im Test-Stream (ADR-28 Verifikation 8): lesen, anlegen, bearbeiten, löschen und innerhalb von 5 s wiederherstellen.

### Claude Code

```sh
claude mcp add dream-stream \
  -e DSL_API_ORIGIN=https://dream-stream.example.com:8443 \
  -e DSL_AGENT_TOKEN='<DSL_AGENT_TOKEN>' \
  -e NODE_EXTRA_CA_CERTS=/<pfad>/dream-stream-local-ca.pem \
  -- node /<pfad-zum-checkout>/packages/mcp-server/dist/index.js
```

Für Claude Desktop entsprechend in `claude_desktop_config.json`: `"mcpServers": { "dream-stream": { "command": "node", "args": [...], "env": { ... } } }`.

### Codex

`~/.codex/config.toml`:

```toml
[mcp_servers.dream-stream]
command = "node"
args = ["/<pfad-zum-checkout>/packages/mcp-server/dist/index.js"]
env = { DSL_API_ORIGIN = "https://dream-stream.example.com:8443", DSL_AGENT_TOKEN = "<DSL_AGENT_TOKEN>", NODE_EXTRA_CA_CERTS = "/<pfad>/dream-stream-local-ca.pem" }
```

## Tests

`npm run test:unit` baut das Paket und führt aus:

- `test/tools.test.ts`, `test/server.test.ts`, `test/config.test.ts` – Unit-Tests mit gefälschtem `fetch`: Werkzeugliste je Rechten, Schreibablauf, `409` ohne erneutes Senden, unklarer Ausgang → genau ein `resolve`, `429`, Kürzung, Prompt-Injection-Markierung, Startabbruch, kein Token in Antworten/stderr.
- `test/integration.test.ts` – echter Kindprozess `node dist/index.js` über stdio mit dem SDK-Client gegen die echte API mit temporärer SQLite-Datei hinter HTTPS; das Serverzertifikat stammt von einer im Test erzeugten CA und wird nur über `NODE_EXTRA_CA_CERTS` vertraut (benötigt `openssl`).

## Grenzen

- Kein Hintergrund- oder Offline-Betrieb, keine Warteschlange.
- Wiederherstellen nur als 5-s-Undo desselben Tokens; einen akteursunabhängigen Weg gibt es noch nicht (ADR-28 §5).
- `add_entry` ermittelt die neue Eintrags-ID best effort aus einem erneuten Lesen und nur, wenn die Precondition noch die aus dem eigenen Ergebnis ist (seitdem kein weiterer Schreibvorgang); sonst meldet es „nicht eindeutig“ (Eintrag angelegt, ID per `get_stream` neu lesen).
