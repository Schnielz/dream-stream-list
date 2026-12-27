# ADR-28 – Agenten-Tokens mit Rechten pro Token und MCP-Server

**Status:** Accepted – Entscheidungen von Nils am 12. November 2026 (siehe „Entscheidungen von Nils“); Löschen nach Variante A  
**Datum:** 2026-11-12  
**Entscheidungsgrundlage:** Issue [#180](https://github.com/Schnielz/dream-stream-list/issues/180) (Wunsch Nils, 12. November 2026: „Die Umsetzung erfolgt später; vorher ADR“), [ADR-12](ADR-12-cookie-auth-security.md), [ADR-18](ADR-18-online-mutation-results.md), [ADR-20](ADR-20-private-multiple-streams.md), [ADR-23](ADR-23-vpn-first-minimal-offline.md), [ADR-24](ADR-24-minimal-offline-outbox.md), [ADR-27](ADR-27-cross-stream-search.md); Code-Stand `main` bei `cbdc152`  
**Supersedes / Superseded by:** keine. Ergänzt ADR-12 um einen zweiten, getrennten Authentifizierungsweg; die Cookie-/CSRF-/Origin-Regeln der App bleiben unverändert.

**Ergänzt durch:** [ADR-30](ADR-30-stream-sharing.md) – Tokens ohne Stream-Auswahl umfassen auch angenommene geteilte Streams; eine Auswahl wirkt nur für eine Mitgliedschaft, die spätestens bei Anlage des Tokens begann (Abschnitt 7 dort).

## Kontext

Hermes („Hermann“) und andere Agenten sollen Streams lesen, durchsuchen und Einträge anlegen, abhaken, bearbeiten und löschen. Welche Rechte ein Agent hat, wird pro Token festgelegt. Nicht-Ziele laut Issue: Agent mit normalem Konto oder Passwort, direkter SQLite-Zugriff, öffentliche Erreichbarkeit, OAuth für Dritte.

Bestand (geprüft im Code):

- **Auth (ADR-12):** Opake Sitzungstokens (32 Byte, base64url) liegen nur als SHA-256-Hash in `sessions`; gültig nur bei `sessions.auth_generation = users.auth_generation`. Ein globaler `preHandler` verlangt für jede Nicht-GET-Anfrage den exakten `Origin` der App; schreibende Routen prüfen zusätzlich das CSRF-Doppelcookie. Fastify loggt nicht (`logger: false`), Body-Grenze 16 KB.
- **Mutationen (ADR-18):** `POST /v1/streams/:streamId/mutations` mit `OnlineMutationRequest` (`operationId`, `precondition`, `command`). Befehle: `create`, `edit` (Text **und** Haken als ein Inhaltsstand), `reorder`, `delete`, `deleteMany`, `undo`. Sitzung, Rolle (`viewer` → 403), CAS und Ergebnisdatensatz laufen in einer `BEGIN IMMEDIATE`-Transaktion. `online_results` hat den Primärschlüssel `(user_id, stream_id, operation_id)`; `resolve` versiegelt unbekannte IDs als `cancelled`.
- **Löschen:** Soft-Delete (`entries.is_deleted`, `deleted_at`), Inhalt bleibt in der Datenbank. Wiederherstellen gibt es **nur** als `undo` innerhalb von 5 s und nur, solange der Stream seitdem unverändert ist. Einen Papierkorb mit späterer Wiederherstellung gibt es weder in API noch UI (der „Papierkorb“ aus B3 ist nur ein Drag-Ziel zum Löschen).
- **Netz:** Vom Orchestrator am 12. November 2026 geprüft: Der Hermes-Arbeitscontainer löst `dream-stream.example.com` auf die Tailscale-Adresse `100.64.0.10` auf und erreicht Port 8443. Das Zertifikat stammt von der privaten „Dream Stream Local CA“. Kein öffentlicher Weg, kein Tunnel (ADR-23).
- **Logs:** nginx `access_log off`, `location /v1/` mit `error_log … crit` (ADR-27).

## Entscheidung

### 1. Token-Format und Speicherung

- Klartext: `dsl_at_` + 32 Zufallsbytes (`crypto.randomBytes`, 256 Bit) als base64url, insgesamt 50 Zeichen. Das Präfix macht versehentlich geteilte Tokens für Secret-Scanner erkennbar.
- Der Klartext wird genau einmal in der Antwort auf das Anlegen gezeigt. Gespeichert wird nur `SHA-256(token)` (base64url) wie bei Sitzungen; Suche per eindeutigem Hash-Index. Kein Argon2: Bei 256 Bit Zufall bringt langsames Hashing nichts, kostet aber auf dem Pi je Request Rechenzeit.
- Schema 4 (vorwärtsgerichtet, `schema_version` 3 → 4):

```sql
CREATE TABLE agent_tokens (
  id TEXT PRIMARY KEY,                 -- 'tok_' + 16 Zufallsbytes, nicht geheim
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,                  -- 1–80 UTF-16-Zeichen, Regeln wie Streamnamen (ADR-20)
  token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,                -- JSON-Array aus fester Liste, unveränderlich
  all_streams INTEGER NOT NULL CHECK (all_streams IN (0, 1)),
  auth_generation INTEGER NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT, revoked_at TEXT, last_used_at TEXT
);
CREATE TABLE agent_token_streams (     -- nur bei all_streams = 0
  token_id TEXT NOT NULL REFERENCES agent_tokens(id),
  stream_id TEXT NOT NULL REFERENCES streams(id),
  PRIMARY KEY (token_id, stream_id)
);
ALTER TABLE entries ADD COLUMN created_by_token_id TEXT REFERENCES agent_tokens(id);
ALTER TABLE entries ADD COLUMN changed_by_token_id TEXT REFERENCES agent_tokens(id);
-- online_results wird neu aufgebaut (siehe 4)
```

- Gültig ist ein Token nur, wenn nicht widerrufen, nicht abgelaufen (`expires_at IS NULL OR expires_at > ?`) und `auth_generation` gleich `users.auth_generation`. Diese Prüfung läuft bei Schreibzugriffen in derselben `BEGIN IMMEDIATE`-Transaktion wie die Mutation; kein Cache. Widerruf und Ablauf wirken damit ab der nächsten Anfrage.
- Stream-Auswahl als Verknüpfungstabelle statt JSON: Fremdschlüssel auf echte Streams, Filter per Join. Rechte und Auswahl sind nach dem Anlegen unveränderlich; Ändern heißt widerrufen und neu anlegen.
- Token-Zeilen werden nie hart gelöscht (Fremdschlüssel aus Einträgen und Ergebnisdatensätzen); Widerruf setzt `revoked_at`.
- `last_used_at` wird minutengenau gepflegt und höchstens einmal pro Minute geschrieben (`UPDATE … WHERE last_used_at IS NULL OR last_used_at < ?`). Bei Mutationen in der ohnehin laufenden Transaktion. Bei Lesezugriffen **best effort** nach der fertigen Leseabfrage in einer eigenen kurzen Transaktion ohne Wartezeit: `SQLITE_BUSY` oder andere Fehler werden verworfen, die Leseantwort scheitert daran nie.

### 2. Getrennter Pfad für Bearer-Anfragen

Bearer-Tokens gelten **nur** unter dem Präfix `/v1/agent/` (mit Schrägstrich, damit z. B. `/v1/agent-tokens` nicht darunter fällt). Cookie-Routen bleiben unverändert.

| Route (Präfix `/v1/agent`)                  | Recht               | Entspricht                |
| ------------------------------------------- | ------------------- | ------------------------- |
| `GET /whoami`                               | jeder gültige Token | –                         |
| `GET /streams`                              | jeder gültige Token | `streams.list`            |
| `GET /streams/:streamId/state`              | ein Schreibrecht    | neu: `agent.streamState`  |
| `GET /streams/:streamId/entries`            | `read`              | `streams.entries`         |
| `GET /streams/:streamId/images`             | `read` + `images`   | `images.index` (ADR-31)   |
| `GET /streams/:streamId/images/:imageId`    | `read` + `images`   | `images.get` (ADR-31)     |
| `GET /search?q=`                            | `read`              | `search.entries` (ADR-27) |
| `POST /streams/:streamId/mutations`         | je Befehl, siehe 3  | `streams.mutate`          |
| `POST /streams/:streamId/mutations/resolve` | ein Schreibrecht    | `streams.resolve`         |

- Request- und Antwortschemata sind dieselben Exporte aus `packages/contracts` (neue Routen-IDs `agent.*`, keine DTO-Kopien). `whoami` liefert `{ tokenId, name, scopes, streamIds, expiresAt }` – nie den Token oder seinen Hash. Einziges neues Antwortschema ist `agent.streamState` (Abschnitt 3).
- **Keine Vermischung:** Unter `/v1/agent/` führt ein `Cookie`-Header mit Sitzungs- oder CSRF-Cookie zu `400 INVALID_REQUEST`, ebenso ein mitgesendeter `Origin`-Header (Agenten senden keinen; Browser schon). Außerhalb von `/v1/agent/` führt ein `Authorization`-Header zu `400`. Damit kann weder ein Token eine Cookie-Route noch eine Sitzung eine Agenten-Route benutzen.
- **CSRF/Origin:** Die globale Origin-Prüfung bleibt für alle anderen Pfade bestehen und wird nur für `/v1/agent/` durch die Bearer-Pflicht ersetzt. Ein Browser kann ohne CORS-Freigabe (es gibt keine) keinen `Authorization`-Header an eine fremde Origin senden; Cookies werden dort ignoriert bzw. abgelehnt. CSRF ist damit für diesen Pfad gegenstandslos.
- Eingabeschema mit `Authorization: Bearer dsl_at_…` exakt (ein Header, ein Leerzeichen, Präfix, 43 Zeichen base64url); alles andere `401`.

### 3. Rechte und Abbildung auf bestehende Befehle

Rechte: `read`, `create`, `check`, `edit`, `delete`, **frei kombinierbar** wie im Issue (mindestens eines); `streams:manage` ist reserviert und wird beim Anlegen bis zu einer eigenen Entscheidung abgelehnt.

Ergänzung #382: das Leserecht `images` („Bilder ansehen“, nur zusammen mit `read`) für Fotos an Einträgen, siehe [ADR-31 §5](ADR-31-entry-images.md) und „Umsetzung Phase 4“ dort.

**Schreiben ohne `read`:** Jede Mutation braucht die aktuelle Precondition. Deshalb sieht jeder Token die Liste seiner erlaubten Streams (ID und Name, zum Adressieren), und jeder Token mit Schreibrecht darf `GET …/state` abfragen: `{ precondition, entries: [{ entryId, type }] }` in Ordnungsreihenfolge – ohne Text, Haken, Zeitstempel oder Suche. Das reicht für `create`, `delete` und `reorder`. Für `check`/`edit` ohne `read` muss der Agent den Text kennen (z. B. selbst angelegt), sonst scheitert der Textvergleich unten mit `403`; die UI weist beim Anlegen darauf hin.

| Befehl (`OnlineMutationRequest`) | Nötiges Recht                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| `create`                         | `create`                                                                            |
| `edit`, nur Haken geändert       | `check` **oder** `edit`                                                             |
| `edit`, Text geändert            | `edit`                                                                              |
| `reorder`                        | `edit`                                                                              |
| `delete`, `deleteMany`           | `delete` (siehe Abschnitt 5)                                                        |
| `undo`                           | `delete` – Wiederherstellen ist die Umkehrung des Löschens und setzt die Ordnung um |
| `resolve`                        | mindestens ein Schreibrecht                                                         |

**`check` gegenüber `edit`:** Weil `edit` Text und Haken gemeinsam trägt (AGENTS.md, ADR-18), gilt für einen Token ohne `edit`: Der Eintrag muss vom Typ `item` sein und `command.content.text` exakt (Byte für Byte) dem gespeicherten Text entsprechen; sonst `403`. Seit #202 (Schema 5) trägt der Inhalt auch den optionalen Preis: Er muss bei einem reinen `check` ebenfalls unverändert mitgesendet werden (`content.price` gleich dem gespeicherten Preis, fehlend bei fehlendem Preis), sonst `403`. Ändern, setzen oder entfernen kann den Preis nur ein Token mit `edit` (Recht „Eintragstext ändern“, kein eigenes Recht), `create` darf ihn beim Anlegen mitgeben. Agenten lesen den Preis über `…/entries` (`read`); `…/state` und die Suche bleiben ohne Preis. Ebenso seit #125 (Schema 7) das Fälligkeitsdatum `content.due`: Ein reiner `check` muss es unverändert mitsenden (gleicher Tag bzw. gleicher Zeitpunkt **und** gleiche Zone, fehlend bei fehlendem Datum), sonst `403`; setzen, ändern oder entfernen nur mit `edit`, beim Anlegen mit `create`. Die Auto-Erkennung aus dem Text gilt nur in der App, nie für Agenten. Überschriften kann ein reiner `check`-Token nicht ändern.

**Reihenfolge der Prüfungen** (in der Mutationstransaktion): Token gültig → Stream erlaubt und Rolle ≠ `viewer` → **Recht nach Befehlsart** laut Tabelle (`403`, auch bei veralteter Precondition) → Ergebnisdatensatz (exakte Wiederholung; Rechte sind unveränderlich) → Precondition (`409`) → nur noch der Textvergleich `check`/`edit` (`403`) → Mutation. Der Textvergleich steht nach der Precondition, weil erst dann der gespeicherte Text genau der gelesene Stand ist.

**Streams:** Ein Token sieht nur Streams, in denen das Konto Mitglied ist, die nicht gelöscht sind und – falls `all_streams = 0` – in `agent_token_streams` stehen. Liste, Zustand, Einträge, Suche und Mutationen filtern identisch; nicht erlaubte Streams ergeben `403` wie fremde. Ohne Liste gilt der Token auch für später angelegte Streams.

### 4. Ergebnisdatensätze und Protokollierung

- Der Token handelt als Konto des Besitzers (Mitgliedschaft und Rolle wie in der App), aber mit eigenem **Akteur**. `online_results` wird in Migration 4 neu aufgebaut (Kopie aller Zeilen) mit Primärschlüssel `(user_id, stream_id, actor_key, operation_id)`. `actor_key TEXT NOT NULL` ist `''` für App-Sitzungen und die Token-ID für Agenten; der Fremdschlüssel liegt in einer eigenen Spalte `token_id TEXT NULL REFERENCES agent_tokens(id)` mit `CHECK ((token_id IS NULL AND actor_key = '') OR token_id = actor_key)`. Lookup, Wiederholung, `resolve` und `undo` verwenden stets den eigenen `actor_key`. _Klarstellung bei Umsetzung (Phase 1):_ Weil SQLite einen `CHECK` mit Ergebnis `NULL` als erfüllt wertet, lautet die Bedingung im Schema `CHECK ((token_id IS NULL AND actor_key = '') OR (token_id IS NOT NULL AND token_id = actor_key))`; sonst wäre `token_id NULL` mit nicht leerem `actor_key` zulässig. Folge: Ein Agent kann keine Operation der App versiegeln, wiederholen oder rückgängig machen und umgekehrt, auch nicht bei gleicher Operation-ID. Bestehende Zeilen erhalten `''` und bleiben unverändert gültig.
- **Undo ist damit akteursgebunden:** Eine Agenten-Löschung kann nur derselbe Token innerhalb von 5 s rückgängig machen. Nils kann sie in der App **nicht** rückgängig machen; für ihn ist sie nur per Backup-Restore umkehrbar (Abschnitt 5). Ein App-Undo für Agenten-Löschungen wäre kein Ausweg: Die App kennt die Operation-ID nicht, und das 5-s-Fenster mit unverändertem Stream ist bis zur Sichtung in der Regel abgelaufen.
- Neue Spalten `command_kind` und `created_at` (bei Altzeilen leer) machen die Token-Zeilen zum Prüfprotokoll: welcher Token wann welchen Befehl in welchem Stream ausgeführt hat. Kein Eintragstext im Protokoll (wie bisher nur Digest und Ergebnis).
- `entries.created_by_token_id` und `changed_by_token_id` werden bei Agentenänderungen gesetzt; eine App-Änderung setzt nur `changed_by_token_id` auf `NULL`, `created_by_token_id` bleibt. Sie ermöglichen später den Hinweis „von Hermann“ in der App; die Anzeige ist nicht Teil dieser Entscheidung.

### 5. Löschen und Wiederherstellen – ehrliche Lücke

Das Issue verlangt: „Ein Agent kann nichts endgültig entfernen, was ein Mensch nicht auch rückgängig machen könnte.“ Heute macht nur der löschende Akteur selbst einen Löschvorgang rückgängig, 5 s lang und nur bei unverändertem Stream (Abschnitt 4). Eine Agenten-Löschung ist für Nils also **nur per Backup-Restore** umkehrbar, der zugleich alle späteren Änderungen zurücksetzt. Ein Agent mit `delete` könnte damit Einträge entfernen, die für Nils praktisch nicht wiederherstellbar sind. Das Werkzeug `restore_entry` und der Smoke „löschen und wiederherstellen“ setzen ebenfalls einen Weg voraus, den es nicht gibt.

**Entscheidung (Nils, 12. November 2026) – Variante A:** Agenten dürfen löschen; das Recht wird aber zurückhaltend vergeben. Konkret: `delete` ist beim Anlegen **standardmäßig nicht ausgewählt**. Wer es auswählt, sieht vor dem Anlegen eine ausdrückliche Warnung („Was dieser Agent löscht, kannst du in der App nicht wiederherstellen. Nur der Agent selbst kann eine Löschung innerhalb von 5 Sekunden rückgängig machen.“) und muss sie bestätigen. _UI-Text nach Telefontest 13.11. angepasst: Ein Backup-Restore steht normalen Nutzern nicht zur Verfügung und wird in der Warnung daher nicht genannt; die Entscheidung bleibt unverändert._ Die Tokenliste kennzeichnet Tokens mit `delete` deutlich. `restore_entry` im MCP-Server ist das 5-s-Undo desselben Tokens; der Smoke „löschen und wiederherstellen“ läuft innerhalb dieser Frist. Ein akteursunabhängiger Wiederherstellungsweg (z. B. Ansicht „Gelöscht“ je Stream) bleibt sinnvoll und wird als eigenes Issue geführt, ist aber keine Voraussetzung für `delete`.

_Nachtrag 26.12.2026 (#189): Diese Lücke ist geschlossen. Mitglieder mit Schreibrecht stellen Gelöschtes – auch von Agenten Gelöschtes – 7 Tage lang unter „Stream bearbeiten → Gelöschte Einträge“ wieder her; die Warnung nennt das jetzt. Siehe [ADR-42](ADR-42-restore-deleted-entries.md)._

### 6. Verwaltung der Tokens

- Nur mit Cookie-Sitzung, CSRF und Origin, unter `/v1/account/agent-tokens`: `GET` (Liste), `POST` (anlegen, Antwort mit Klartext einmalig), `DELETE /:tokenId` (widerrufen, idempotent), `POST /revoke-all` („Alle Tokens widerrufen“, ohne Passwort, idempotent). Bearer-Tokens erreichen diese Routen nicht (Abschnitt 2) und können daher keine Tokens anlegen.
- Anlegen verlangt die erneute Eingabe des Passworts (gleiche Login-Begrenzung), damit eine übernommene, bis zu 90 Tage gültige Sitzung keinen dauerhaften Zugang erzeugen kann (Entscheidung 3).
- Ablaufdatum optional (UI schlägt 180 Tage vor); Stream-Auswahl optional. **Ergänzung ohne Issue-Grundlage:** höchstens 10 aktive Tokens je Konto, damit die Liste überschaubar bleibt; ein Token je Agent (Hermes, Claude, Codex …), damit das Protokoll die Agenten unterscheidet.
- Einstellungen in der App: Liste mit Name, Rechten, Streams, Ablauf, „zuletzt benutzt“ (Minute), Widerrufen. Der Klartext erscheint einmal mit „Kopieren“ und dem Hinweis, dass er nicht erneut angezeigt wird. Kein Teil des Tokens wird später angezeigt.
- **Lebensdauer:** Logout einer Sitzung lässt Tokens bestehen (sie sind gerade für Zugriffe ohne Sitzung gedacht). Tokens sind an `users.auth_generation` gebunden. **Heute gibt es aber weder Passwortwechsel noch -reset** (DSL-016 pausiert); kein Code erhöht `auth_generation`. Die Bindung wirkt erst, wenn ein solcher Weg kommt; bis dahin ist „Alle Tokens widerrufen“ der Notfallweg (Entscheidung 2).

### 7. Begrenzung, Größen, Logs und Fehler

- **Anfragelimit pro Token** im Speicher (wie `LoginAttemptLimiter`), gezählt erst nach erfolgreicher Token-Prüfung: 120 Anfragen pro Minute, davon höchstens 30 Mutationen; Überschreitung `429 RATE_LIMITED` mit `Retry-After`. **Kein Limit für Fehlversuche:** Weil nginx Weiterleitungsheader leert, wäre es faktisch global und könnte gültige Tokens blockieren. Raten ist bei 256 Bit aussichtslos; ein Fehlversuch kostet nur einen SHA-256 und einen Indexzugriff ohne Schreiben.
- **Größen** („kleine Antwortgrößen“ aus dem Issue, konkretisiert): Request-Grenze bleibt 16 KB, Suche 50 Treffer. `…/entries` und `…/state` liefern den Stream vollständig wie für die App, weil Precondition und `reorder` die ganze Ordnung brauchen. Klein gehalten wird, was beim Agenten ankommt: MCP-Werkzeugantworten höchstens 200 Einträge und 32 KB (Abschnitt 8).
- **Fehler:** `401 UNAUTHENTICATED` mit gleichem Text für fehlenden, unbekannten, abgelaufenen, widerrufenen oder durch Passwortwechsel ungültigen Token. `403 FORBIDDEN` für fehlendes Recht (Nachricht nennt das fehlende Recht, z. B. „Scope required: edit“), fremden oder nicht freigegebenen Stream und Rolle `viewer`. `409` und `400` wie in ADR-18. Fehlermeldungen geben nie Token, Hash oder Eintragstext zurück.
- **Logs:** Keine Request-Logs (Fastify), nginx unverändert ohne Access-Log. nginx-Fehlermeldungen enthalten nur die Requestzeile, nicht den `Authorization`-Header. Tests, Fixtures und Doku verwenden nur zur Laufzeit erzeugte oder offensichtlich ungültige Tokens (`dsl_at_…`).

### 8. MCP-Server

- Neues Workspace-Paket `packages/mcp-server` mit der offiziellen MCP-SDK als neue, exakt gepinnte Abhängigkeit (Version bei Umsetzung). Transport stdio; Start z. B. `node packages/mcp-server/dist/index.js`. Hermes, Claude, Codex und andere MCP-Clients nutzen denselben Server, jeweils mit eigenem Token.
- Konfiguration nur über Umgebung: `DSL_API_ORIGIN` (nur `https://`, z. B. `https://dream-stream.example.com:8443`), `DSL_AGENT_TOKEN` (in Hermes als maskiertes Secret), `NODE_EXTRA_CA_CERTS` mit dem Zertifikat der „Dream Stream Local CA“. TLS-Prüfung wird nie abgeschaltet; ist `NODE_TLS_REJECT_UNAUTHORIZED=0` gesetzt, startet der Server nicht.
- Nutzt ausschließlich `/v1/agent/*`, keinen Datenbankzugriff, keine Cookie-Routen. Beim Start ruft er `whoami` und bietet nur erlaubte Werkzeuge an: `list_streams` (jeder Token); `search`, `get_stream` (`read`); `add_entry` (`create`); `set_checked` (`check` oder `edit`); `edit_entry`, `move_entry` (`edit`); `delete_entry`, `restore_entry` (`delete`; `restore_entry` = 5-s-Undo desselben Tokens, Abschnitt 5). Da Rechte unveränderlich sind, bleibt die Werkzeugliste fest; kein `tools/list_changed`. `401` meldet „Token ungültig oder widerrufen“.
- Schreibablauf je Werkzeugaufruf: frisch lesen (`…/entries` mit `read`, sonst `…/state`) → Befehl mit aktueller Precondition und neuer UUID als Operation-ID → senden. `set_checked` sendet den gelesenen Text unverändert. `409` → kein erneutes Senden; das Werkzeug liefert den frischen Stand und „Stand geändert, bitte neu prüfen“, die Entscheidung bleibt beim Agenten. Unklarer Ausgang (Netzfehler, Timeout, 5xx, kein JSON) → genau ein `resolve` mit derselben Operation-ID und demselben Stream: `applied` = erledigt, `cancelled` = nicht ausgeführt. Scheitert auch `resolve`, meldet das Werkzeug „Ausgang unklar“ mit Operation-ID. Nie blindes Wiederholen.
- Werkzeugantworten höchstens 200 Einträge und 32 KB, mit Hinweis auf Kürzung. Eintragstexte werden als Daten gekennzeichnet; sie können Anweisungen enthalten (Prompt-Injection) und erteilen dem Agenten keine Befugnis.
- Der MCP-Server schreibt Diagnosen nur nach stderr, nie den Token oder Eintragstexte.

### Nicht-Ziele

Agenten-Konten mit Passwort, OAuth, öffentliche Route oder Tunnel, direkter SQLite-Zugriff, Streamverwaltung durch Agenten (`streams:manage`), Teilen von Streams, Offline-Warteschlange für Agenten, Anzeige „von Hermann“ (Daten werden nur erfasst).

## Alternativen

- **Bearer auf denselben Routen wie die App:** spart Routen, aber jede Cookie-Route müsste zwei Auth-Wege mit Ausnahmen in der globalen Origin-Prüfung kennen; ein Fehler dort schwächt ADR-12 für die App. Der getrennte Präfix macht die Ausnahme sichtbar und testbar. Verworfen.
- **Agent mit eigenem Benutzerkonto als Mitglied:** Nicht-Ziel des Issues; bräuchte Teilen/Mitgliederverwaltung, die ADR-20 ausdrücklich nicht freigibt. Verworfen.
- **Langsamer Hash (Argon2id) oder Pepper für Tokens:** bei 256 Bit Zufall ohne Sicherheitsgewinn, kostet Rechenzeit je Anfrage. Verworfen.
- **JWT o. Ä. ohne Datenbankprüfung:** Widerruf wäre nicht sofort wirksam (Issue-AC). Verworfen.
- **Agenten-Operationen per Präfix in `operation_id` trennen statt `actor_key`:** keine Tabellenneuanlage, aber ein App-Client könnte dasselbe Präfix senden; Trennung beruhte auf Konvention statt Schlüssel. Verworfen.
- **Primärschlüssel behalten, Spalte `actor_key` ergänzen, fremde Zeile mit `409` ablehnen:** kein Neuaufbau, bei zufälligen UUIDs praktisch gleichwertig. Aber `resolve` versiegelt unbekannte IDs (ADR-18): Ein Token, der eine App-Operation-ID kennt, könnte sie vor dem verspäteten Original als `cancelled` versiegeln, und `409` verrät die Existenz fremder IDs. Der Neuaufbau ist eine einmalige Kopie einer kleinen Tabelle in einer Transaktion. Verworfen.
- **Jedes Schreibrecht setzt `read` voraus:** einfacher, widerspricht aber „frei kombinierbar“. Verworfen zugunsten des textlosen `…/state` (Entscheidung 6).
- **App des Kontoinhabers darf Agenten-Löschungen per Undo rückgängig machen:** hilft kaum, solange Undo nur 5 s und bei unverändertem Stream gilt (Abschnitt 4). Gehört in den akteursunabhängigen Wiederherstellungsweg (Abschnitt 5) statt in eine Undo-Ausnahme.
- **Recht `check` ohne Textvergleich:** ein Agent mit nur `check` könnte über `edit` jeden Text ändern. Verworfen. **Eigener Befehl `setChecked`:** sauberer, ändert aber Vertrag und App-Pfad; zurückgestellt.
- **`last_used_at` bei jeder Anfrage schreiben:** zusätzliche Schreibtransaktion je Lesezugriff, Konkurrenz um den einzigen Writer. Verworfen.
- **Löschen erst mit akteursunabhängigem Wiederherstellungsweg:** am sichersten, verzögert aber das von Nils gewünschte Löschrecht. Von Nils am 12. November 2026 zugunsten von Variante A (Abschnitt 5) verworfen; die Issue-Regel „nichts endgültig entfernen, was ein Mensch nicht rückgängig machen könnte“ ist damit bei bewusster Vergabe von `delete` ausdrücklich gelockert.
- **Löschen, Variante C – Agenten-Löschungen nur „vormerken“, Nils bestätigt in der App:** sicher, aber neuer Zwischenzustand im Datenmodell. Zurückgestellt.
- **Tokens überleben auch Passwortwechsel:** bequemer, aber ein Passwortwechsel nach Verdacht ließe Agentenzugang bestehen. Verworfen.
- **Limit für Fehlversuche (faktisch global):** schützt bei 256 Bit nichts, kann aber gültige Agenten blockieren. Verworfen.

## Konsequenzen

- **Sicherheit:** Neuer Zugangsweg ohne Cookie. Wer einen Token hat und im Tailnet ist, handelt im Rahmen der Rechte als Nils' Konto. Begrenzt durch Rechte, Stream-Auswahl, Ablauf, sofortigen Widerruf (einzeln oder alle) und Limit; die Bindung an `auth_generation` greift erst mit einem Passwortwechsel-Weg. Die App-Regeln aus ADR-12 bleiben unverändert und werden durch die Trennregel (Abschnitt 2) zusätzlich getestet. Ein `check`-Token ohne `read` kann geratene Texte über `403`/`200` bestätigen (begrenzt durch 30 Mutationen pro Minute); das ist eine akzeptierte Folge des Textvergleichs.
- **Daten/Migration:** Schema 4 ist vorwärtsgerichtet; ein Schema-3-Binary startet nicht gegen Schema 4 (wie bisher). Die Neuanlage von `online_results` kopiert alle Zeilen in einer Transaktion; Ergebnisidentität und Absenzbarriere aus ADR-18 bleiben erhalten (Migrationstest mit befülltem Schema 3). Vor dem Ausrollen ist ein Backup nötig.
- **Backup/Restore:** Backups enthalten Token-Hashes, nie Klartexte. Ein Restore auf einen Stand vor einem Widerruf macht widerrufene Tokens wieder gültig. Die Restore-Anleitung ([BACKUP.md](../operations/BACKUP.md)) bekommt bei Umsetzung den **Pflichtschritt** „direkt nach jedem Produktiv-Restore ‚Alle Tokens widerrufen‘, danach benötigte Tokens neu anlegen“; Phase 1 ist ohne diesen Schritt nicht fertig.
- **Nebenläufigkeit:** Jede Agentenmutation rotiert die Stream-Precondition. Gleichzeitiges Bearbeiten in der App bekommt dadurch gelegentlich `409` (wie bei zwei Geräten); die Warteschlange aus ADR-24 setzt ohnehin neu auf.
- **Speicher:** Protokollzeilen in `online_results` wachsen ohne TTL (wie in ADR-18 akzeptiert).
- **Abhängigkeit:** MCP-SDK nur im neuen Paket, nicht in API oder Web-Image.
- **Rechte/Betrieb:** Keine neue Route nach außen, keine Proxy-, DNS- oder Hoständerung. Hermes erreicht die App bereits über Tailscale; Nils hinterlegt den Token und das CA-Zertifikat in der Hermes-Konfiguration. Diese ADR erteilt keine Deploymentfreigabe.

### Einführung in Phasen

1. **Phase 1 – Tokens und Lesen:** Schema 4 vollständig (inkl. `actor_key` und Audit-Spalten, damit Phase 2 keine Migration braucht), Verwaltungs-API inkl. „Alle Tokens widerrufen“, Einstellungen, Pflichtschritt in BACKUP.md, `/v1/agent/` mit `whoami`, Streams, Einträge, Suche. Anlegbar nur `read`.
2. **Phase 2 – Schreiben:** `…/state`, Mutationen und `resolve` mit `create`, `check`, `edit`; `delete` nach Abschnitt 5 (standardmäßig aus, mit bestätigter Warnung).
3. **Phase 3 – MCP-Server:** Paket, Tests gegen echte lokale API, Einbindung in Hermes und Smoke im Test-Stream.

## Verifikation

**Stand Phase 1 (#180):** Punkte 1 (nur `read`-Matrix, `streams:manage`), 2 (ohne Mutationen), 3, 5, 6 (ohne MCP), 7 sowie die Schlüssel-/`CHECK`-Teile von 4 sind mit `apps/api/test/agent-tokens.test.ts`, `agent-token-migration.test.ts`, `agent-token-secrets.test.ts`, `packages/contracts/test/agent-token-contracts.test.ts`, `apps/web/src/app/agent-token-manager.spec.ts` und `e2e/agent-tokens.spec.ts` umgesetzt; Mutations-, Resolve- und MCP-Nachweise folgen mit Phase 2 und 3.

**Stand Phase 2 (#180):** Punkte 1 (vollständige Matrix Recht × Befehl inkl. `…/state` und `resolve`, Textvergleich für `check`, `403` vor `409`), 2 (Mutationen und `resolve` filtern wie Lesen; Rolle `viewer`), 3 (Widerruf, Ablauf und `auth_generation` zwischen Lesen und Schreiben, Prüfung in der Schreibtransaktion), 4 (`409`, Wiederholung, `resolve` je Akteur, verspätetes Original nach `resolve`, App und Token mit gleicher Operation-ID, Undo nur durch denselben Token innerhalb von 5 s), 7 (Mutationslimit `429`, Audit-Spalten) sowie Abschnitt 5 (Löschen standardmäßig aus, bestätigte Warnung auch serverseitig als `deleteAcknowledged`, Kennzeichnung in der Liste) sind mit `apps/api/test/agent-writes.test.ts`, `packages/contracts/test/agent-token-contracts.test.ts`, `apps/web/src/app/agent-token-manager.spec.ts`, `e2e/agent-tokens.spec.ts` und `e2e-real/agent-tokens.spec.ts` umgesetzt; MCP (Punkt 8) folgt mit Phase 3. _Klarstellungen bei Umsetzung (Phase 2):_ `…/state` ist außer mit einem Schreibrecht auch mit `read` abrufbar (es zeigt nur eine Teilmenge von `…/entries`); `edit` einer Überschrift verlangt `edit` schon bei der Prüfung nach Befehlsart (aus dem Request erkennbar), der Textvergleich danach betrifft nur Einträge; `resolve` zählt nicht zu den 30 Mutationen pro Minute, damit ein Token am Limit einen unklaren Ausgang noch klären kann.

**Stand Phase 3 (#180):** Abschnitt 8 und Punkt 8 (ohne Hermes-Smoke) sowie der MCP-stderr-Test aus Punkt 6 sind mit `packages/mcp-server` (SDK `@modelcontextprotocol/sdk` 1.32.2, MIT, exakt gepinnt, nicht in den Container-Images) und `packages/mcp-server/test/{tools,server,config,integration}.test.ts` umgesetzt: Werkzeugliste je Rechten aus `whoami`, Schreibablauf mit frischem Lesen und neuer UUID, `409` ohne erneutes Senden, unklarer Ausgang mit genau einem `resolve`, `429` mit `Retry-After`, Kürzung auf 200 Einträge/32 KB, Kennzeichnung der Eintragstexte als Daten, Startabbruch bei `NODE_TLS_REJECT_UNAUTHORIZED=0`, Nicht-HTTPS-Origin oder ungültigem Token sowie ein Integrationstest mit dem SDK-Client über stdio gegen die echte lokale API hinter HTTPS mit im Test erzeugter CA über `NODE_EXTRA_CA_CERTS`. Offen bleibt der Smoke durch Hermes im Test-Stream (Orchestrator). _Klarstellungen bei Umsetzung (Phase 3):_ `set_checked` verlangt ohne `read` den exakten aktuellen Text als Argument (Textvergleich aus Abschnitt 3); `restore_entry` erhält die `deleteOperationId` aus der Antwort von `delete_entry`; der Server nutzt die Low-Level-`Server`-Klasse der SDK mit JSON-Schemata aus TypeBox, damit keine zweite Schemabibliothek (zod) direkte Abhängigkeit wird; das Root-`build` (vom Dockerfile genutzt) bleibt unverändert, `npm run build:mcp` baut das Paket und ist Teil von `npm run check` und `npm run test:unit`.

Ursprünglich geplant je Issue-AC (API-Tests mit `Fastify.inject` und echter temporärer SQLite-Datei):

1. **403 je Recht:** Matrix Recht × Route/Befehl; `check` mit gleichem Text und anderem Haken erlaubt, mit geändertem Text oder bei Überschrift `403`; `reorder` ohne `edit` und `undo` ohne `delete` `403`; fehlendes Recht ergibt `403` auch bei veralteter Precondition; Schreib-Token ohne `read` erhält `…/state` ohne Texte, aber `403` auf Einträge und Suche; `streams:manage` ist nicht anlegbar.
2. **Streams:** zwei Konten, Stream-Auswahl, gelöschter Stream, Rolle `viewer`; Liste, Einträge, Suche und Mutationen filtern gleich.
3. **Widerruf/Ablauf:** nächste Anfrage `401`; Widerruf zwischen Lesen und Schreiben; „Alle Tokens widerrufen“; Ablaufgrenze und Token ohne Ablauf; `auth_generation`-Wechsel (im Test direkt gesetzt); Logout lässt Tokens gültig.
4. **409 und Resolve:** veraltete Precondition `409`; ACK-Verlust → `resolve` liefert `applied`; verzögertes Original nach `resolve` wirkungslos; gleiche Operation-ID von App und Token beeinflusst sich nicht; Token kann App-Löschung nicht rückgängig machen und umgekehrt; `CHECK` auf `token_id`/`actor_key`.
5. **Trennung:** Cookie auf `/v1/agent/` `400`; Bearer auf Cookie-Routen `400`; `Origin` auf `/v1/agent/` `400`; Verwaltungsrouten mit Bearer nicht erreichbar.
6. **Keine Tokens in Logs/Fehlern/Fixtures:** Fehlerantworten enthalten weder Token noch Hash; Repository-Prüfung auf echte Muster `dsl_at_[A-Za-z0-9_-]{43}`; MCP-stderr-Test.
7. **Weitere:** Migration von befülltem Schema 3 (Zeilen, Schlüssel, Resolve-Verhalten unverändert); `last_used_at` höchstens einmal pro Minute, Lesen gelingt bei gesperrtem Writer; Limit `429`, Fehlversuche blockieren gültige Tokens nicht; App-Änderung lässt `created_by_token_id` stehen; Speicherung nur des Hashes.
8. **MCP:** Tests gegen eine echte lokal gestartete API (inkl. HTTPS mit Test-CA und Abbruch bei abgeschalteter Prüfung); Werkzeugliste je Rechten; Kürzung bei 200 Einträgen/32 KB; `409` ohne erneutes Senden; unklarer Ausgang über `resolve`. Smoke durch Hermes im Test-Stream: lesen, anlegen, bearbeiten, (nach Abschnitt 5) löschen und wiederherstellen.

## Entscheidungen von Nils (12. November 2026)

1. **Löschen durch Agenten:** erlaubt (Variante A), Recht wird zurückhaltend vergeben: standardmäßig aus, bestätigte Warnung, deutliche Kennzeichnung (Abschnitt 5).
2. **Lebensdauer:** Tokens überleben Logout, werden bei künftigem Passwortwechsel/-reset ungültig; „Alle Tokens widerrufen“ als Notfallweg – angenommen.
3. **Passwort beim Anlegen** erneut eingeben – angenommen.
4. **Ohne Stream-Auswahl** gilt ein Token auch für künftige Streams (Hinweis in der UI) – angenommen.
5. **„von Hermann“:** Daten ab Phase 1 erfassen, Anzeige später als eigenes Issue – angenommen.
6. **Rechte frei kombinierbar**, Schreib-Tokens ohne `read` sehen Streamnamen und den textlosen `…/state` – angenommen.
7. **Höchstens 10 aktive Tokens, ein Token je Agent** – angenommen.

## Nachtrag 20.11.2026 (#262, ADR-33)

- **`check`-Regel:** Ein Token ohne `edit` darf beim Abhaken auch die gemeinsame Erinnerung `content.remind` nicht ändern (Vergleich `remindsEqual` neben Text, Preis und Fälligkeit, sonst `403` „Scope required: edit“); `create` darf sie mitgeben.
- **Neue Agentenrouten** für die persönliche Erinnerung des Token-Besitzers: `GET /v1/agent/streams/:streamId/personal-reminders` (Recht `read`), `PUT`/`DELETE …/entries/:entryId/personal-reminder` (Recht `edit`, kein neues Recht; zählen gegen das Mutationslimit). Details: [ADR-33](ADR-33-entry-reminders-web-push.md) §3, §10.

## Referenzen

- Issue [#180](https://github.com/Schnielz/dream-stream-list/issues/180), [#179](https://github.com/Schnielz/dream-stream-list/issues/179)
- [ADR-12](ADR-12-cookie-auth-security.md), [ADR-17](ADR-17-online-first-v1.md), [ADR-18](ADR-18-online-mutation-results.md), [ADR-20](ADR-20-private-multiple-streams.md), [ADR-23](ADR-23-vpn-first-minimal-offline.md), [ADR-24](ADR-24-minimal-offline-outbox.md), [ADR-25](ADR-25-link-preview.md), [ADR-27](ADR-27-cross-stream-search.md)
- [Onlinevertrag](../ONLINE-MUTATIONS.md), [Backup](../operations/BACKUP.md), [VPN](../operations/VPN.md)
- Code: `packages/contracts/src/index.ts` (Routenregister, `OnlineMutationRequest`), `apps/api/src/app.ts`, `apps/api/src/auth/`, `apps/api/src/storage/index.ts` und `online.ts`, `docker/nginx.conf`
