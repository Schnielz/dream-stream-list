# API-Verträge (Entwurf v1)

**Status:** Gemeinsamer Wire-Vertrag in `@dream-stream/contracts`; `GET /health`, `POST /v1/auth/register`, `POST /v1/auth/login` und `POST /v1/auth/logout` sind mit echten Fastify-/SQLite-Tests implementiert. Alle übrigen Einträge sind `contract-only` und werden erst durch spätere Serverimplementierung, Autorisierung und Tests zu Endpunkten.

## Dialekt, Version und Validierung

- Normative Schemata: `packages/contracts/src/index.ts`.
- Dialekt: **JSON Schema draft-07** (`http://json-schema.org/draft-07/schema#`). Die Schemata werden mit `@sinclair/typebox` erzeugt und sind mit Fastify 5s standardmäßigem Ajv-8-Validator kompilierbar.
- `API_VERSION` und `protocolVersion` sind String-Literale: aktuell jeweils `"1"`. Eine inkompatible Wire-Änderung benötigt eine neue Version und parallele Akzeptanz/Migration; ein unbekannter Wert ist kein stillschweigender Fallback.
- Alle unbeschränkt wachsenden Wire-Zähler sind dezimale Strings (`^(0|[1-9][0-9]*)$`), insbesondere `envelopeNumber`, `revision`, `orderRevision` und `authenticationGeneration`. JSON-Number darf dafür nicht verwendet werden.
- Die ausführbaren Positiv-/Negativbeispiele liegen als `contractExamples` (Subpath `@dream-stream/contracts/examples`, nicht im Web-Bundle, #191), `syncCommandExamples` und `errorExamples` im Contracts-Paket. Der Unit-Test kompiliert jede Route, jeden Sync-Befehl und den Fehlerumschlag mit Ajv und validiert alle Beispiele als Driftcheck.

## Routenkatalog

| ID                       | Methode / Pfad                                           | Status                                         |
| ------------------------ | -------------------------------------------------------- | ---------------------------------------------- |
| `health`                 | `GET /health`                                            | implementiert: nur Bootstrap-Status            |
| `auth.register`          | `POST /v1/auth/register`                                 | implementiert: Konto-/Standardstream-Bootstrap |
| `auth.login`             | `POST /v1/auth/login`                                    | implementiert: opaque Cookie-Sitzung           |
| `auth.logout`            | `POST /v1/auth/logout`                                   | implementiert: aktuelle Sitzung widerrufen     |
| `auth.password-reset`    | `POST /v1/operations/accounts/:accountId/password-reset` | contract-only, Wartungsgrenze                  |
| `streams.list`           | `GET /v1/streams`                                        | contract-only                                  |
| `search.entries`         | `GET /v1/search?q=`                                      | implementiert: Inhaltssuche, ADR-27            |
| `agentTokens.list`       | `GET /v1/account/agent-tokens`                           | implementiert: Cookie-Sitzung, ADR-28          |
| `agentTokens.create`     | `POST /v1/account/agent-tokens`                          | implementiert: Passwort, CSRF/Origin, ADR-28   |
| `agentTokens.revoke`     | `DELETE /v1/account/agent-tokens/:tokenId`               | implementiert: idempotent, ADR-28              |
| `agentTokens.revokeAll`  | `POST /v1/account/agent-tokens/revoke-all`               | implementiert: „Alle Tokens widerrufen“        |
| `agent.whoami`           | `GET /v1/agent/whoami`                                   | implementiert: Bearer, ADR-28                  |
| `agent.streams`          | `GET /v1/agent/streams`                                  | implementiert: Bearer, erlaubte Streams        |
| `agent.entries`          | `GET /v1/agent/streams/:streamId/entries`                | implementiert: Bearer, Recht `read`            |
| `agent.search`           | `GET /v1/agent/search?q=`                                | implementiert: Bearer, Recht `read`            |
| `agent.state`            | `GET /v1/agent/streams/:streamId/state`                  | implementiert: Bearer, textlos, ADR-28 §3      |
| `agent.mutate`           | `POST /v1/agent/streams/:streamId/mutations`             | implementiert: Bearer, Recht je Befehl         |
| `agent.resolve`          | `POST /v1/agent/streams/:streamId/mutations/resolve`     | implementiert: Bearer, ein Schreibrecht        |
| `deletedEntries.list`    | `GET /v1/streams/:streamId/deleted-entries`              | implementiert: Cookie-Sitzung, ADR-42          |
| `deletedEntries.restore` | `POST /v1/streams/:streamId/deleted-entries/restore`     | implementiert: CSRF/Origin, ADR-42             |
| `sync.push`              | `POST /v1/sync/push`                                     | contract-only                                  |
| `sync.pull`              | `POST /v1/sync/pull`                                     | contract-only                                  |

Jeder Eintrag hat Request-, Erfolgs- und gemeinsamen Fehlervertrag. Ein Schema registriert keine Route und ersetzt keine Autorisierungs-, Mutations- oder Persistenzimplementierung.

## Validierungsregeln und Beispiele

### Registrierung und Anmeldung

`username` erlaubt genau 3–32 ASCII-Zeichen aus `A-Z`, `a-z`, `0-9`, `.`, `_`, `-`; Groß-/Kleinschreib-Normalisierung und Eindeutigkeit sind Serversemantik. `password` hat 1–128 Zeichen. Es gibt keine Komplexitätsregel und **kein Trim/keine Transformation**; Leerzeichen bleiben Teil des Passworts.

Jede zustandsändernde Route akzeptiert ausschließlich den exakt konfigurierten HTTPS-`Origin`; fehlender oder fremder `Origin` wird mit `403 FORBIDDEN` vor dem Handler abgewiesen. Die laufende API liest `DREAM_STREAM_APPLICATION_ORIGIN`, `DREAM_STREAM_TRUSTED_PROXY_ADDRESSES` (kommagetrennte direkte Literal-IP-Adressen), `DREAM_STREAM_LOGIN_ATTEMPT_LIMIT` (1–20) und `DREAM_STREAM_LOGIN_ATTEMPT_WINDOW_MILLISECONDS` (1.000–900.000). Ohne Origin-Konfiguration bleibt sie auf `https://dream-stream.invalid` und verweigert damit echte Browser-Mutationen fail-closed; ohne Proxy-Konfiguration wird kein Forwarded-Header vertraut. Ein konfigurierter Origin darf nur ein reiner HTTPS-Origin sein (kein Pfad, Query, Fragment oder Zugangsdaten). Ungültige Sicherheitskonfiguration beendet den Serverstart. Es gibt keine Wildcard-CORS-Freigabe.

Erfolgreicher Login setzt zusätzlich zum HttpOnly-Sitzungscookie ein zufälliges, lesbares `Secure`, `SameSite=Strict`, `Path=/`-CSRF-Cookie `dream_stream_csrf`. Jede aktuelle und künftige Cookie-gebundene Mutation muss dessen Wert im Header `X-Dream-Stream-Csrf` zurücksenden; Logout löscht beide Cookies. Fehlender oder abweichender Header führt zu `403 FORBIDDEN`. Unauthentifizierte Login- und Registrierungsversuche sind jeweils pro von Fastify aufgelöster Client-IP begrenzt; Login enthält zusätzlich den normalisierten Benutzernamen im Schlüssel. Beide nutzen dieselbe konfigurierte Grenze von standardmäßig fünf Versuchen je 15 Minuten. Nur explizit konfigurierte direkte Proxyadressen dürfen `X-Forwarded-For` vermitteln; andere Forwarded-Header werden nicht als Clientidentität vertraut.

Ein erfolgreicher Login gibt Konto-, Standardstream- und Authentifizierungsgeneration sowie den ISO-Ablaufzeitpunkt zurück. Das opaque Sitzungstoken erscheint ausschließlich als `Secure`, `HttpOnly`, `SameSite=Strict`-Cookie mit Pfad `/`; es ist weder JSON-Feld noch Browser-Webstorage-Wert. Logout widerruft die durch dieses Cookie bezeichnete Sitzung und löscht das Cookie.

```json
// gültig
{ "username": "Name-01", "password": " " }

// ungültig: Leerzeichen im Benutzernamen
{ "username": "no space", "password": " " }
```

### Einträge und vollständiger Inhaltsstand

Ein `item` hat nicht-leeren, nicht nur aus Leerraum bestehenden Text bis 2.000 Zeichen, ein verpflichtendes `checked` und optional `price: { amountMinor, currency }` (ganze Cent 0 … 99 999 999, Währung aus `PRICE_CURRENCIES`; #202, siehe [Onlinevertrag](../ONLINE-MUTATIONS.md)) und optional `due` – entweder `{ date: 'YYYY-MM-DD' }` oder `{ at: 'YYYY-MM-DDTHH:MM:00Z', zone }` (UTC-Zeitpunkt plus IANA-Zone der Eingabe, Jahre 2000–2099; #125/ADR-32, Kalender- und Zonenprüfung im gemeinsamen Schreibpfad) und optional `remind: { before: { value, unit }, zone }` – gemeinsame Erinnerung vor der Fälligkeit, nur zusammen mit `due` (#262/ADR-33, Abschnitt „Erinnerungen und Web Push“). Eine `heading` hat nicht-leeren, nicht nur aus Leerraum bestehenden **einzeiligen** Text bis 200 Zeichen, ohne CR oder LF, und kein `checked`.

`PUT_CONTENT` ist als `entryType`-diskriminierte Variante modelliert: Bei `item` enthält `content` immer `text` **und** `checked`; bei `heading` nur `text`. Ein partielles Feld-Update und ein Server-Toggle sind nicht zulässig.

```json
// gültig: vollständiger Item-Inhaltsstand
{
  "kind": "PUT_CONTENT",
  "entryId": "entry-1",
  "entryType": "item",
  "content": { "text": "replacement", "checked": false }
}

// ungültig: checked fehlt, daher kein vollständiger Item-Inhaltsstand
{
  "kind": "PUT_CONTENT",
  "entryId": "entry-1",
  "entryType": "item",
  "content": { "text": "replacement" }
}
```

### Agenten-Tokens (ADR-28, Phase 1 und 2)

Normative Schemata: `agentTokenCreateRequestSchema`, `agentTokenSummarySchema`, `agentTokenListResponseSchema`, `agentTokenCreateResponseSchema`, `agentTokenRevokeResponseSchema`, `agentTokenRevokeAllResponseSchema`, `agentWhoamiResponseSchema`, `agentStreamStateResponseSchema` sowie `AGENT_TOKEN_SCOPES`, `AGENT_TOKEN_CREATABLE_SCOPES`, `AGENT_TOKEN_WRITE_SCOPES`, `AGENT_TOKEN_RESERVED_SCOPE` und `AGENT_TOKEN_LIMITS`. Die `/v1/agent/`-Routen verwenden dieselben Schemata wie die App (`streamsListResponseSchema`, `streamEntriesResponseSchema`, `searchResponseSchema`, `onlineMutationRequestSchema`, `onlineResolveRequestSchema`, `onlineResultSchema`); es gibt keine DTO-Kopien.

- **Verwaltung** (`/v1/account/agent-tokens`): nur Cookie-Sitzung; schreibende Routen verlangen zusätzlich exakten `Origin` und CSRF-Header. Anlegen: `{ name, scopes, streamIds, expiresAt, password, deleteAcknowledged? }`. `name` folgt den Streamnamensregeln (1–80 UTF-16-Zeichen, einzeilig, ohne Rand-Leerraum). `scopes` sind frei kombinierbar (mindestens eines, ohne Duplikate); seit Phase 2 sind `read`, `create`, `check`, `edit` und `delete` anlegbar; das reservierte `streams:manage` ergibt `400 INVALID_REQUEST` „Scope is reserved: streams:manage“. Mit `delete` ist `deleteAcknowledged: true` Pflicht – die bestätigte Warnung, dass Agenten-Löschungen nur der Agent selbst 5 s lang rückgängig machen kann und sonst nur ein Backup-Restore hilft (ADR-28 §5) –, sonst `400` „Delete scope requires acknowledgement.“; ohne `delete` ist das Feld wirkungslos. `streamIds: null` gilt für alle Streams einschließlich künftiger, sonst 1–100 eigene, nicht gelöschte Streams (fremde/gelöschte: `403`). `expiresAt: null` oder ein künftiger UTC-Zeitpunkt (`…Z`, sonst `400`). Das Passwort wird erneut geprüft (falsch: `403 FORBIDDEN` „Password confirmation failed.“) und teilt sich die Login-Begrenzung desselben Kontos (`429`). Höchstens 10 aktive (nicht widerrufene, nicht abgelaufene) Tokens, sonst `409 CONFLICT`.
- **Klartext** `dsl_at_` + 43 Zeichen base64url erscheint ausschließlich einmal in der `201`-Antwort (`token`); Liste, `whoami` und Fehler enthalten weder Token noch Hash noch Teile davon. Gespeichert wird nur SHA-256 (base64url).
- **Widerruf**: `DELETE …/:tokenId` ist idempotent (`200 { revoked: true, tokenId }`), fremde oder unbekannte IDs `403`; `POST …/revoke-all` liefert `{ revokedCount }`, ebenfalls idempotent. Die Liste zeigt keine widerrufenen Tokens.
- **Bearer** (`/v1/agent/`, mit Schrägstrich): genau ein Header `Authorization: Bearer dsl_at_<43>`. Fehlend, falsch geformt, unbekannt, abgelaufen (`expires_at <= jetzt`), widerrufen oder nach `auth_generation`-Wechsel: einheitlich `401 UNAUTHENTICATED` „Authentication is required.“ mit `WWW-Authenticate: Bearer`. Fehlendes Recht `403` „Scope required: read“; nicht freigegebener, fremder oder gelöschter Stream `403` „Stream access is not permitted.“ Liste, Einträge und Suche filtern identisch. `whoami` liefert `{ tokenId, name, scopes, streamIds, expiresAt }` (`streamIds: null` = alle Streams; sonst nur die ausgewählten Streams, die der Agent noch lesen darf – gelöschte Streams und verlorene Mitgliedschaften fallen wie in der Streamliste weg, die Liste kann daher leer sein). `last_used_at` wird höchstens einmal pro Minute geschrieben; liegt der gelesene Wert schon in der aktuellen Minute, öffnet ein Lesezugriff keine Schreibtransaktion.
- **Trennung**: Unter `/v1/agent/` führen Sitzungs- oder CSRF-Cookie und jeder `Origin`-Header zu `400 INVALID_REQUEST`; außerhalb führt jeder `Authorization`-Header zu `400` (auch `/v1/account/agent-tokens`). Die globale Origin-Prüfung gilt weiter für alle Nicht-Agentenpfade.
- **Begrenzung**: 120 Anfragen je Token und Minute (davon höchstens 30 an `…/mutations`; `resolve` zählt nicht als Mutation, damit ein Token am Limit seinen unklaren Ausgang noch klären kann), gezählt erst nach erfolgreicher Tokenprüfung; Überschreitung `429 RATE_LIMITED` mit `Retry-After` (Sekunden). Fehlversuche werden nicht begrenzt und verbrauchen kein Kontingent.
- `last_used_at` wird minutengenau höchstens einmal pro Minute nach der fertigen Leseabfrage geschrieben (best effort, ohne Warten auf die Schreibsperre); scheitert das, bleibt die Leseantwort unberührt.
- **Zustand** (`GET …/streams/:streamId/state`, `agentStreamStateResponseSchema`): `{ precondition, entries: [{ entryId, type }] }` in Ordnungsreihenfolge, ohne Text, Haken oder Zeitstempel – genug für `create`, `delete` und `reorder` ohne `read`. Erlaubt mit `read` oder einem Schreibrecht (sonst `403` „Scope required: read or a write scope“); Streamfilter wie bei den Leserouten.
- **Mutationen** (`POST …/streams/:streamId/mutations`): `OnlineMutationRequest`/`OnlineResult` wie in der App, gleiche Validierung und 16-KB-Grenze. Recht je Befehl: `create` → `create`; `edit` eines Eintrags (`type: 'item'`) → `check` oder `edit`; `edit` einer Überschrift und `reorder` → `edit`; `delete`, `deleteMany` und `undo` → `delete`. Prüfreihenfolge in einer `BEGIN IMMEDIATE`-Transaktion: Token gültig (`401`) → Stream erlaubt, Mitgliedschaft, Rolle ≠ `viewer` (`403` „Stream access is not permitted.“) → Recht nach Befehlsart (`403` „Scope required: …“, auch bei veralteter Precondition) → Ergebnisdatensatz (exakte Wiederholung, andere Nutzlast `409`) → Precondition (`409`) → nur für Tokens ohne `edit`: Ziel muss ein lebender Eintrag vom Typ `item` sein und `content.text` exakt dem gespeicherten Text entsprechen, sonst `403` „Scope required: edit“ → Mutation. Ein fehlender Eintrag bleibt `409` wie in der App. Fehlermeldungen enthalten weder Token noch Eintragstext.
- **Resolve** (`POST …/mutations/resolve`): braucht ein Schreibrecht (`403` „Scope required: a write scope“). Ergebnisdatensätze, Wiederholung, `resolve` und `undo` gelten je `actor_key` (= Token-ID): Ein Token sieht, versiegelt oder widerruft keine Operation der App oder eines anderen Tokens und umgekehrt, auch bei gleicher Operation-ID; unbekannte IDs werden nur im eigenen Akteursraum als `cancelled` versiegelt. Das `undo` einer Agenten-Löschung gelingt nur demselben Token innerhalb von 5 s bei unverändertem Stream.
- **Protokoll**: Token-Zeilen in `online_results` tragen `actor_key`, `token_id`, `command_kind` und `created_at` (kein Eintragstext). `entries.created_by_token_id` wird beim Anlegen durch einen Token gesetzt, `changed_by_token_id` bei Bearbeiten, Abhaken, Löschen und Wiederherstellen durch einen Token; App-Änderungen setzen nur `changed_by_token_id` auf `NULL`. Schreibzugriffe pflegen `last_used_at` in derselben Transaktion.

### Erinnerungen und Web Push (#262, ADR-33, Schema 9)

Normative Schemata: `remindSchema`/`remindBeforeSchema` (in `itemContentSchema`), `personalReminderSchema`, `personalRemindersResponseSchema`, `personalReminderBodySchema`, `pushConfigResponseSchema`, `pushSubscriptionRequestSchema`, `pushSubscriptionResponseSchema`, `pushEndpointRequestSchema`, `pushTestResponseSchema`, `reminderApiErrorSchema`; dazu `REMINDER_BOUNDS`, `PERSONAL_REMINDER_LIMIT` (1000), `reminderFireAt`, `remindsEqual` (`packages/contracts/src/reminder.ts`) und `isAllowedPushEndpoint`/`PUSH_SERVICES` (`packages/contracts/src/push.ts`). Die neuen persönlichen Routen sind Opt-in; bestehende Eintragsantworten erhalten nur das optionale `content.remind`, keine persönlichen Daten. `API_VERSION` bleibt `"1"`.

- **`content.remind`:** `before.unit` `minutes` 0–999, `hours` 1–999, `days` 1–365 (ganze Zahlen, als Union im Schema), `zone` IANA-Zone wie `due.zone` (Muster, 1–64 Zeichen, im Schreibpfad `isValidTimeZone`). Nur an `item` und nur mit `due`, sonst `400`. Vollständiger Inhaltsstand wie `due` ([Onlinevertrag](../ONLINE-MUTATIONS.md)).
- **Persönliche Erinnerungen (Cookie-Sitzung, schreibend mit Origin/CSRF, nur Mitglieder, sonst `403`):** `GET /v1/streams/:streamId/personal-reminders` → `{ reminders: [{ entryId, before, zone }] }` – nur die eigenen, nur nicht gelöschte Einträge; nie fremde Konto-IDs. `PUT /v1/streams/:streamId/entries/:entryId/personal-reminder` mit `{ before, zone }` → `200 { entryId, before, zone }` (idempotent; gleicher Wert ändert nichts). Verlangt ein lebendes `item` dieses Streams mit Fälligkeit (`400`), unbekannter Eintrag `404 NOT_FOUND`, mehr als 1000 je Konto `409 REMINDER_LIMIT`. `DELETE …/personal-reminder` → `204`, idempotent. Ohne Fälligkeit ruht eine bestehende persönliche Erinnerung; beim Ende der Mitgliedschaft und beim Löschen des Streams wird sie in derselben Transaktion gelöscht. Ein Server vor #262 antwortet `404` – die App zeigt dann keine persönlichen Erinnerungen, ohne Fehler.
- **Agentenrouten (Bearer, ADR-28):** `GET /v1/agent/streams/:streamId/personal-reminders` (Recht `read`), `PUT`/`DELETE /v1/agent/streams/:streamId/entries/:entryId/personal-reminder` (Recht `edit`, zählen als Mutation gegen das 30/min-Limit). Die Erinnerung gehört dem Token-Besitzer; Streamauswahl und Mitgliedschaft wie bei allen Agentenrouten.
- **Push-Konfiguration und Geräte (Cookie-Sitzung):** `GET /v1/push/config` → `{ available: false }` ohne Versanddienst (`DREAM_STREAM_PUSH_RELAY_ORIGIN` fehlt), sonst `{ available: true, publicKey }` (VAPID, base64url, 87 Zeichen). `PUT /v1/account/push-subscriptions` mit `{ endpoint, keys: { p256dh, auth }, zone }` → `200 { registered: true }`: Upsert über den Endpunkt, an die aufrufende Sitzung gebunden; bekannter Endpunkt mit anderen Schlüsseln → `409 PUSH_SUBSCRIPTION_CONFLICT` (Zeile unverändert); Endpunkt außerhalb der Allowlist (exakte Hosts `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `<label>.notify.windows.com`, je mit fester Pfadform) → `400 PUSH_ENDPOINT_NOT_ALLOWED`; höchstens 10 Geräte je Konto (ältestes ohne Erfolg wird verdrängt) und 10 Aufrufe pro Minute (`429`). `POST /v1/account/push-subscriptions/remove` mit `{ endpoint }` → `204` (POST-Körper statt Query: der Endpunkt ist eine Fähigkeits-URL und erscheint nie in URLs oder Logs). `POST /v1/account/push-subscriptions/test` mit `{ endpoint }` → `{ outcome: 'accepted' | 'rejected' | 'unclear' }` für ein Gerät dieser Sitzung (sonst `404`), höchstens 3 pro Minute, ohne Versanddienst `409`. Logout löscht die Geräte der Sitzung.
- **Versand:** Planer im API-Writer (alle 30 s, Nachholen bis 1 h, höchstens einmal je Gelegenheit und Gerät, Tabelle `reminder_deliveries`); Verschlüsselung (RFC 8291) und VAPID (RFC 8292) in der API, Versand über den Dienst `push-relay` (`POST /v1/relay/push`, nur aus dem internen Netz `push`; Antwort `{ outcome: 'accepted' | 'rejected' | 'not_sent' | 'unknown', status?, retryAfter? }`). Details und Wiederholungsregeln: ADR-33 §4–§6.

## Sync-Umschlag und Befehle

Ein Umschlag enthält `protocolVersion`, `serverEpoch`, `streamId`, `writerOrigin`, `envelopeNumber` und mindestens einen Befehl. Ein gespeicherter Umschlag bleibt unverändert; Retry verwendet dieselbe Umschlagnummer und dieselbe Nutzlast. Die Bindung von erneutem Umschlag an gespeicherten Digest, lückenlose Writer-Fortschritte und Autorisierung bleiben Serververantwortung.

```json
// gültig: Zähler als verlustfreier String
{
  "protocolVersion": "1",
  "serverEpoch": "epoch-1",
  "streamId": "stream-1",
  "writerOrigin": "writer-1",
  "envelopeNumber": "9007199254740992",
  "commands": [
    {
      "kind": "PUT_CONTENT",
      "entryId": "entry-1",
      "entryType": "item",
      "content": { "text": "replacement", "checked": false }
    }
  ]
}

// ungültig: JSON-Number statt Dezimalstring und leerer Befehlssatz
{
  "protocolVersion": "1",
  "serverEpoch": "epoch-1",
  "streamId": "stream-1",
  "writerOrigin": "writer-1",
  "envelopeNumber": 1,
  "commands": []
}
```

| Befehl             | Ausschließliche Semantik                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `CREATE`           | unbekannte Identität mit unveränderlichen Metadaten und vollständigem Anfangsinhalt anlegen           |
| `PUT_CONTENT`      | vollständigen Text-/Checkboxstand ersetzen; Tombstone nicht wiederbeleben                             |
| `DELETE_BATCH`     | bekannte IDs löschen; keine unbekannten IDs materialisieren                                           |
| `RESTORE_BATCH`    | bekannte IDs ausdrücklich mit vollständiger Nutzlast und Referenzreihenfolge wiederherstellen         |
| `SET_MANUAL_ORDER` | ausschließlich eine beim abgeschlossenen Drag erfasste ID-Folge setzen; keine Inhalte oder Löschungen |

`entryId`, `streamId`, `type` und ursprüngliches `createdAt` sind pro Eintrag unveränderlich. Umschlagfelder einschließlich Befehlssatz sind nach Persistenz unveränderlich. Ein Create mit bekannter ID darf diese Felder nicht umdeuten; ein gewöhnlicher `PUT_CONTENT` oder `SET_MANUAL_ORDER` belebt keinen Tombstone. Eine empfangene Ordnung löscht keine in ihr fehlenden IDs.

`syncCommandExamples` exportiert für `CREATE`, beide `PUT_CONTENT`-Inhaltsformen, `DELETE_BATCH`, `RESTORE_BATCH` und `SET_MANUAL_ORDER` jeweils einen gültigen und einen ungültigen Payload. Die ungültigen Fälle decken unter anderem fehlenden Item-Status, mehrzeilige Heading-Texte, doppelte IDs und leere Restore-Batches ab.

## Pull, Cursor, Epoche und Fehler

`sync.pull` akzeptiert einen optionalen Cursor `{ epoch, revision }` und liefert einen `SNAPSHOT` oder `DELTA` mit neuem Cursor. Der Cursor ist keine JavaScript-Number. Ein Epochenwechsel verlangt einen kontrollierten Vollabgleich; er löscht keine lokale, noch unbestätigte Absicht.

Der Fehlerumschlag lautet:

```json
{
  "error": {
    "code": "PROTOCOL_GAP",
    "message": "Envelope number is not contiguous."
  }
}
```

Definierte Codes: `INVALID_REQUEST`, `UNAUTHENTICATED`, `FORBIDDEN`, `PROTOCOL_GAP`, `DIGEST_CONFLICT`, `EPOCH_MISMATCH`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL_ERROR`. Fachliche No-ops wie ein gewöhnliches Edit auf einem Tombstone bleiben quittierbare reguläre Ergebnisse und sind nicht als stilles Queue-Leeren zu interpretieren.

`errorExamples.valid` enthält einen Umschlag für jeden definierten Code; `errorExamples.invalid` deckt unbekannte Codes sowie fehlende und zusätzliche Felder ab. Diese Beispiele dokumentieren nur die Wire-Validierung, nicht die Verfügbarkeit einer Route oder die spätere Serverklassifizierung einzelner Fehler.

## Referenzen

- `docs/SPECIFICATION.md`: AUTH-02/03, TXT-01/02/03, CON-01 bis CON-05, AC-22, AC-33, AC-34.
- `docs/SYNC-PROTOCOL.md`: Invarianten, §§3–5 und §§10–11.
- `docs/adr/ADR-04-separate-sync-commands.md` bis `ADR-08-held-delete-explicit-undo.md`, `ADR-12-cookie-auth-security.md`, `ADR-14-manual-backup-restore-epoch.md`, `ADR-16-json-schema-contract-dialect.md`, `ADR-28-agent-tokens-mcp.md`.
