# ADR-45 – Streamvorschau und Hintergründe für das neue Layout

**Status:** Accepted (2026-12-30) – Layoutrichtung A von Nils am 30.12.2026 gewählt ([#420](https://github.com/Schnielz/dream-stream-list/issues/420)). Hintergründe je Stream und ohne täglichen Wechsel von Nils am 30.12.2026 entschieden; die Speicherung nur pro Gerät ist eine unbestätigte Annahme, technische Ausgestaltung durch den Orchestrator.  
**Datum:** 2026-12-30  
**Entscheidungsgrundlage:** #420, LATER-03 der Spezifikation; Basis `origin/develop` 83d24cd (Schema 16).  
**Supersedes / Superseded by:** –

## Kontext

Die neue Übersicht zeigt je Stream den letzten Eintrag und die Zahl offener Einträge. `GET /v1/streams` liefert beides nicht, und das strikte Schema `StreamSummary` wird auch vom MCP-Client geprüft. Für Hintergründe gibt es bisher keine Festlegung zu Verwaltung, Wechsel und Zuordnung.

## Entscheidung

### 1. Eigene Leseroute

`GET /v1/stream-previews` mit Cookie-Session antwortet mit `{ previews: [{ streamId, openCount, last }] }`.

- Enthalten sind alle nicht gelöschten Streams des Kontos, auch archivierte.
- `openCount` zählt nicht gelöschte, nicht abgehakte Einträge ohne Überschriften.
- `last` ist der zuletzt angelegte, nicht gelöschte Eintrag ohne Überschriften oder `null`: `{ text, by }`. `text` hat höchstens 160 Unicode-Zeichen, `by` ist der Name eines anderen Kontos oder `null` bei eigenen Einträgen.
- `Cache-Control: no-store`. Keine Texte in Logs. Agenten-Token haben keinen Zugriff.
- Keine Migration. `StreamSummary`, Agentenrouten und MCP bleiben unverändert.

### 2. Web

- Die App liest die Vorschauen nach der bestätigten Kontozuordnung und danach nur, wenn sich in der abgefragten Streamliste etwas geändert hat. Fehler ändern nichts am letzten Stand.
- Der Lesecache des Kontos hält den letzten Stand für den Offlinestart.
- Antworten für ein nicht mehr aktuelles Konto werden verworfen (ADR-17).

### 3. Hintergründe

- Mitgelieferte, einfarbige Motive, die über eine Maske in der Akzentfarbe erscheinen, dazu ein weicher Verlauf; Voreinstellung ist ein ruhiger Hintergrund ohne Motiv.
- Die Wahl gilt je Stream und ist persönlich: Sie steht im Dialog hinter dem Streamnamen, für jede Rolle und auch offline, und wirkt sofort ohne „Speichern“.
- Gespeichert wird pro Gerät eine geprüfte Zuordnung von Stream zu Motiv (`dsl.background.v1`), nur für abweichende Wahlen, höchstens 200 Einträge (die älteste fällt weg), zwischen Tabs abgeglichen. Keine API, keine Migration.
- Motive liegen hinter Scrollbereich und Eingabe. Text steht immer auf einer Blase oder einem Chip.

## Alternativen

- **Felder in `StreamSummary`:** abgelehnt, bricht den strikt prüfenden MCP-Client.
- **Vorschau aus dem Offline-Lesecache:** abgelehnt, er enthält nur geöffnete Streams.
- **Eine Wahl für alle Streams in den Einstellungen:** abgelehnt (Nils, 30.12.2026); jeder Stream soll eigenständig aussehen.
- **„Täglich wechseln“:** abgelehnt (Nils, 30.12.2026).
- **Eigene Fotos, geräteübergreifende Wahl:** zurückgestellt; braucht Migration, Quota und Aufräumregeln für Bilder.

## Konsequenzen

Eine weitere Anfrage beim Start und nach Änderungen. Neue Motive sind reine Dateien plus ein Listeneintrag.

## Verifikation

- API: Kontentrennung, gelöschte und verschobene Einträge, Überschriften, fremde Namen, lange Texte, ungültige Sitzung.
- Web: Kontowechsel, verspätete Antwort, Offlinestart, Hochstufen des Lesecaches.
- Kontrast je Akzentfarbe, Modus und Motiv; Bildschirmbreiten 320 bis 1280 px.
- Hintergrund: zwei Streams mit eigenem Motiv, Neuladen und offline, Wahl als Betrachter, fehlerhafter Speicherstand.
