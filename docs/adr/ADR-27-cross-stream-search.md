# ADR-27 – Streamübergreifende Inhaltssuche über einen Lese-Endpunkt

**Status:** Accepted – Variante A durch den Orchestrator im Implementierungsbrief zu #179 entschieden; unabhängiges Review mit Nachprüfung der Korrekturrunde am 12. November 2026 bestanden  
**Datum:** 2026-11-12  
**Entscheidungsgrundlage:** Issue [#179](https://github.com/Schnielz/dream-stream-list/issues/179) (Wunsch Nils, 12. November 2026, AC 1–7), V1-AC-05 (sichere Suche im Stream), [ADR-11](ADR-11-worker-search-variable-viewport.md), [ADR-16](ADR-16-json-schema-contract-dialect.md), [ADR-20](ADR-20-private-multiple-streams.md), [ADR-24](ADR-24-minimal-offline-outbox.md)  
**Supersedes / Superseded by:** keine. Ergänzt ADR-20 um einen Lesepfad; die Worker-Suche aus ADR-11 bleibt der zurückgestellte Weg der Vollversion.

## Kontext

Die Suche in der Streamübersicht filterte bisher nur Streamnamen im Browser. Nils möchte darin auch die Inhalte aller eigenen Streams finden, mit Vorschau (Streamname und Umgebung der Fundstelle) und Sprung in die vorhandene Treffernavigation des Streams. Einträge lädt der Client nur je Stream (`GET /v1/streams/:streamId/entries`). Serverseitige Kontentrennung (ADR-12/20), sichere Hervorhebung ohne HTML (V1-AC-05) und der Offline-Lesecache (ADR-24) müssen erhalten bleiben.

ADR-11 sieht für die Vollversion eine lokale Worker-Suche über einen vollständigen Offline-Datenbestand vor. Dieser Bestand existiert in V1 nicht: Der Lesecache enthält höchstens 20 vorab geladene Streams und ist nicht garantiert vollständig.

## Entscheidung

**Variante A:** neuer Lese-Endpunkt `GET /v1/search?q=` (Routen-ID `search.entries`), Vertrag zuerst in `packages/contracts`.

- **Anfrage:** genau ein Query-Parameter `q`, 1–200 Zeichen, vom Client bereits getrimmt (kein führender oder abschließender Leerraum). Fehlender, leerer, ungetrimmter, wiederholter oder zu langer Wert und zusätzliche Parameter: `400 INVALID_REQUEST` durch die Schemaprüfung.
- **Autorisierung:** Cookie-Sitzung wie `streams.entries`; ohne gültige Sitzung `401 UNAUTHENTICATED`. Kein CSRF-Token (GET, keine Zustandsänderung). `Cache-Control: no-store`.
- **Server:** In **einer** Lesetransaktion werden Sitzung, alle nicht gelöschten Streams mit Mitgliedschaft des Kontos und deren lebende Einträge (`is_deleted = 0`) mit parametrisiertem SQL gelesen. Verglichen wird in TypeScript mit `toLocaleLowerCase('de')`, wörtlich (keine Platzhalter, kein Regex), weil SQLite `lower()`/`LIKE` nur ASCII falten und Umlaute verfehlen würden.
- **Antwort:** `{ hits: [{ streamId, streamName, entryId, type, checked, text }], truncated }`, sortiert nach Streamreihenfolge wie `streams.list`, dann nach der aktiven Reihenfolge des Streams; höchstens 50 Treffer, `truncated` meldet weitere. `checked` ist bei Überschriften `null`. Der volle Eintragstext entspricht den Daten des Entries-Endpunkts; es gibt kein HTML und keine Offsets im Vertrag.
- **Client:** Eine reine Funktion (`apps/web/src/app/search-snippet.ts`) bildet Ausschnitt (±40 Zeichen, Wortgrenzen, „…“) und Markierung als Textsegmente für Online- und Cache-Ergebnisse; Angular rendert sie per Interpolation. Eingabe entprellt (250 ms) und auf 200 Zeichen begrenzt (`maxlength` aus dem Vertrag); späte Antworten älterer Anfragen, einer anderen Sitzung oder nach Verlassen der Übersicht werden verworfen. Ein `401` beendet wie bei den übrigen Lesepfaden die Sitzung (ADR-24 §4), aber nur, wenn noch dieselbe Sitzung aktiv ist. Die Übergabe an die Stream-Suche gilt nur für den Zielstream und verfällt beim Zurückgehen, bei normalem Öffnen oder Wechsel zu einem anderen Stream.
- **Offline (ADR-24):** Bei fehlender Verbindung, Offline-Ansicht oder unerreichbarem Server sucht der Client im Lesecache des Kontos mit denselben Regeln, kennzeichnet das Ergebnis als „veraltet“ mit Stand und nennt nicht gespeicherte Streams. Ohne Cache erscheint ein Hinweis statt eines leeren Ergebnisses.
- **Kein Rate-Limit:** Wie die übrigen Lese-Endpunkte (`streams.list`, `streams.entries`) ohne eigene Begrenzung; die Eingabe ist entprellt, die Antwort auf 50 Treffer begrenzt, und nur angemeldete Konten erreichen die Suche.

**Nicht-Ziele:** FTS5/Volltextindex, unscharfe Suche, Suche in Linkvorschauen, Teilen/Mitgliederverwaltung, Suche in noch nicht gesendeten Einträgen der Warteschlange.

## Alternativen

- **B – nur clientseitig** (alle Streams laden und lokal durchsuchen, vgl. ADR-11): kein neuer Endpunkt, aber N Requests je Suche oder ein vollständiger lokaler Bestand, den V1 nicht hat (Prefetch höchstens 20 Streams, best effort). Ergebnis wäre online still unvollständig. Zurückgestellt bis zur Vollversion mit ADR-11.
- **SQL `LIKE`/`instr` mit `lower()`:** einfacher, aber umlautblind und mit `%`/`_`-Escaping fehleranfällig. Verworfen.
- **FTS5:** schneller bei großen Beständen, aber Migration, Tokenizer-/Umlautfragen und Indexpflege für ein persönliches Datenvolumen ohne Messbedarf. Zurückgestellt (Nicht-Ziel in #179).
- **Ausschnitt/Offsets vom Server:** würde Snippet-Regeln doppelt pflegen (Server und Offline-Cache) und Offsets über UTF-16/Faltung transportieren. Verworfen zugunsten einer Clientfunktion.
- **Rate-Limit wie beim Login:** schützt keine Anmeldedaten, sondern bremst nur das eigene Konto; kein anderer Lesepfad hat eines. Verworfen, solange Messungen keinen Bedarf zeigen.

## Konsequenzen

- Additive, rückwärtskompatible Wire-Erweiterung (neue Route, `API_VERSION` bleibt `"1"`); keine Migration, kein Rollbackproblem. Web und API werden ohnehin als Paar ausgeliefert.
- Der Server liest je Suche alle lebenden Einträge der Mitgliedsstreams in den Speicher. Für das persönliche Datenvolumen auf dem Pi unkritisch; bei messbarem Bedarf FTS5 oder Vorfilterung in SQL nachrüsten.
- Groß-/Kleinschreibung: Server faltet den ganzen Text, der Client je Zeichen (damit Offsets stimmen). Abweichungen gibt es nur bei kontextabhängiger Faltung (griechisches Schluss-Sigma); dann fehlt höchstens die Markierung, der Treffer bleibt.
- Datenschutz: Suchbegriffe stehen in der URL. Die API loggt keine Requests (`logger: false`), der App-Container-nginx hat `access_log off`. Sein globales `error_log /dev/stderr warn` würde bei Upstreamfehlern (z. B. API nicht erreichbar, Stufe `error`) die Requestzeile samt `?q=` ausgeben; deshalb setzt `location /v1/` in `docker/nginx.conf` `error_log /dev/stderr crit`. Folge: Upstreamfehler unter `/v1/` erscheinen nicht mehr im nginx-Log; Ausfälle der API zeigen deren Container-Log, `/health` und der Client. Meldungen der Stufe `crit` und höher können die Requestzeile weiterhin enthalten (selten, z. B. Ressourcenmangel). Vorgeschaltete Proxys außerhalb des Repositorys dürfen Query-Strings nicht protokollieren (dort nicht geprüft).
- Bundlegröße: Das Initial-Bundle liegt mit der Suche bei rund 505 kB (Messung `npm run build:web`: 504,86 kB roh) und damit über der Warnschwelle von 500 kB (Fehlergrenze 1 MB); der Zuwachs durch #179 beträgt etwa +11,7 kB roh (ca. +10,7 kB vor den Review-Korrekturen). Die Warnung wird bewusst akzeptiert, das Budget nicht angehoben, damit weiteres Wachstum sichtbar bleibt. Wächst der Abschnitt weiter, wird er per `@defer` nachgeladen.
- Offline-Ergebnisse können veraltet oder unvollständig sein; beides wird angezeigt.

## Verifikation

Ausgeführt im Codeblock zu #179 (siehe PR/Handoff):

- Vertrag: `packages/contracts/test/api-contracts.test.ts` (Grenzen von `q`, Treffer-/Typvarianten, 50er-Grenze, keine Zusatzfelder, Beispiele).
- API mit echter SQLite-Datei: `apps/api/test/cross-stream-search.test.ts` (Fremdkonto, gelöschte Einträge/Streams, wörtliche Behandlung von Markup, `%`, `_`, `'`, Umlaute, Reihenfolge, 50 + `truncated`, 401 auch für abgelaufene Sitzung und veraltete `auth_generation`, 400).
- Angular-Unit: `search-snippet.spec.ts`, `stream-list.spec.ts`, `stream-nav.spec.ts`.
- E2E (Mock-API): `e2e/cross-stream-search.spec.ts` bei 320, 390 und 1200 px.

- nginx: `docker/nginx.conf` lokal nicht mit `nginx -t` geprüft (kein nginx/Docker in der Arbeitsumgebung); `error_log` ist laut nginx-Dokumentation im `location`-Kontext zulässig. Der Container-Smoke der CI (`scripts/smoke-containers.py`) startet das Web-Image mit dieser Konfiguration.

Noch erforderlich: unabhängiges Review, echter Telefon-Smoke durch Nils (Galaxy S25/Vivaldi).

## Referenzen

- Issue [#179](https://github.com/Schnielz/dream-stream-list/issues/179), [V1-Scope](../V1-SCOPE.md) (V1-AC-05)
- [ADR-11](ADR-11-worker-search-variable-viewport.md), [ADR-12](ADR-12-cookie-auth-security.md), [ADR-16](ADR-16-json-schema-contract-dialect.md), [ADR-20](ADR-20-private-multiple-streams.md), [ADR-24](ADR-24-minimal-offline-outbox.md)
- [Vertragskatalog](../contracts/API-CONTRACTS.md), [Web-README](../../apps/web/README.md)
