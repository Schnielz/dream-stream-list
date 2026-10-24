---
name: dsl-api-first
description: API-Verträge vor Server- und Clientänderungen prüfen.
---

# Dream Stream API-first

Dieser Projektskill steuert Änderungen an HTTP- und Sync-Verträgen. Er ergänzt die Fach- und Architekturquellen, implementiert aber keine Produktfunktion und ersetzt keinen Endpunktnachweis.

## Wann verwenden

- **Verwenden bei:** neuen oder geänderten JSON-Wire-Schemata, Request-/Response-Beispielen, Validierungs- und Fehlerverträgen, Protokollversionen oder einer Änderung unter `packages/contracts`.
- **Verwenden bei:** einer Server- oder Clientänderung, die einen bestehenden Vertrag konsumiert oder dessen Semantik verändert.
- **Nicht verwenden für:** reine interne Refactorings ohne sichtbaren Vertrag; dafür den betroffenen Fachskill laden.
- **Zusätzlich laden:** `dsl-backend-dev` für Server-/SQLite-Arbeit und `dsl-sync-failure-tests` für Persistenz, Retry, Undo oder Snapshot.

## Vorbedingungen

1. Issue samt Kommentaren, Root-[Projektregeln](../../../AGENTS.md), [Architektur-Instructions](../../../docs/instructions/architecture.md), [ADR-Index](../../../docs/adr/README.md) und einschlägige ADRs lesen.
2. Bei Sync-Verträgen zuerst [Sync-Protokoll 0.2](../../../docs/SYNC-PROTOCOL.md), insbesondere Invarianten, Umschlagvertrag und Befehlssemantik, gegen [Spezifikation 1.3](../../../docs/SPECIFICATION.md) prüfen.
3. Die tatsächlich vorhandenen Befehle in `package.json` prüfen. Derzeit sind `npm run test:unit`, `npm run typecheck`, `npm run lint` und `npm run check:baseline` echte Projektbefehle.

## Ablauf

1. **Vertragsschnitt bestimmen.** Benenne Route bzw. Umschlag, Request, Response, Fehlerfälle, Autorisierungsgrenze, Versions-/Kompatibilitätsauswirkung und die betroffenen AC-/ADR-Referenzen. Fertig ist der Schritt erst, wenn klar ist, ob es eine Wire-Änderung oder nur interne Umsetzung ist.
2. **Schema zuerst ändern.** Lege bzw. ändere das gemeinsame Schema und die daraus abgeleiteten Typen in `packages/contracts`; keine handgeschriebenen DTO-Kopien und keine Datenbanktypen im Browser. Dokumentiere je Feld Semantik, Grenzen, optional/erforderlich und ein valides sowie ein ungültiges Beispiel.
3. **Fehlervertrag festlegen.** Definiere für invalides Schema, fehlende/abgelaufene Anmeldung, fehlende Streamberechtigung, Protokolllücke, Digest-Konflikt und fachliche No-ops, ob keine Mutation, ein sichtbarer Fehler oder eine bestätigbare No-op-Quittung erwartet wird. Fehler dürfen keine teilweise Mutation oder stilles Leeren lokaler Nutzlast auslösen.
4. **Sync-Befehle getrennt halten.** `CREATE`, `PUT_CONTENT`, `DELETE_BATCH`, `SET_MANUAL_ORDER` und `RESTORE_BATCH` bleiben getrennte Semantiken. `PUT_CONTENT` überträgt den vollständigen Text-/Statusstand; kein Feld-Merge und kein serverseitiges Toggle. Nur Create einer unbekannten ID oder ausdrückliches Restore darf Existenz herstellen.
5. **Reihenfolge begrenzen.** `SET_MANUAL_ORDER` entsteht nur aus abgeschlossenem Drag; Create, Text-/Checkboxänderung oder Pull erzeugen ihn nicht. Ein Vertrag darf kein pauschales Stream-Upsert, keine Löschung durch Abwesenheit in einer Reihenfolge und keine Wiederbelebung durch eine gewöhnliche alte ID erlauben.
6. **Schema- und Negativtests zuerst ausführen.** Ergänze Tests für gültige Beispiele, fehlende/zusätzliche oder falsche Felder, Grenzwerte, Fehlerantworten und Driftprüfung. Danach Server und Client gegen denselben Export implementieren; ein Schema allein ist kein Endpunktnachweis.
7. **Integrationsnachweis ausführen.** Nutze `npm run test:unit` für reale vorhandene Unit-/API-Smokes; bei Vertrags- oder TypeScript-Änderungen zusätzlich `npm run typecheck` und `npm run lint`. Berichte nur tatsächlich ausgeführte Befehle und Ergebnisse.

## Vertragscheckliste

- [ ] Gemeinsame Schemata und Typen liegen in `packages/contracts`; kein paralleles DTO.
- [ ] Beispiele enthalten mindestens einen gültigen und einen ungültigen Request pro geändertem Vertrag.
- [ ] Fehler sind explizit und atomar: keine Teilmutation, kein stummes Catch, keine unmarkierte Queue-Löschung.
- [ ] `protocolVersion`, `serverEpoch`, Stream, Writer, Umschlagnummer und eingefrorene Befehle werden bei Sync vollständig vertraglich beschrieben.
- [ ] Text und Checkbox werden als gemeinsamer vollständiger Stand behandelt; **kein Feld-Merge**.
- [ ] Retry verwendet dieselbe Umschlagnummer und denselben Digest; **kein TTL-Dedup** und keine neue Wirkung durch Wiederholung.
- [ ] Ordnung bleibt vom Inhalt und der Existenz getrennt; **kein pauschales Stream-Upsert**.

## Pitfalls

- Einen Endpoint aus einem Schema abzuleiten ist falsch: Validierung, Autorisierung, Mutation und Fehlerantwort benötigen einen echten Servernachweis.
- Ein Pull/Snapshot ersetzt nur die Serverbasis, nicht lokale Absichten oder den gespeicherten Umschlag.
- Ein „Edit auf Tombstone“ ist ein bestätigbarer No-op, kein Anlass für ein implizites Restore.
- Spec und Protokoll sind Entwürfe, nicht bereits implementierte Routen. Keine Verfügbarkeit behaupten, bevor der konkrete Test grün ist.

## Verifikation

- `python3 scripts/test-agent-rules.py` prüft Struktur, Trigger, Negativbeispiele, lokale Links und die drei verbotenen Vereinfachungen der Projektskills.
- `npm run test:unit` belegt nur die vorhandenen Unit-/API-Smokes; es ersetzt keine spätere echte Sync- oder Geräteabnahme.
- Bei Wire-Code zusätzlich `npm run typecheck` und `npm run lint`; für den vollständigen vorhandenen Gate `npm run check` nur ausführen, wenn der Auftrag und die Umgebung dies zulassen.
- Handoff nennt geänderte Verträge, Beispiele/Fehlerfälle, AC-/ADR-Bezug, echte Befehle/Ergebnisse sowie verbleibende Produkt- oder Gerätegrenzen.
