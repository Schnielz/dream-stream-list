# Online-V1 – Scope und Abnahme

V1 ist die erste privat nutzbare Version, nicht die ursprüngliche vollständige Offlineversion. Grundlage bleibt Angular/Fastify/SQLite; kein Neuaufbau. [Plan](IMPLEMENTATION-PLAN.md), [ADR-17 (Accepted)](adr/ADR-17-online-first-v1.md) und [Mock V3](../mockups/stream-screen.html) bilden den kurzen Einstieg.

## Produktumfang und Grenzen

Online: Login/Logout, vorhandene Registrierung/Kontenbasis, Liste lesen/erstellen/bearbeiten/löschen, Checkbox, visuelle Überschriften, manuelle Reihenfolge und Suche. Die Mock-Grundbedienung bleibt einschließlich Composer, Details, Auswahl/Long-press, Einzel-/Mehrfach-Drag, Papierkorb, fünf Sekunden Undo, Fokus/Scroll und Treffernavigation erhalten. Überschriften bleiben visuell, nicht hierarchisch. Keine Funktion zusätzlich still streichen; technische Vereinfachung ist keine UX-Freigabe.

Nicht V1: dauerhafte Offlinebearbeitung, Offline-Outbox/IndexedDB-Konfliktengine, automatisches Replay, automatischer Mehrgeräte-Konfliktmerge, Offline-Start-/Upgrade-/Epoch-Recoverygarantien und volle PWA-/Leistungsvollabnahme. Bereits geladene Inhalte dürfen offline sichtbar bleiben, aber nicht als aktuell oder Änderungen als gespeichert ausgegeben werden. Keine neuen Bilder, Sharing-/Mehrstream-UI, KI, Erinnerungen, Themes oder VPN-Einrichtung.

## Sicherheits- und Konsistenzminimum

Serverbestätigung ist Voraussetzung für „gespeichert“. Während Requests „ausstehend“, bei verlorener Antwort „Ausgang unklar“, offline/abgelehnt sichtbar. Kein blindes Retry: vor weiterer kollidierender Mutation autoritativen Zustand bzw. eindeutig zugeordnetes Ergebnis sicher abgleichen. Ein bloß passender Text oder ein Timeout beweist keinen Commit; bei fehlender Eindeutigkeit sichtbar unbestätigt bleiben und sichere Nutzerentscheidung ermöglichen. Nicht bestätigte Eingaben nicht still verwerfen.

Revision/Precondition atomar mit Autorisierung und Mutation prüfen. Stale Writes ohne Mutation ablehnen, aktuelle Daten neu laden, Entwurf nachvollziehbar erhalten und bewusst erneut bearbeiten lassen; kein Merge. Revisionsgültigkeit auch nach Restore sicherstellen (alte Clients dürfen keinen gültigen alten Stand vortäuschen). Späte Antworten nach Logout/Kontowechsel ignorieren, private Daten aus der sichtbaren Sitzung entfernen; Logout-Erfolg erst nach bestätigtem Serverergebnis. Offline/unklar darf lokale Sperre nicht als bestätigtes serverseitiges Logout gelten.

Die genauen Routen, Tokens/Revisionseinheiten, Statuscodes, Idempotenz-/Ergebnisabfrage und Online-Undo-Semantik werden **im jeweiligen Block API-first** festgelegt und getestet; vorhandene Syncschemas sind keine implementierte API und kein Auftrag zur Offlineengine. Online-Undo darf keine zwischenzeitliche Fremdänderung blind überschreiben oder wiederbeleben. Keine Mehrgeräte-Mergegarantie bedeutet nicht „Lost Updates erlaubt“.

## Kompakte V1-Abnahmekriterien

| ID       | Beobachtbares Ergebnis / notwendiger Negativfall                                                                                                                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1-AC-01 | Login und bestätigtes Logout funktionieren Ende-zu-Ende mit sicheren Cookie-Sitzungen. Falsches Passwort/abgelaufene Sitzung sichtbar; alte Antworten nach Logout/Kontowechsel befüllen keine fremde Sitzung.                                                                                   |
| V1-AC-02 | Einträge, Checkbox und visuelle Überschriften online erstellen/lesen/bearbeiten/löschen; bestätigte Änderungen nach Reload und Serverneustart erhalten. Invalides Schema und fehlende Rechte mutieren nichts.                                                                                   |
| V1-AC-03 | Fünf Sekunden Online-Undo für Delete samt klarer Zustandsanzeige; Erfolg bleibt nach Reload erhalten. Timeout, abgelehnte/stale Wiederherstellung und verlorene Antwort überschreiben keinen fremden Stand und zeigen keinen erfundenen Erfolg.                                                 |
| V1-AC-04 | Composer, Inlinebearbeitung/Details, Auswahl/Long-press, Einzel-/Mehrfach-Drag, Papierkorb und Sortierung gemäß Mock online bedienbar; Ordnung nach Reload erhalten, keine versehentliche Löschung fehlender IDs. Fokus/Scroll/variable Zeilen bleiben brauchbar.                               |
| V1-AC-05 | Suche mit sicherer Hervorhebung und Treffernavigation im Stream, nicht ersatzweise gefilterte Liste; aktuelle bestätigte Daten auffindbar, kein HTML aus Suchtext ausgeführt.                                                                                                                   |
| V1-AC-06 | Netzverlust vor/während Mutation und verlorene Antwort nach Commit werden kontrolliert getestet: keine falsche Speicherbestätigung, keine Doppelwirkung durch blindes Retry, sichere Reconciliation oder sichtbar ungeklärter Ausgang. Wiederverbindung sendet keine automatische Offlinequeue. |
| V1-AC-07 | Zwei stale Clients: nur zulässige Revision mutiert, zweiter erhält Ablehnung + Reload statt Lost Update/Merge. Fremdkonto-Lesen/-Schreiben, CSRF, ungültige Cookies scheitern; sichere Hashes, Login-Begrenzung, parametrisiertes SQL und kontengetrennte UI bleiben wirksam.                   |
| V1-AC-08 | Auf konkret freigegebenem privatem HTTPS-Ziel: persistente SQLite-Daten über Neustart, konsistentes Backup, isolierter erfolgreicher Restore samt Kontentrennung und Stale-Client-Schutz nachgewiesen. Kurze Start/Stop/Backup/Restore-/Rollbackgrenzen dokumentiert; kein öffentlicher Tunnel. |
| V1-AC-09 | Echter Galaxy-S25-/Vivaldi-/Gboard-Smoke über private HTTPS-Origin: Login, Eingabe, Checkbox, Überschrift, Delete/Undo, Drag, Suche, Reload, Netzverlust/Recovery und Logout. Keine Desktopemulation als Telefonbeleg; weitere historische PWA-/Performance-/Mehrclient-ACs bleiben später.     |

Privates Release erst mit allen V1-ACs und bestandenem Blockreview. Fehlende echte Ziel-/Gerätenachweise bleiben offen; lokale Tests ersetzen sie nicht. Die 42 ACs der [historischen Spezifikation](SPECIFICATION.md) bleiben Vollversionsbacklog, nicht zusätzliches V1-Gate.
