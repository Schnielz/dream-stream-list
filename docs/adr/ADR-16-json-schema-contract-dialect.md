# ADR-16 – JSON-Schema-draft-07-Verträge mit Fastify-Ajv

**Status:** Accepted  
**Datum:** 2026-10-25  
**Entscheidungsgrundlage:** DSL-008 / GitHub #9, Spezifikation 1.3 (AC-22, AC-33, AC-34), Sync-Protokoll 0.2, Fastify 5.12.7 im Workspace  
**Supersedes / Superseded by:** keine; ergänzt ADR-01 sowie ADR-04 bis ADR-08

## Kontext

Browser und Backend benötigen einen gemeinsamen, versionierten Wire-Vertrag für Authentifizierung, Streams, Pull, Sync-Umschläge, Befehle, Cursor/Epochen und Fehler. Architektur 0.2 verlangt ein browserneutrales Contracts-Paket ohne Datenbanktypen im Browser und Fastify 5 als HTTP-Server. Ein Schema darf keine Route oder Produktfunktion vortäuschen.

Die Fachregeln verlangen unter anderem ASCII-Benutzernamen mit 3–32 Zeichen, unveränderte Passwörter mit 1–128 Zeichen, Textgrenzen, einen vollständigen Text-/Checkboxstand und die getrennten Sync-Befehle. Unbeschränkt wachsende Zähler dürfen nicht als verlustbehaftete JavaScript-Number auf die Wire gelangen.

## Entscheidung

`@dream-stream/contracts` ist die normative Quelle für JSON-Schema-draft-07-Objekte, davon abgeleitete TypeScript-Typen und ausführbare positive/negative Beispiele. Die Schemata werden mit `@sinclair/typebox` erzeugt und mit dem Ajv-8-Validator kompiliert, der auch Fastify 5s Standardvalidator zugrunde liegt. Der gewählte Dialekt ist `http://json-schema.org/draft-07/schema#`.

Die Wire-Versionen `API_VERSION` und `SYNC_PROTOCOL_VERSION` sind explizite String-Literale, aktuell `"1"`. Alle wachsenden Zähler und Revisionen sind nichtnegative dezimale Strings. `entryId`, `streamId`, Typ und ursprünglicher Anlegezeitpunkt sind unveränderlich; ein persistierter Umschlag ist einschließlich seiner Befehle unveränderlich.

`CREATE`, `PUT_CONTENT`, `DELETE_BATCH`, `RESTORE_BATCH` und `SET_MANUAL_ORDER` werden als separate diskriminierte Varianten modelliert. `PUT_CONTENT` überträgt einen vollständigen Item-Text-/Checkboxstand oder den vollständigen Heading-Text, nicht einen Feld-Patch oder Toggle. Der Vertragrouten-Katalog kennzeichnet nur den Bootstrap-Health-Check als implementiert; die übrigen Routen bleiben ausdrücklich `contract-only`.

Eine inkompatible Änderung erhält eine neue Wire-Version mit paralleler Serverakzeptanz oder kontrollierter Migration. Ein unbekannter Versionswert wird nicht stillschweigend als v1 interpretiert. Additive, optionale Antworten erfordern weiterhin eine Kompatibilitätsprüfung; ein Service-Worker-Update darf gespeicherte Umschläge nicht unkontrolliert umdeuten.

## Alternativen

- **OpenAPI-only oder ein anderer aktueller JSON-Schema-Dialekt:** wäre für eine spätere Dokumentation möglich, passt aber nicht ohne separate Ajv-/Fastify-Konfiguration zum vorhandenen Fastify-5-Standardpfad und würde den Vertragruntime-Boundary unnötig erweitern.
- **Handgeschriebene DTOs neben JSON-Schemata:** erzeugen vermeidbaren Drift zwischen Browser, Server und Testbeispielen.
- **Zod-/frameworkspezifische Validatoren als normative Quelle:** würden ein zweites Übersetzungs- oder Adaptermodell für Fastify erzeugen.
- **JSON-Number für Zähler:** verliert oberhalb von `Number.MAX_SAFE_INTEGER` Genauigkeit und widerspricht dem lückenlosen Writer-Fortschritt.

## Konsequenzen

Der Contracts-Build erhält die kleine direkte Abhängigkeit `@sinclair/typebox`; der Root-Testpfad deklariert Ajv 8.20.0 explizit für Schemadrift-Tests. API und Web importieren ausschließlich das browserneutrale Paket, nicht Server-/SQLite-Typen. Künftige Fastify-Routen müssen ihre Request-/Response-Schemas aus diesem Paket beziehen und mit echter Autorisierung, Mutation und Tests ergänzen.

Schema-Validierung kann Regeln über gespeicherten Zustand nicht alleine beweisen: Streamberechtigung, Groß-/Kleinschreib-Eindeutigkeit, Passwort-Hashing, Digestvergleich, Servereingangsreihenfolge, Tombstone-/Restoresemantik und atomare Transaktionen verbleiben in späterer Serverimplementierung. Sie bestätigt auch keine implementierte Route, Geräte-, Netzwerk- oder Betriebsabnahme.

## Verifikation

Tatsächlich ausgeführt werden in DSL-008 Unit-Tests, die jede Route mit Ajv-kompatiblen draft-07-Schemas kompilieren und deren positive/negative Beispiele prüfen. Sie prüfen Passwortgrenzen einschließlich eines Leerzeichens, Schema-Ausschluss zusätzlicher Felder, vollständigen Item-Inhalt, getrennte Befehlsvarianten und Stringserialisierung einer Zahl oberhalb der sicheren JavaScript-Integergrenze.

Die Umsetzung und ADR wurden in zwei unabhängigen Reviewrunden geprüft; nach der Korrekturrunde bestanden beide der endgültige vollständige Projektcheck und das zweite unabhängige Review. Nils hat diese Entscheidung am 25. Oktober 2026 akzeptiert. Weiterhin erforderlich sind spätere serverseitige Route-/Autorisierungs-/Persistenz- und echte Sync-Fehlerketten. Diese ADR ist weder ein Endpointnachweis noch eine Migration bestehender gespeicherter Clientdaten.

## Referenzen

- [Architektur-Instructions](../instructions/architecture.md), [ADR-01](ADR-01-modular-monolith.md), [ADR-04](ADR-04-separate-sync-commands.md), [ADR-05](ADR-05-current-state-deltas.md), [ADR-06](ADR-06-permanent-replay-metadata.md), [ADR-07](ADR-07-durable-local-intents.md), [ADR-08](ADR-08-held-delete-explicit-undo.md), [ADR-12](ADR-12-cookie-auth-security.md), [ADR-14](ADR-14-manual-backup-restore-epoch.md).
- [Spezifikation 1.3](../SPECIFICATION.md): AUTH-02/03, TXT-01/02/03, CON-01 bis CON-05, AC-22, AC-33, AC-34.
- [Sync-Protokoll 0.2](../SYNC-PROTOCOL.md): §§2–5, 10–11.
- [Vertragskatalog](../contracts/API-CONTRACTS.md), GitHub #9 (DSL-008).
