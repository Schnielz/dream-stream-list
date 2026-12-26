# ADR-41 – Markdown-Formatierung als reine Darstellung

**Status:** Accepted
**Datum:** 2026-12-26
**Entscheidungsgrundlage:** Issue #386 (Entscheidungen von Nils im Chat)

## Kontext

Einträge sollen sich per Textzeichen formatieren lassen, ohne Rich-Text-Editor, sichtbar schon beim Tippen. Die Zielplattform ist Android/Chromium mit IME-Tastatur.

## Entscheidung

- Gespeichert wird weiter nur der Rohtext. Verträge, API-Routen, Datenbank und MCP bleiben unverändert.
- Ein eigener kleiner Parser in `packages/contracts` (reine Funktionen) kennt: `*x*`/`**x**` fett, `_x_` kursiv, `~x~`/`~~x~~` durchgestrichen, `` `x` `` Code, `- `/`* ` und `1. ` Listen, Links in Markdown-Schreibweise (Linktext in eckigen, Ziel in runden Klammern) nur für http(s). Alles andere bleibt Text.
- Ausgabe ist ein Token-Modell, gerendert über Angular-Templates. Nie `innerHTML`.
- Im Eingabefeld bleibt die native `textarea`; eine deckungsgleiche Ebene dahinter zeichnet die Formatierung, die Zeichen bleiben gedimmt sichtbar. Die Zeichenbreiten dürfen sich dabei nicht ändern.
- Eingefügtes HTML wird in diese Schreibweise übersetzt (`DOMParser`, ohne Ausführung oder Nachladen).
- Push-Texte, Suche und Vorlesetexte nutzen den Text ohne Zeichen.

## Alternativen

- `contenteditable`: echte Schriftschnitte, aber Neuaufbau des DOM während der IME-Eingabe und eigene Cursorverwaltung. Abgelehnt.
- Markdown-Bibliothek: großer Umfang, HTML-Ausgabe, andere `*`-Bedeutung. Abgelehnt.

## Konsequenzen

- Kein Migrations- oder Rollbackrisiko; ältere Clients zeigen den Rohtext.
- Bestehende Texte mit passenden Zeichen werden künftig formatiert dargestellt.
- Die Live-Ebene kann Fett/Kursiv nur so weit nachbilden, wie die Zeichenbreiten gleich bleiben.

## Verifikation

Ausgeführt: Parser-Unit-Tests inkl. Negativfällen, Deckung der Live-Ebene in Chromium (`e2e/markdown-input.spec.ts`), Darstellung (`e2e/markdown.spec.ts`). Noch offen: Abnahme am Smartphone (IME, Auswahlgriffe).

## Referenzen

Issue #386, ADR-11, ADR-16.
