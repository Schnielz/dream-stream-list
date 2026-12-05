# #273: dauerhafte Transfer-Recovery und Cachebarriere

Die frühere reine `transferFences`-Vorstufe ist jetzt an Transferzustand,
App-Shell und Lesecache angebunden. Implementierung im Featurebranch;
unabhängiges Abschlussreview, CI und Integration bleiben separate Gates.

## Implementiertes Verhalten

- Vor jedem Prepare wird die originale Operation-ID mit Konto, Quelle und allen
  gewählten Ziel-IDs dauerhaft reserviert. Kein Text, Cookie, CSRF-Wert oder
  Precondition-Token landet im Recoverydatensatz. Ohne erfolgreichen Commit
  dieser Reservierung wird kein Prepare/Commit gesendet; die Auswahl bleibt.
- Recovery wird bei bestätigtem Konto schon in der App-Shell entdeckt, nicht erst
  im lazy Dialog. Reload, Logout und Kontowechsel löschen die Recovery nicht.
  Nur dasselbe bestätigte Konto sieht sie. „Klären“ verwendet die gespeicherte
  Quelle und Operation-ID; kein neuer Prepare-/Commitversuch und keine neue ID.
- Preparefehler und definitive Commitrefusals werden erst nach einer bestätigten
  Resolve-Barriere als abgebrochen dargestellt. Nicht erreichbare Aufklärung
  sowie 401/403 lassen den Ausgang ehrlich offen und die Reservierung bestehen.
- Terminales `applied`/`cancelled` wird als Metadatum gemerkt. Die Bereinigung von
  Quell-/Zieleinträgen, Bildindizes, Thumbnails, Streamliste und Reservierung
  erfolgt in einer atomaren IndexedDB-Transaktion. Scheitert sie, bleibt Recovery
  einschließlich bereits verfügbarer Terminalbestätigung bestehen. Ein erneutes
  „Klären“ darf dann nur lokale Bereinigung wiederholen.
- Cachezugriff prüft Besitzer und offene Reservierung in derselben Transaktion
  wie Lesen/Schreiben. Ein dauerhafter monotoner Takt und eine DB-Inkarnation
  überleben die Freigabe der Reservierung; vor Netzwerk-/Cachereads erfasste
  Tickets verhindern verspätete Eintrags-/Bildantworten und Cachewrites auch
  nach Bereinigung und nach DB-Neuanlage. Frische autorisierte Serverreads von
  Einträgen dürfen während offener Recovery weiter angezeigt, aber nicht als
  betroffene Offlinekopie gespeichert werden.
- BroadcastChannel und Fokus/Sichtbarkeit stoßen Wiederentdeckung und
  Ansichts-/ObjectURL-Invalidierung an. Sicherheit hängt an Transaktionen und
  Tickets, nicht am rechtzeitigen Empfang einer Nachricht. Kontogebundene
  Outbox-/Hinweisregeln bleiben erhalten. Ohne IndexedDB, bei verweigerter
  Cacheübernahme oder ausgefallenen Recovery-Reads bleiben frisch autorisierte
  Online-Reads nutzbar, ohne Cachefreigabe oder Cachewrite. Erholt sich der
  Speicher, wird eine zuvor unticketierte Antwort verworfen. Nur Transfer braucht
  dauerhaft erfolgreich gespeicherte Recovery-Metadaten.

## Reproduzierbare Prüfung

- `npm run test:transfer-cache`: tatsächliche Chromium-IndexedDB mit
  Speicherfehler/atomarem Rollback, verspäteten Writes, zwei Tabs,
  Konto-/Logoutgrenzen, DB-Neuanlage sowie blockiertem/fehlgeschlagenem Öffnen.
  Der Runner ist auch Teil von `npm test`/`npm run check`.
- `item-transfer-state.spec.ts`: explizite echte Kein-IndexedDB-Grenze sowie
  kontrollierte Zustandsprüfungen mit einem bewussten Cache-Testdouble.
- `e2e-real/item-transfer.spec.ts`: echte lokale HTTPS/API/SQLite-Wege für
  verlorene erfolgreiche Commitantwort + Reload, verweigerte Reservierung,
  fehlgeschlagene Bereinigung + ausgefallene GETs, späte Antwort in zweitem Tab
  und bildtragenden Transfer mit eigenständigen autorisierten Thumbnails.
  Media nutzt echten HTTP-/Sharp-/Diskcache, aber den vorhandenen synthetischen
  Objektstore; das ist kein NAS- oder Telefonbeweis.
- Tatsächliche Abschlussbefehle und Ergebnisse stehen im Implementierer-Handoff;
  keine Behauptung über Produktivbetrieb oder menschliche Abnahme.

## Bewusste Grenzen

Vollständiges Löschen des Site-Speichers entfernt auch die lokale Operation-ID.
Eine historische exakte Ergebniswiederherstellung nach absichtlicher Löschung
wird nicht versprochen; Serverdiscovery für andere Geräte ist nicht Teil dieses
Blocks. Die neue DB-Inkarnation verhindert, dass ein zuvor erfasstes altes Ticket
anschließend in die neu angelegte DB schreibt.

Mehrtabgarantien gelten für die aktuelle Implementierung. Bereits ausgelieferte
alte Clients kennen Recovery-/Ticketregeln nicht; beim Rollout alte Tabs neu
laden/schließen. Keine Vollsync-Engine, keine automatische Transferqueue, kein
Mehrgeräte-Replay und keine zusätzlichen Rechte oder Infrastrukturänderungen.
