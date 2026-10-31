# V1-B3 – Reviewübergabe

**Historischer Blocknachweis:** PR #73 wurde am 28. Oktober 2026 integriert (`3bb6ac5d4ac6548cf9a9ccd2fb6056ca9e49dc8c`). Die folgenden Quellstände, Testzahlen und damaligen Grenzen bleiben historische Evidenz. Aktueller Release-/Betriebsstand und offene Gates: [Entwicklungsstand](../development-state.md), [Deploymentstand](DEPLOYMENT-STATUS.md).

Featurebasis `c4c4e786da0e3d0edfa2242a89d1a34a3c343147`; Integrationsbasis `58cc9f273dbd88235d4b0effe7d122b33d9ad7be` (Compose, PR #72). Branch `feat/v1-b3`, PR #73. **Blockreview und gezielte P1-Nachprüfung bestanden; Integration und kombinierte Abschlussprüfungen stehen im Feature-PR. Keine vollständige V1-Abnahme.**

## Ergebnis

- API-first `reorder` als exakte Live-ID-Permutation und atomisches `deleteMany` samt gemeinsamem Fünfsekunden-Undo. Autorisierung, CAS, Ergebnisidentität und Absenzbarriere bleiben erhalten. Kein Schemasprung; alte Einzeldelete-Snapshots bleiben lesbar.
- Auswahl getrennt von Checkbox, Long-press, stabiler Einzel-/Mehrfach-Drag, Papierkorb, Tastaturreihenfolge und Batch-Delete. Bestätigte Liste bleibt bei ausstehendem/unklarem Request unverändert; sichtbarer Aktionsentwurf und explizite Prüfung statt automatischem Retry.
- Literale Suche mit jeder Fundstelle und Navigation ohne Filtern oder HTML-Injektion. Details mit deutscher Datumsanzeige, Inlineeditor mit Enter/Shift-Enter/Kompositionsschutz, Fokus und Scrollanker.
- Extern gelöschtes Inline-Editziel: Recoverypanel außerhalb der Livezeilen mit schreibgeschützt auswählbarem Text, sichtbarem Checkboxzustand und explizitem Verwerfen. Keine automatische Neuanlage; explizites Create erhält eine neue ID.

## Nachweise und Review

Mit Node `24.22.1` / npm `11.19.1`, `TMPDIR=/tmp`:

- B3 vor Compose-Integration: `npm run check` erfolgreich (**88 API-/Vertrags-, 26 Angular-Tests, 3 Browser-Smokes**), anschließend `npm run test:e2e:real` **17/17**. Echte HTTPS-/Fastify-/SQLite-Kette; B2-Lost-ACK-/Stale-/Reviewregressionen erhalten.
- Unabhängiges vollständiges Review von `630d8c4b26172d732c2af2ee3429d81aba1bf880` fand ausschließlich P1: Entwurf nach externer Löschung unzugänglich. Korrektur beobachtet RED/GREEN für manuelles Laden und Stale-Ablehnung.
- Unabhängige gezielte Nachprüfung **PASS**: beide realen Löschregressionen **2/2**, Angular **26/26**, Produktionsbuilds, Format und Diffprüfung bestanden. Geprüfter fünfteiliger Diff-SHA256 `2c6fad9f912fd6d3dd2065527507a0ee07f44adc74da2945ceb48ba221a30e04`, danach unverändert in `6ddbb02` committed.
- Regressionen sichern lesbaren/auswählbaren Text, Checkboxzustand, keine zusätzlichen Writes durch Prüfung/Verwerfen/Laden, fortbestehende serverseitige Löschung und Composerfreigabe. Wiederherstellung des Inhalts nur durch bewusstes Create mit neuer ID. Tatsächlicher Clipboardtransfer wurde nicht getestet.
- Compose-Main wurde anschließend konfliktfrei ohne History-Rewrite übernommen; keine manuelle Konfliktauflösung oder Änderung des geprüften B3-Produktcodes. Kombiniert lokal bestanden: `npm run check` (**105 API-/Vertrags-, 26 Angular-Tests, 3 Browser-Smokes**), echte E2E **17/17**, Deployment-Artefakttests **6/6**. CI-/Imageergebnisse und Mergezustand stehen im PR.

## Grenzen

Kein echter Galaxy-/Vivaldi-/Gboard-Nachweis, keine Offlineengine/Crash-Durability und kein privater Ziel-/Backup-/Restoretest. Compose/GHCR/Portainer-Vorbereitung ist über PR #72 integriert; ihr ARM64-Containerlauf ist separat verifiziert, nicht automatisch ein Beleg für das neue B3-Image oder den Pi. Kubernetes bleibt verworfen. Root und DSL-016 bleiben erhalten; historische Issues nicht durch V1-Teilumfang schließen. Keine neuen Learnings über die bestehenden Entwurfs-/Recoveryregeln hinaus.
