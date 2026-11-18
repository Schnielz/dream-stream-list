# Darstellung: System, Hell und Dunkel (#164)

## Umfang und Grenze

Geräteweite, rein kosmetische Darstellung der ganzen Web-App, kombiniert mit den sechs bestehenden Akzenten. Keine Konto-, API-, Vertrags-, Datenbank- oder Infrastrukturänderung; keine neuen Pakete. Layout, Gesten und freigegebene Marken-Geometrie bleiben erhalten. Echte Telefon-/PWA-Abnahme und unabhängiges Review sind Integrationsgates, keine aus Browseremulation abgeleiteten Zusagen.

## Auswahl und Lebenszyklus

Konto → **Darstellung**: native, beschriftete Radios **System / Hell / Dunkel**, sichtbarer Auswahlpunkt; Tab und Pfeiltasten funktionieren ohne selbstgebautes Tastaturmodell. Standard ist System. Hell/Dunkel überschreiben das Betriebssystem; zurück zu System übernimmt sofort die aktuelle Einstellung, spätere `prefers-color-scheme`-Änderungen eingeschlossen. Die Einstellung gilt auch für Anmeldung/Registrierung und unabhängig vom angemeldeten Konto.

`dsl.theme.v1` enthält ausschließlich `system`, `light` oder `dark` in localStorage. Fehlende/ungültige Werte, unzugänglicher Storage und Lese-/Schreibausnahmen fallen auf System zurück; keine Zugangsdaten oder Kontokennung werden gespeichert. Andere Tabs übernehmen Änderungen, Entfernen des Schlüssels und `localStorage.clear()`. Fremde Schlüssel und sessionStorage-Ereignisse werden ignoriert. `ThemeController` besitzt Media-/Storage-Listener; `ThemeState` wird von der App (nicht erst beim Öffnen des Menüs) instanziiert und baut die Listener über Angular `DestroyRef` ab.

`main.ts` ruft `initializeTheme` synchron **vor** `bootstrapApplication` auf. `data-theme` hält den wirksamen Modus, `data-theme-preference` die Wahl. Die globale CSS-Vorgabe `color-scheme: light dark` und `light-dark()` folgen vor JavaScript dem System; ein expliziter Modus setzt `color-scheme: light` bzw. `dark`. Es gibt kein Inline-Skript und keine neue CSP-Ausnahme.

**Startgrenze:** Vor Laden des Stylesheets kann der Browser seine leere Standardfläche zeichnen. Vor Ausführung des Hauptscripts kennt CSS keine gespeicherte manuelle Abweichung vom System. Die statische leere Hülle kann daher kurz die Systemfarbe haben; die Angular-App selbst wird erst nach Auflösung der gespeicherten Wahl gerendert. Ein vollständig garantierter erster Browserpixel entsprechend localStorage ist ohne früheren Script-/Servermechanismus nicht möglich. Solche Garantien werden hier nicht behauptet.

## Tokens und Bestandsaufnahme

`styles.css` besitzt die semantischen Flächen-/Text-/Interaktionsfarben. `light-dark()` wählt anhand des wirksamen `color-scheme`; Helligkeiten für Akzent-Text und gefüllte Buttons sind im Dunkeln getrennt von der unveränderten hellen Palette. Dunkle gefüllte Buttons haben dunkle Schrift (`--on-accent`/`--on-danger`), Textbuttons bleiben flach. Eigene/fremde und offene/erledigte Blasen haben vier unterschiedliche Flächen; im Dunkeln sind erledigte Blasen dunkler statt heller.

Inventar der zuvor lokalen Farben und Behandlung:

| Bereich                                                        | Behandlung                                                                                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Weißes Kontomenü                                               | `--paper`, keine versteckte weiße Fläche                                                                                                                |
| Preis offen                                                    | `--price-open-bg`; fremde offene Preise behalten den eigenen Blasenton als unterscheidbare Chipfläche                                                   |
| Ersteller-/eigener Name                                        | `--creator-ink`                                                                                                                                         |
| Weiße transparente Vorschaufläche                              | `--bubble-preview-bg`, dunkle deckende Fläche im Dunkeln; Bilder/Fallback bleiben ohne Filter                                                           |
| Schwarzer aktiver Suchtreffer und geerbte normale Trefferfarbe | `--mark-ink`, zusätzlich `--mark-outline`; gilt auch für streamübergreifende Ausschnitte                                                                |
| Weißer Papierkorbtext und papierfarbener Details-Buttontext    | `--on-danger`/`--on-accent`, nicht mit der Seitenfläche verwechseln                                                                                     |
| Dialog-Backdrops und Snackbar-Hover                            | `--backdrop`/`--snackbar-hover`                                                                                                                         |
| Weihnachtsdialog                                               | festes, bewusst modusunabhängiges `--art-*`-Set; Originalbild unverändert                                                                               |
| Dekorative Schatten                                            | bestehende transparente, akzentabhängige OKLCH-Schatten; keine weißen Paneele                                                                           |
| Native Felder, Selects, Platzhalter                            | wirksames `color-scheme`, semantische Schrift/Fläche/Platzhalter/Fokus und `--control-border`                                                           |
| Markenbild                                                     | separate SVG mit identischen Pfaden, Größen, Transformationen und Iconfarben; nur Wortmarken-Füllung `#1F1E26` → `#F5F4F9`; kein pauschales Invertieren |

**Bewusste helle AA-Korrekturen:** `--muted` von 52 % auf 50 % OKLCH-Helligkeit (vorher unter 4,5:1 auf der eigenen Blase und der dunkleren Akzent-Hoverfläche); wichtige Feldgrenzen haben einen kontrastreicheren `--control-border`; Suchmarkierungen erhalten explizit dunkle Schrift statt ggf. gedämpfter/geerbter Schrift; Vorschau-Herkunft sowie kompakte URLs/Linkchips außerhalb von Blasen nutzen den starken Akzent. Der gefüllte Details-Button behält auch bei Hover eine starke Akzentfläche statt heller Textbutton-Hoverfläche (sonst wäre seine helle Schrift kaum lesbar). Sonstige helle Farbwerte, Branding und Geometrie bleiben unverändert. Deaktivierte Controls bleiben erkennbar gedämpft; für tatsächlich inaktive Controls gilt nicht die AA-Kontrastanforderung aktiver Controls.

## Browserfarbe und Installation

`browser-theme.ts` ist die gemeinsame DOM-Grenze für Modus und Akzent, ohne gegenseitige Imports von Theme und Akzent. Hell setzt den sRGB-Wert des Akzents, Dunkel `#1C2029` (App-Papier). Eine Akzentänderung verändert weder Modus noch Präferenz. Die zwei statischen `theme-color`-Metas folgen vor Scriptstart per Media Query dem System; zur Laufzeit bleibt genau ein Meta ohne Media-Bedingung mit der wirksamen Gerätewahl.

Das Manifest bleibt bewusst **statisch** mit der bestehenden lila Markenfarbe und der bisherigen Start-Hintergrundfarbe. Kein generiertes Blob-Manifest, keine neue Manifest-Identität, kein durch Farbauswahl nötiger Reinstall. Browser-Chrome kann auf Runtime-Meta reagieren; das Betriebssystem bzw. eine bereits installierte WebAPK kann beim Start weiterhin seine gecachten/statischen Manifestfarben verwenden. Ein dynamischer installierter Splashscreen wird **nicht** versprochen. Reale Android-/Vivaldi-/Chrome-PWA-Start-, Appwechsel- und Systemwechselprüfung bleibt offen.

## Nachweise

- `theme.spec.ts`: gespeicherte Priorität, Bootstrap-Initialisierung, Live-Systemwechsel, Rückkehr zu System, ungültige Werte, Storage-Ausnahmen einschließlich Getter und Schreibfehler, Löschen/Clearing, Cross-Tab-Filterung, Listenerabbau und Modus-/Akzent-Meta-Koordination.
- `theme-picker.spec.ts`: beschriftete native Radios, aktiver gespeicherter Wert, sichtbare Auswahländerung, Tab-Synchronisierung und Angular-Teardown.
- `accent.spec.ts`: bestehende helle Kontraste plus alle sechs dunklen Paletten für Texte, Namen, Links, Preise und Controls.
- `e2e/dark-mode.spec.ts`: echte Chromium-CSS-Farben bei sechs Akzenten × zwei Modi × 320/390/1200 px; unabhängige sRGB-Konvertierung über Canvas und WCAG-Berechnung auf zusammengesetzten tatsächlichen Flächen. Zusätzlicher Vergleich der CSS-Blasentokens mit den TypeScript-Kontrastformeln (höchstens ein sRGB-Byte Quantisierungsdifferenz), nicht ausschließlich Tests duplizierter Konstanten. System/Override/Reload, echte zweite Browserseite für Storageänderung/Entfernen/Clear, Tastatur und Überlauf. Weitere Ansichten über echte Komponenten/Mock-API, keine als reale Serverantworten ausgegebenen Daten.
- Screenshots optional über `SHOTS_DIR`, außerhalb des Repositorys; repräsentative dunkle/helle Gegenstücke visuell prüfen. Browser-Emulation ersetzt keine Telefonabnahme.

Integration: Main bis `f75ee26` (#125, #239, #245, #247, #240/#243 und #250/#251) ist erhalten: Schema 7, Datumserkennung ausschließlich beim Anlegen, eigener Name unter dem Haken, Blasenspitze exakt in Blasenfarbe und Abschnitts-/Auswahlsummen. Der Fälligkeitschip verwendet `--price-open-bg` statt einer fest hellen Fläche; gerenderte Kontrasttests decken zukünftige, überfällige und erledigte Daten samt Preis bei sechs Akzenten und beiden Modi ab. Die Summen wurden zusätzlich gerendert in beiden Modi, sechs Akzenten und drei Breiten geprüft. Telefon-/PWA-Abnahme bleibt offen. `development-state.md` und externe Listen bleiben beim Orchestrator.
