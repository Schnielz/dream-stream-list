# ADR-20 – Mehrere private Streams und Namen

**Status:** Accepted – unabhängiges Review bestanden (PR #135, 7. November 2026); Löschregel nach Entscheidung von Nils  
**Datum:** 2026-11-04  
**Entscheidungsgrundlage:** MVP-S1 (#119), Ergänzungsplan in #1, V1-AC-02/06/07, ADR-03/17/18  
**Supersedes / Superseded by:** keine

**Ergänzt durch:** [ADR-30](ADR-30-stream-sharing.md) – Teilen per Einladungslink mit Zustimmung; Umbenennen und Löschen bleiben dem Eigentümer vorbehalten.

## Kontext

Bisher legt die Registrierung genau einen Standardstream an. Die eigenständige Stream-/Mitgliedschaftsstruktur erlaubt bereits mehrere Streams, aber es gibt weder persistente Namen noch eine autorisierte Create-Route. Die bestehende UI bleibt für MVP-S1 auf den Standardstream ausgerichtet; MVP-S2 bindet die Auswahl später an.

## Entscheidung

Schema 3 ergänzt `streams.name` mit dem Vorgabewert `Standardstream` und `streams.deleted_at` (leer). Bestehende Stream-IDs, `users.standard_stream_id`, Einträge, Ordnung, Revisionen, Mitgliedschaften und Ergebnisdatensätze bleiben unverändert. Neue Registrierungen verwenden denselben Namen. Der Standardstream wird weder automatisch umgestellt noch gelöscht.

`POST /v1/streams` erstellt ausschließlich für die gültige Cookie-Sitzung einen eigenen Stream mit einem vom Server vergebenen ID-/Precondition-Token und einem Owner-Mitgliedseintrag in **einer** kurzen `BEGIN IMMEDIATE`-Transaktion. Name: 1–80 UTF-16-Zeichen, nicht leer, ohne führendes/abschließendes Whitespace, Steuerzeichen oder Zeilentrenner; exakte Speicherung ohne Trimmen. `GET /v1/streams` liefert ausschließlich die bestehenden Mitgliedschaften samt Name und Erstellzeit, nach Erstellzeit und ID sortiert. Die bestehende Membership-Leselogik wird nicht eingeschränkt; es gibt **keinen** Endpunkt zum Teilen oder Hinzufügen von Mitgliedern. Andere Konto-IDs können beim Erstellen nicht angegeben werden. Eintrags- und Ergebnisoperationen behalten ihre bestehenden konto-/streamgebundenen CAS-, Sitzungs- und Rechteprüfungen aus ADR-18.

`PATCH /v1/streams/:streamId` benennt einen eigenen, nicht gelöschten Stream um (nur Owner, inklusive Standardstream); Revision und Precondition bleiben unverändert. `DELETE /v1/streams/:streamId` löscht nach Bestätigung in der UI: Der Client sendet die zuletzt gelesene Stream-Precondition; Owner-Prüfung, Standardstreamschutz (`409`), Preconditionvergleich (`409` bei geändertem Stand) und Soft-Delete (`deleted_at`, Precondition rotiert) laufen in einer `BEGIN IMMEDIATE`-Transaktion. Gelöschte Streams sind für Liste, Lesen und alle Writes unsichtbar (`403`). Entscheidung Nils, 7. November 2026: Bestätigung plus vorhandene Precondition genügt, kein zusätzlicher Bestätigungstoken. Da der Standardstream nie gelöscht werden kann, gibt es keinen „letzter Stream“-Fall.

`GET /v1/streams` wird additiv um `name` und `createdAt` erweitert. Der Web-Client validiert die Liste nicht strikt; Web und API werden als Digestpaar ausgeliefert. Ein getrennter „Legacy“-Listenvertrag ist deshalb nicht nötig.

## Alternativen

Eine neue 1:1-Kontotabelle oder Kopie des Standardstreams würde ADR-03 verletzen und vorhandene IDs/Receipts gefährden. Namen allein in der UI wären über Neustart nicht haltbar. Hartes Löschen samt Einträgen wurde verworfen: Fremdschlüssel, Ergebnisdatensätze und Restore würden aufwendiger, und ein Fehlklick wäre unumkehrbar. Ein separater Bestätigungstoken über Inhalt und Metadaten wurde als unnötig verworfen; die vorhandene Precondition ändert sich bei jeder Eintragsänderung und bei jedem Writerstart. Eine Sharing-API ist ausdrücklich nicht freigegeben.

## Konsequenzen

Vorwärtsmigration ohne Downmigration; ein Schema-2-Binary verweigert Schema 3. Vor Betrieb ist ein konsistentes Backup mit isoliertem Restore erforderlich; diese ADR erteilt weder Deployment- noch Hostfreigabe. Create hat **keinen** neuen idempotenten Operation-Receipt/Resolve-Vertrag: Nach verlorener Antwort darf der Client nicht blind erneut erstellen; er muss die Liste neu laden und ein unklar gebliebenes Ergebnis sichtbar halten. Bei gleichen Namen ist ein Commit durch die Liste allein nicht eindeutig beweisbar. Die Lösung dafür gehört vor MVP-S2-UI-Writes in eine eigene API-/UX-Entscheidung, wenn der Nutzer eindeutige Aufklärung verlangt. Bestehende Mutationsergebnisse sind nicht betroffen.

## Verifikation

Vertrags-/Negativbeispiele, reale SQLite-Migration von befülltem Schema 2, HTTP-Integration mit zwei Konten, zwei Streams, Neustart, Entry-/Order-/Receipt-Isolation, CSRF/Origin und widerrufener Sitzung: `packages/contracts/test/api-contracts.test.ts`, `apps/api/test/multiple-streams.test.ts`, `apps/api/test/stream-rename-delete.test.ts` und bestehende Auth-/Mutationstests. Ein unabhängiges Review, Zielbackup/-restore und reales Gerätesmoke sind noch gesondert nötig. Kein Deployment durch diesen Codeblock.

## Referenzen

- [MVP-Plan](../IMPLEMENTATION-PLAN.md), [V1-Scope](../V1-SCOPE.md), [Online-Mutationen](../ONLINE-MUTATIONS.md)
- [ADR-03](ADR-03-streams-memberships.md), [ADR-17](ADR-17-online-first-v1.md), [ADR-18](ADR-18-online-mutation-results.md)
- GitHub-Issues #1 und #119
