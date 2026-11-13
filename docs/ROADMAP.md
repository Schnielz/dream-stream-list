# Feature-Roadmap und Entwicklungsstand

<!-- Generiert aus apps/web/src/app/roadmap-data.ts mit `node scripts/generate-roadmap.mjs`. Nicht von Hand bearbeiten. -->

**Stand:** 13.11.2026 · Versionierte Momentaufnahme · kein Live-Status und keine Terminzusage.

**Einzige Quelle:** [`roadmap-data.ts`](../apps/web/src/app/roadmap-data.ts). Die Ansicht in der App und dieses Dokument werden daraus erzeugt; `npm run check:baseline` meldet Abweichungen. Aktuelle Reihenfolge: [Entwicklungsstand](../development-state.md). Ein geschlossenes Issue allein ist kein Funktionsnachweis.

**Status:** Integriert · In Arbeit · Nachweis offen · Geplant · Pausiert.

## Epic 01 · Privat nutzbare Online-Liste

_Online-V1 · Nachweis offen_ — Online-V1 am 31.10.2026 angenommen. Offene Geräte- und Betriebsnachweise bleiben sichtbar.

| Feature | Stand | Beleg/Grenze | Quelle |
| --- | --- | --- | --- |
| Konto & private Liste | Integriert | Registrierung, Anmeldung und kontogebundene Ansicht (B1). | [#1](https://github.com/Schnielz/dream-stream-list/issues/1) |
| Einträge & Online-Undo | Integriert | Anlegen, Bearbeiten, Checkbox, Löschen und fünf Sekunden Undo (B2). | [#1](https://github.com/Schnielz/dream-stream-list/issues/1) |
| Bedienung & Suche | Integriert | Auswahl, Drag, Treffer, Details und Fokus/Scroll (B3); Geräte-Smoke separat. | V1-B3 |
| Privates Release | Nachweis offen | V1 angenommen; Neustartpersistenz, isolierter Restore und vollständiger Zieltelefon-Smoke nicht durch CI belegt. | V1-B4 |

## Epic 02 · Mehr Streams & visuelles Finish

_Ergänzendes MVP · In Arbeit_ — Ergänzendes MVP. UI kann parallel zu S1 laufen; Streamauswahl folgt nach S1.

| Feature | Stand | Beleg/Grenze | Quelle |
| --- | --- | --- | --- |
| Oberfläche abrunden | Integriert | Restliste (PR #146), Überschriften und Profil-Initialen wie Mock V3 (PR #148); von Nils am 09.11.2026 auf dem Telefon abgenommen. | [#107](https://github.com/Schnielz/dream-stream-list/issues/107) |
| Private Streams verwalten | Integriert | Anlegen, Umbenennen und bestätigtes Löschen in API (PR #135) und Oberfläche (PR #144); von Nils am 09.11.2026 auf dem Telefon über Tailscale abgenommen. | [#119](https://github.com/Schnielz/dream-stream-list/issues/119) |
| Zwischen Streams wechseln | Integriert | Durchsuchbare Streamliste mit Zurück statt Picker (PR #149); Wechsel bei Entwurf, laufender oder ungeklärter Speicherung gesperrt (PR #144, #145). Von Nils am 09.11.2026 auf dem Telefon abgenommen. | [#138](https://github.com/Schnielz/dream-stream-list/issues/138) |
| Ergänzendes MVP abnehmen | Geplant | S1, S2 und UI zusammen prüfen; V1-Annahme nicht rückwirkend öffnen. | [#1](https://github.com/Schnielz/dream-stream-list/issues/1) |

## Epic 03 · Konto & Betrieb absichern

_Vollversion & Nachweise · Nachweis offen_ — Sichere Wiederherstellung und überprüfbarer Betrieb statt nur grüner CI.

| Feature | Stand | Beleg/Grenze | Quelle |
| --- | --- | --- | --- |
| Auth-Recovery untersuchen | In Arbeit | Hängende Sitzungsanfragen sind offen; Warnung allein ist kein sicherer Fix. | [#104](https://github.com/Schnielz/dream-stream-list/issues/104) |
| Backup & isolierter Restore | Nachweis offen | Nächtliches NAS-Backup läuft seit 12.11. auf dem Pi; Neustartpersistenz am 9.11. bestätigt. Isolierter Restore-Test offen. | [#45](https://github.com/Schnielz/dream-stream-list/issues/45) |
| Administrativer Passwortreset | Pausiert | DSL-016 bleibt ausdrücklich pausiert. | [#17](https://github.com/Schnielz/dream-stream-list/issues/17) |

## Epic 04 · Unterwegs nutzen: VPN, dann minimales Offline

_Ergänzendes MVP · In Arbeit_ — Entscheidung 07.11.2026 (ADR-23): zuerst VPN, danach kleine Offline-Hilfe; volle Sync-Engine nur bei Bedarf.

| Feature | Stand | Beleg/Grenze | Quelle |
| --- | --- | --- | --- |
| VPN-Zugang | Integriert | Tailscale auf Pi und Telefon eingerichtet (08.11.2026, von Nils bestätigt); kein öffentlicher Zugang. | [#136](https://github.com/Schnielz/dream-stream-list/issues/136) |
| Minimales Offline | In Arbeit | ADR-24 entschieden (10.11.2026). Phase 1 (installierbare App, Lesecache, PR #157) integriert und von Nils am 10.11.2026 auf dem Telefon bestätigt; Phase 2 (Warteschlange nur für Neuanlage und Abhaken) mit PR #159 umgesetzt, Gerätetest durch Nils steht aus. | [#137](https://github.com/Schnielz/dream-stream-list/issues/137) |
| Volle Offline-Sync-Engine | Pausiert | Outbox, Deltas, Mehrtab/Konto-Fences (DSL-Backlog); zurückgestellt, nur bei nachgewiesenem Bedarf. | [#29](https://github.com/Schnielz/dream-stream-list/issues/29) |

## Epic 05 · Große Streams & Upgrade-Sicherheit

_Vollversion & Nachweise · Geplant_ — Performance für große Listen; Queue-sichere Upgrades erst mit einer vollen Sync-Engine.

| Feature | Stand | Beleg/Grenze | Quelle |
| --- | --- | --- | --- |
| Flüssige große Streams | Geplant | Fensterung, Auswahl/Drag und Suche für reale Datenmengen; vorhandene Onlinefunktionen erhalten. | [#31](https://github.com/Schnielz/dream-stream-list/issues/31) |
| Updates ohne Queueverlust | Pausiert | Installierbarkeit kommt mit dem minimalen Offline (#137); Upgrade-Garantien für eine volle Queue erst mit der Sync-Engine. | [#36](https://github.com/Schnielz/dream-stream-list/issues/36) |
| Updates & Epoch-Recovery | Pausiert | Queue-sichere Upgrades und Restore-Recovery; nur zusammen mit der vollen Sync-Engine. | [#38](https://github.com/Schnielz/dream-stream-list/issues/38) |

## Epic 06 · Geräte- & Vollabnahme

_Vollversion & Nachweise · Nachweis offen_ — Echte Hardware, Sicherheit und Mehrclient-Fehlerfälle getrennt von synthetischen Browsertests.

| Feature | Stand | Beleg/Grenze | Quelle |
| --- | --- | --- | --- |
| Vivaldi/Gboard prüfen | Nachweis offen | Echter Zieltelefon-Nachweis aus #11 fehlt; Emulation genügt nicht. | [#11](https://github.com/Schnielz/dream-stream-list/issues/11) |
| Sicherheit & Sync-Qualität | Geplant | Isolation, Zugänglichkeit und Mehrclient-Fehlertraces in der Vollversion. | [#40](https://github.com/Schnielz/dream-stream-list/issues/40) |
| Vollversions-Abnahme | Geplant | Historische 42 ACs nicht durch V1-Teilabnahme als erfüllt werten. | [#49](https://github.com/Schnielz/dream-stream-list/issues/49) |

## Epic 07 · Produktideen nach MVP

_Nach MVP · Geplant_ — Unabhängige spätere Features. Planung ist keine Implementierungsfreigabe.

| Feature | Stand | Beleg/Grenze | Quelle |
| --- | --- | --- | --- |
| Fälligkeit & Uhrzeit | Geplant | Rechtsbündiges Badge; Icon mit Date-Time-Picker und direkte Tastatureingabe. | [#125](https://github.com/Schnielz/dream-stream-list/issues/125) |
| Kurze Links & Vorschau | Integriert | Kurze Links und Vorschau mit Bild ausgeliefert und von Nils abgenommen (11.11.). | [#126](https://github.com/Schnielz/dream-stream-list/issues/126) |
| Suche über alle Streams | Integriert | Inhaltssuche in der Übersicht mit Ausschnitt und Sprung in die Treffernavigation (ADR-27); von Nils am 12.11. auf dem Telefon abgenommen. | [#179](https://github.com/Schnielz/dream-stream-list/issues/179) |
| Filter „Abgehakte anzeigen“ | Integriert | Checkbox im Stream (Standard an, pro Gerät und Konto), erweiterbare Filterlogik; Animation beim Aussortieren und Umsortieren; Nachbesserungen nach Telefontest (#187); von Nils am 13.11. auf dem Telefon abgenommen. | [#184](https://github.com/Schnielz/dream-stream-list/issues/184) |
| Blasen-Design & Akzentfarbe | Nachweis offen | Einträge als Blasen über die volle Breite, Überschriften als Chip; Akzentfarbe aus sechs Farben wählbar (Lila Standard, pro Gerät). Telefonabnahme durch Nils offen. | [#195](https://github.com/Schnielz/dream-stream-list/issues/195) |
| Bilder mit Captions | Geplant | Bildeinträge und Bildunterschrift. | LATER-01 |
| Darstellung & Hintergründe | Geplant | Dark Mode (von Nils gewünscht, #164) und dezente Hintergrundbilder. | [#164](https://github.com/Schnielz/dream-stream-list/issues/164) |
| KI-Vorschläge & Erinnerungen | Geplant | Nur nach separaten Entscheidungen zu Schlüssel, Daten und Benachrichtigungen. | LATER-04/05 |
| Geteilte Streams | Geplant | Sharing-Rechte sind ein späteres, separates Thema. VPN (LATER-08) ist durch ADR-23 vorgezogen, siehe Epic 04. | LATER-07 |

## Pflege

Der wöchentliche Hermes-Job „Dream Stream – Roadmap-Snapshot prüfen“ vergleicht `roadmap-data.ts` mit `main`, Issues, PR-/CI-Ergebnissen und Geräte-/Betriebsnachweisen. Begründete Änderungen nur in `roadmap-data.ts`, danach `node scripts/generate-roadmap.mjs` ausführen und beides gemeinsam als PR einreichen. Ohne belastbaren Beleg bleibt der Status stehen.
