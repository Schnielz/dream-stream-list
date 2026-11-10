# ADR-24 – Minimales Offline: PWA-Hülle, Lesecache und kleine Warteschlange

**Status:** Accepted – Entscheidung Nils, 10. November 2026 (alle fünf offenen Fragen wie empfohlen), nach unabhängigem Architekturreview und Nachprüfung  
**Datum:** 2026-11-10  
**Entscheidungsgrundlage:** [ADR-23](ADR-23-vpn-first-minimal-offline.md) Punkt 2, Issue [#137](https://github.com/Schnielz/dream-stream-list/issues/137), Onlinevertrag ([ONLINE-MUTATIONS](../ONLINE-MUTATIONS.md), [ADR-18](ADR-18-online-mutation-results.md))  
**Supersedes / Superseded by:** Ändert für genau zwei Befehle (Neuanlage `create`, Abhaken `check`) und für den Lesecache folgende bisherigen Regeln; alles andere bleibt gültig. ADR-04 bis ADR-09 (volle Sync-Engine) bleiben zurückgestellt.

| Stelle                                                                      | Bisher                                                                                                                               | Neu (nur `create`/`check` bzw. Lesecache)                                                                                     | Doku-Update in                        |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| [ADR-18](ADR-18-online-mutation-results.md) Entscheidung                    | UI wiederholt nicht automatisch; Aufklärung nur ausdrücklich; scheitert sie → Sperre                                                 | Warteschlange klärt automatisch per `resolve` und sendet danach mit neuer ID; Sperre nur der Warteschlange, nicht des Streams | Phase 2                               |
| [ONLINE-MUTATIONS](../ONLINE-MUTATIONS.md) „Aufklärung statt blindem Retry“ | Kein automatisches Replay; stale Entwurf nicht automatisch erneut senden; nur Tab-Speicher, keine Speicherung privater Eintragstexte | wie hier beschrieben                                                                                                          | Phase 1 (Speicherung), Phase 2 (Rest) |
| [V1-SCOPE](../V1-SCOPE.md) „Nicht Teil der Online-V1“ und V1-AC-06          | Keine Offline-Outbox, kein automatisches Replay                                                                                      | kleine Warteschlange gemäß diesem ADR; Abnahme über die Kriterien im [Taskbrief](../MINIMAL-OFFLINE.md)                       | Phase 2                               |
| [AGENTS.md](../../AGENTS.md) Produktgrenzen                                 | „kein blindes Retry, keine automatische Offlinequeue“                                                                                | Ausnahme laut ADR-24; blindes Retry bleibt verboten                                                                           | Phase 2                               |
| [development-state.md](../../development-state.md)                          | „keine Crash-Durability oder Offlinequeue“                                                                                           | aktueller Stand je Phase                                                                                                      | Phase 1 und 2                         |

## Kontext

Unterwegs funktioniert die App über Tailscale (ADR-23). Ohne Netz (Funkloch, Keller, VPN aus) ist sie heute nicht nutzbar: Ein Reload zeigt nichts, Schreiben wird mit „Offline: nicht gesendet“ abgelehnt. Bricht die Verbindung während des Sendens ab, bleibt der Stream gesperrt, bis eine Aufklärung über das Netz gelingt.

Der Server bietet schon, was eine kleine Warteschlange sicher macht (geprüft in `apps/api/src/storage/online.ts`):

- Operation-ID und SHA-256-Digest des ganzen Requests (inklusive Precondition) werden dauerhaft gespeichert und **vor** der Token-Prüfung verglichen. Eine exakte Wiederholung liefert das alte Ergebnis, eine abweichende Wiederverwendung 409.
- `mutations/resolve` liefert das Ergebnis einer Operation oder versiegelt eine unbekannte ID dauerhaft als `cancelled`; ein verspätetes Original ändert danach nichts. Der Datensatz ist an **Konto, Stream und ID** gebunden: Ein Resolve mit falschem Stream versiegelt einen neuen Datensatz und meldet `cancelled`, obwohl das Original angewendet sein kann.
- Ein Precondition-Token für den ganzen Stream rotiert bei **jeder** Mutation; ein Write auf älterem Token gibt 409.
- 409 bündelt veralteten Token, fehlenden Eintrag, ID-Reuse und Undo-Fehler; 403 bündelt CSRF/Origin, fremden Stream und fehlende Schreibrolle.

Folge für eine Warteschlange: Schon der zweite offline angelegte Eintrag trägt einen veralteten Token. Jeder Befehl muss deshalb vor dem Senden auf den aktuellen Stand **neu aufgesetzt** werden (Rebase). Das ist die eigentliche Entscheidung.

## Entscheidung

### 1. Installierbare App-Hülle (Phase 1)

- Web-App-Manifest (Name, Icons, `display: standalone`, `start_url`/`scope` = `/`) und Service Worker über `@angular/service-worker` in exakt der Angular-Version des Projekts (neue Abhängigkeit, kein anderes Paketupdate).
- Der Service Worker cached nur die App-Hülle (HTML, JS, CSS, Icons). Requests auf `/v1/*` und `/health` werden nie aus dem Cache beantwortet oder dort gespeichert (Angular-SW reicht sie ans Netz durch; `navigationUrls` schließt beide aus). Die API bleibt `no-store`.
- Neue Version: Hinweis „Neue Version verfügbar – neu laden“, aber nur, wenn die Warteschlange nicht gerade sendet. Bei einem IndexedDB-Versionswechsel (`onversionchange`) schließen ältere Tabs ihre Verbindung und stoppen ihren Sender.
- `docker/nginx.conf`: exakte `location =`-Blöcke mit `Cache-Control: no-cache` für `/ngsw-worker.js`, `/ngsw.json` und `/manifest.webmanifest` (die bestehende Regex-Location für `.js/.json` greift sonst zuerst), MIME-Typ `application/manifest+json`. Repo-Datei, keine Host- oder Proxyänderung.
- IndexedDB und Service Worker hängen an der Origin `https://dream-stream.example.com:8443`. Ein Wechsel von Host oder Port verliert Cache und Warteschlange; vorher müssen alle Änderungen gesendet sein.

### 2. Lesecache je Konto (Phase 1)

- Jede erfolgreich gelesene Streamliste und jeder Stream wird in IndexedDB gespeichert (Schlüssel `accountId` + `streamId`, mit Zeitpunkt). Die Precondition wird **nicht** in den Lesecache übernommen. Online lädt die App nach dem Login alle eigenen Streams einmal vor (höchstens 20).
- Schlägt das Laden fehl (offline, Timeout, 5xx), zeigt die App den Cache sichtbar als veraltet: „Offline – Stand von 14:32“. Der Cache ist nie Grundlage eines Writes. Ein 403 beim Lesen eines Streams entfernt ihn aus dem Cache.
- Offline-Start ohne bestätigte Sitzung: Die App zeigt den Cache des zuletzt bestätigten Kontos (in IndexedDB vermerkt) mit „Offline – Anmeldung nicht geprüft, Stand von …“. Neue Einträge in die Warteschlange werden diesem Konto zugeordnet.
- Gespeichert werden Eintragstexte, keine Passwörter, Cookies oder Tokens.

### 3. Warteschlange nur für Neuanlage und Abhaken (Phase 2)

Jeder Eintrag speichert unveränderlich `accountId`, `streamId`, Art, Inhalt, Erfassungszeit und Phase:

| Phase      | Bedeutung                                           | Darf geändert/verworfen werden                               |
| ---------- | --------------------------------------------------- | ------------------------------------------------------------ |
| `pending`  | noch nie gesendet, keine Operation-ID               | ja (Verwerfen; Haken einer wartenden Neuanlage)              |
| `inflight` | Operation-ID gespeichert, Ausgang offen oder unklar | **nein**; erst nach `resolve` → `cancelled` wieder `pending` |

| Art      | Inhalt                                              | Anwendbar, wenn …                                                                                                                                                                                                                                             |
| -------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create` | Typ und Inhalt wie im Vertrag (`OnlineCommand`)     | immer: Anhängen überschreibt nichts. Landet am Listenende zum Sendezeitpunkt.                                                                                                                                                                                 |
| `check`  | `entryId`, Text beim Abhaken, alter und neuer Haken | Prüfreihenfolge: Eintrag fehlt → Konflikt; Text anders → Konflikt; Haken schon Zielwert → erledigt ohne Write; Haken = alter Wert → senden. Mehrfaches Umschalten offline wird zu einem Eintrag zusammengefasst (zurück auf Ausgangswert = Eintrag entfällt). |

Ablauf je Eintrag. Ein Sender pro Gerät (Web Lock `dream-stream-outbox`, auch über Tabs):

1. **`inflight`:** `resolve` mit der gespeicherten Operation-ID und genau dem gespeicherten Stream. `applied` → erledigt. `cancelled` → Phase `pending`, weiter mit 2.
2. **Frisch lesen** (`GET` des Streams). Token, Text und Haken für die Prüfung stammen aus **derselben** Antwort; zusammen mit der Server-CAS kann zwischen `GET` und `POST` keine Textänderung überschrieben werden (jede Mutation rotiert den Token → 409).
3. **Neue Operation-ID zuerst in IndexedDB speichern** (Phase `inflight`), dann `POST` mit dem frischen Token. Der Token selbst wird nicht gespeichert, weil er nie wiederverwendet wird; ein unklarer Ausgang wird immer per `resolve` geklärt, nie durch Wiederholen.
4. **Antwort einordnen.** Die Tabelle gilt für jede Anfrage des Senders: `resolve` (Schritt 1), `GET` (Schritt 2) und `POST`.

| Antwort                                                           | Folge                                                                                                                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 200 mit gültigem Ergebnis zur Operation-ID                        | `applied` → entfernen; `cancelled` → `pending`, zurück zu 2                                                                                                                                                                    |
| 409                                                               | Kein Write erfolgt. Zurück zu 2 (`check`: Prüfreihenfolge neu). Nach drei 409 in Folge pausiert die **ganze** Warteschlange mit Backoff (Reihenfolge bleibt), **kein** Konflikt                                                |
| 400 `INVALID_REQUEST`                                             | Kein Write. Eintrag entfernen, Hinweis „Nicht übernommen“ mit Grund, Warteschlange läuft weiter (sollte durch Prüfung beim Erfassen nicht vorkommen)                                                                           |
| 401                                                               | Anhalten; „Anmelden, um N Änderungen zu senden“                                                                                                                                                                                |
| 403                                                               | Streamliste neu lesen. Stream nachweislich weg oder nur noch mit Rolle `viewer` → Hinweis „Stream nicht mehr verfügbar“ bzw. „keine Schreibrechte“ für seine Einträge, weiter mit anderen Streams. Sonst (z. B. CSRF) anhalten |
| alles andere (Netzfehler, Timeout, 5xx, 404, 413, 429, kein JSON) | Ausgang unklar, Phase bleibt `inflight`, ganze Warteschlange anhalten                                                                                                                                                          |

Ein Konflikt hält spätere Einträge nicht auf, ein unklarer Ausgang hält die ganze Warteschlange an. Gesendet wird beim App-Start, beim `online`-Ereignis, nach erfolgreichem Lesen und per Button „Jetzt senden“; Backoff ab 30 s, verdoppelt bis 5 min.

**Startbedingung:** Der Sender startet erst nach einer online bestätigten Sitzung und nur, wenn deren Konto der `accountId` der Einträge entspricht; sonst gilt der Ablauf „Login mit anderem Konto“ (Abschnitt 4). So wird nie ein `resolve` unter fremdem Konto gesendet.

**Konto- und Sitzungsgrenze:** Jede IndexedDB-Transaktion der Warteschlange prüft, dass `accountId` und die bestehende Sitzungsepoche (`dream-stream-session-change`) noch die sind, mit denen der Sender gestartet ist. Sonst werden späte Antworten verworfen, ohne etwas zu speichern oder anzuzeigen.

**Online und Warteschlange zusammen:**

- Solange die Warteschlange des Kontos nicht leer ist, gehen auch online `create` und `check` in die Warteschlange (und werden sofort gesendet). Damit bleibt die Erfassungsreihenfolge erhalten.
- Bearbeiten, Löschen und Verschieben eines Eintrags mit wartendem Haken sind gesperrt, bis der Haken gesendet ist. Online-`edit` sendet immer den bestätigten Serverstand.
- Bricht beim normalen Online-Senden einer Neuanlage oder eines Hakens die Verbindung ab, wandert die Operation mit ihrer ID als `inflight` in die Warteschlange; der Stream ist dadurch nicht gesperrt. Bearbeiten, Löschen, Sortieren und Undo behalten die bestehende Sperre mit Aufklärung.

### 4. Bedienung, Logout und Kontowechsel

- Kopfzeile: „Offline – Stand von …“ bzw. „3 Änderungen warten“. Wartende Neuanlagen stehen am Listenende mit Kennzeichen „wartet“, wartende Haken zeigen den neuen Wert mit demselben Kennzeichen. `inflight`-Einträge zeigen „wird gesendet“ und sind nicht änderbar.
- Konflikte erscheinen unter „Nicht übernommen“ mit Grund und eigenem Text. „Erneut hinzufügen“ legt ausdrücklich einen neuen Eintrag an, „Verwerfen“ entfernt den Hinweis. Nichts verschwindet still.
- **401** (Sitzung abgelaufen) löscht nur den Sitzungszustand im Speicher, **nicht** Cache und Warteschlange. Nach erneutem Login desselben Kontos geht es weiter.
- **Logout** mit wartenden Änderungen fragt: „N Änderungen sind noch nicht gesendet und gehen beim Abmelden verloren.“ Nach Bestätigung werden Cache und Warteschlange sofort lokal gelöscht und die Sitzungsepoche erhöht, unabhängig vom Ergebnis des Server-Logouts; ein nicht bestätigter Server-Logout wird wie heute angezeigt.
- **Login mit anderem Konto:** Liegen Daten eines anderen Kontos auf dem Gerät, fragt die App vor jeder Anzeige: „Auf diesem Gerät warten N Änderungen eines anderen Kontos. Verwerfen und fortfahren?“ Nein → das neue Konto wird wieder abgemeldet. Inhalte des anderen Kontos werden nie gezeigt.
- `navigator.storage.persist()` wird angefragt; das Ergebnis wird nicht als Garantie dargestellt.

### Nicht-Ziele

Offline Bearbeiten, Löschen, Sortieren, Undo; Streams offline anlegen, umbenennen oder löschen; Mehrgeräte-Merge; Senden bei geschlossener App (Background Sync); Push; Server- oder Vertragsänderungen. Die DSL-Pakete 022–030 bleiben im Backlog.

## Alternativen

- **Volle Sync-Engine (ADR-04 bis ADR-09):** löst alle Befehle offline, kostet aber Wochen. Laut ADR-23 zurückgestellt.
- **Serverseitiger Append-Befehl ohne Precondition:** spart den Rebase für Neuanlagen, ändert aber Vertrag, Server und Digest-Regeln. Der Client-Rebase braucht keine Serveränderung. Zurückgestellt.
- **Warteschlange ohne Rebase (Original-Token senden):** Schon der zweite Eintrag scheitert mit 409. Verworfen.
- **Exakte Wiederholung nach unklarem Ausgang statt `resolve`:** wäre durch den Digest ebenfalls duplikatsicher, scheitert aber nach jeder Zwischenänderung am veralteten Token und lässt den Ausgang offen. `resolve` beweist den Ausgang. Verworfen.
- **Abhaken blind auf neuen Stand:** `edit` sendet den vollständigen Inhalt; ein anderswo geänderter Text würde überschrieben. Verworfen.
- **Cache im Service Worker statt IndexedDB:** nicht pro Konto trennbar. Verworfen.
- **Eigener Service Worker:** keine Abhängigkeit, aber Versionierung und Update-Erkennung selbst gebaut. Verworfen.
- **Background Sync API:** nicht überall verfügbar, schwer testbar. Zurückgestellt.

## Konsequenzen

- **Private Daten auf dem Telefon:** Eintragstexte liegen unverschlüsselt in IndexedDB. Wer das entsperrte Telefon hat, kann sie sehen; für ein persönliches Gerät bewusst akzeptiert. Logout löscht sie.
- **Reihenfolge:** Offline angelegte Einträge landen am Listenende zum Sendezeitpunkt; hat zwischendurch jemand anderes angehängt, stehen dessen Einträge davor.
- **Konservativ beim Abhaken:** Ein geänderter Text verhindert den Haken (Konflikt-Hinweis). ABA-Fälle (Text geändert und wieder zurück) gelten als unverändert; bewusst akzeptiert.
- **Keine Duplikate:** Eine gespeicherte Operation-ID wird nie mit anderem Inhalt gesendet und nie verworfen, bevor `resolve` den Ausgang kennt; Konto und Stream des Resolve sind immer die gespeicherten.
- **Restore:** Nach einem Backup-Restore (#155) kann `resolve` `cancelled` melden, obwohl die Operation vor dem Restore angewendet war. Das erneute Senden ist dann erwünscht, weil der Eintrag mit dem Restore verloren ging.
- **App-Updates:** Ein Service Worker kann alte Versionen länger ausliefern; mitigiert durch `no-cache` und Update-Hinweis. Die IndexedDB hat eine Schemaversion; unbekannte Daten werden behalten, aber nicht gesendet (Hinweis).
- **Token-Wechsel durch den Sender:** Während die Warteschlange sendet, rotiert der Token; ein gleichzeitiges Online-Bearbeiten, -Löschen oder -Sortieren kann daher gelegentlich 409 bekommen und verlangt wie heute eine Prüfung.
- **Aufwand:** zwei PRs (Phase 1: Hülle, Lesecache, Anzeige; Phase 2: Warteschlange, Sender, Regeln aus 3 und 4, Doku-Updates laut Tabelle oben). Neue Abhängigkeit `@angular/service-worker`; keine Server-, Vertrags-, Infrastruktur- oder Rechteänderung. Phase 1 ändert `docker/nginx.conf` und baut deshalb auch im PR das Image.

## Verifikation

Noch nichts ausgeführt; die Entscheidung ist keine Implementierungsabnahme. Geplant:

- **Unit (Vitest), Zustandsautomat mit gefälschter API:** Resolve zuerst; `cancelled` → neue ID; 409-Rebase und Backoff; Prüfreihenfolge `check`; Zusammenfassen mehrfachen Umschaltens; Absturz zwischen „ID gespeichert“ und `POST`; 403 durch CSRF gegenüber gelöschtem Stream; 401 behält Daten; Konto-/Epochenwechsel verwirft späte Antworten; `inflight` nicht änderbar.
- **E2E (Playwright, Mock-API):** `context.setOffline(true)`: Reload zeigt Cache mit Stand; Anlegen und Abhaken offline; Wiederverbinden sendet in Reihenfolge; Konflikt sichtbar; zwei Tabs mit Web Lock senden nur einmal; Logout während ein anderer Tab sendet.
- **E2E real (echte API/SQLite):** zwei Neuanlagen und ein Haken offline, dann online: genau drei Writes; Fremdänderung am Text → Konflikt statt Überschreiben; abgebrochene Antwort (ACK-Verlust) → Fremdänderung → `resolve` liefert `applied`, keine Doppelanlage; `resolve` gegen ein verzögertes Original → `cancelled`, Original wirkungslos.
- **Gerät (Nils):** Galaxy S25, Vivaldi: installieren, Flugmodus, App neu öffnen, Liste sichtbar, anlegen und abhaken, App mitten im Senden beenden, Flugmodus aus, alles genau einmal da; Logout-Warnung.

## Referenzen

- [ADR-23](ADR-23-vpn-first-minimal-offline.md), [ADR-18](ADR-18-online-mutation-results.md), [ADR-17](ADR-17-online-first-v1.md), zurückgestellt: [ADR-07](ADR-07-durable-local-intents.md)
- [Onlinevertrag](../ONLINE-MUTATIONS.md), [V1-Scope](../V1-SCOPE.md), [Taskbrief](../MINIMAL-OFFLINE.md), Issue [#137](https://github.com/Schnielz/dream-stream-list/issues/137)
