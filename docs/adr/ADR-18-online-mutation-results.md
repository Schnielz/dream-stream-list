# ADR-18 – Online-Mutationen mit CAS, Ergebnisidentität und Aufklärungsbarriere

**Status:** Accepted – nach unabhängigem Review und gezielter Nachprüfung des Entwurf-Reload-Fixes  
**Datum:** 2026-10-27  
**Entscheidungsgrundlage:** V1-B2, V1-AC-02/03/06/07, ADR-17  
**Supersedes / Superseded by:** keine; konkretisiert die blockweise Vertragsfestlegung aus ADR-17

**Ergänzt durch:** [ADR-30](ADR-30-stream-sharing.md) – Phase 2 ergänzt einen opt-in Vertrag mit Konfliktumfang je Eintrag bzw. Ordnung auf eigenen Routen; die hier beschriebenen Routen und ihr stream-weiter CAS bleiben unverändert.

## Kontext

Die V1 benötigt Online-CRUD ohne Lost Updates und ohne blindes Retry nach verlorener Antwort. Ein bloßes GET ohne Ergebnisdatensatz beweist bei einem noch verzögerten Originalrequest keinen Nicht-Commit. Ein zurückgespieltes SQLite-Backup kann dieselbe numerische Revision wie ein alter Client haben. Delete/Undo darf fremde Änderungen nicht überschreiben.

## Entscheidung

- Gemeinsame draft-07-Schemata und abgeleitete Typen in `packages/contracts`; Routen und Fehlergrenzen im [Onlinevertrag](../ONLINE-MUTATIONS.md). Kein Offline-Sync-Endpunkt wird dadurch implementiert.
- Getrennte Create-/Edit-/Delete-/Undo-Befehle; Text und Checkbox sind ein vollständiger Inhaltsstand. Typ/Identität bleiben unveränderlich. Kein Stream-Upsert, keine implizite Löschung fehlender IDs.
- Ein opaker, zufälliger Stream-Precondition-Token schützt konservativ den gesamten Stream. Autorisierung inklusive Sitzungsgeneration, Schreibrolle, CAS, Mutation und Ergebnisdatensatz liegen in derselben kurzen `BEGIN IMMEDIATE`-Transaktion. Inhalt und Existenz/Ordnung bleiben unterschiedliche Befehle; `orderRevision` steigt nur bei Existenzänderungen.
- Migration 2 ergänzt Precondition und konten-/streamgebundene `online_results`. Jeder Writerstart rotiert alle bestehenden Tokens vor Bedienung, auch beim Start mit einem Restore. Neue Streams erhalten eigene Tokens. Der numerische Zähler allein legitimiert keine Mutation.
- Eine erfolgreiche Mutation speichert Operation-ID, Requestdigest und minimales Ergebnis atomar. Exakt gleiche Wiederholung liefert nur das alte Ergebnis, abweichende Wiederverwendung wird abgelehnt. Die UI wiederholt Mutationrequests nicht automatisch.
- Die ausdrücklich ausgelöste Ergebnisaufklärung ist POST mit CSRF/Origin und Schreibberechtigung. Unter demselben DB-Lock liefert sie ein vorhandenes Ergebnis oder versiegelt eine unbekannte Operation dauerhaft als `cancelled`. Ein verspätetes Original kann danach nicht mehr mutieren. Scheitert Aufklärung, bleibt der Client gesperrt und der Entwurf sichtbar.
- Delete setzt einen Tombstone und speichert ID/ursprüngliche Ordnung als serverseitigen Undo-Bezug. Undo ist bis ausschließlich `Commitzeit + 5000 ms` zulässig und benötigt zusätzlich exakt den Precondition-Token des Delete-Ergebnisses. Jede Zwischenmutation oder jeder Writerneustart sperrt dieses Undo. Der Client liefert keine wiederherzustellenden Inhalte.

## Alternativen

- Unversioniertes CRUD, Textvergleich oder blindes Retry: keine belastbare Ergebnisidentität, daher verworfen.
- Reine GET-Ergebnisabfrage mit „nicht gefunden = nicht gespeichert“: unsicher bei verspäteten Requests, verworfen.
- Getrennte feingranulare Feld-/Existenzrevisionen und vollständige Offline-Outbox: für V1 unnötige Komplexität; spätere Erweiterung ohne Lost-Update-Freigabe.
- Nur numerische Revision oder manuell vor jedem Restore gepflegte Epoche: kann nach Restore wieder gültig wirken bzw. hängt von korrektem Bedienablauf ab. Konservatives Startup-Fencing bevorzugt Sicherheit vor Fortsetzung alter Entwürfe/Undo.

## Konsequenzen

Ein Writer bleibt Voraussetzung. Neustart invalidiert alte Write-Tokens und Undo, nicht bestätigte persistierte Inhalte oder Ergebnisidentitäten. Gleichzeitige Änderungen an verschiedenen Einträgen können konservativ kollidieren; der Client lädt neu und verlangt bewusste Entwurfsprüfung, keinen Merge.

Migration 2 ist vorwärtsgerichtet; alte B1-Binaries dürfen nicht gegen Schema 2 gestartet werden. Kein Down-Migrationsversprechen durch Image-Rollback. Konsistente Backups und isolierter Restore sind Betriebsvoraussetzungen, keine hier erteilte Infrastrukturfreigabe. Lokale Tests sind kein Betriebs-/Gerätenachweis.

Ergebnisdatensätze haben keine automatische TTL. Sonst könnten versiegelte verzögerte Operationen erneut wirksam werden. Requestdigests statt alter Volltexte begrenzen Inhaltskopien; Undo bewahrt ID/Ordnung, der Tombstone bewahrt den Inhalt. Speicherwachstum und eine spätere explizite Aufbewahrungsstrategie bleiben ein dokumentierter Nachteil.

## Verifikation

Echte temporäre SQLite-/Fastify-Tests prüfen CAS, Rechte/CSRF/Sitzungsgeneration, Delete/Undo-Grenze bei 4999/5000 ms, Fremdänderung, Tombstone, Receipt-Deduplizierung, Absenzbarriere, Neustart und isolierten SQLite-Backup-Restore mit identischer numerischer Revision. Angular-Zustandstests und HTTPS-/Chromiumtests prüfen Entwurferhalt, ACK-Verlust, Netzverlust, kontrollierte Aufklärung, stale Ablehnung und UI-Bestätigung. Konkrete Läufe und offene Gates stehen im [B2-Handoff](../V1-B2-HANDOFF.md). Das unabhängige Blockreview und die gezielte Nachprüfung des Entwurf-Reload-Fixes sind bestanden; dies ist keine Geräte- oder Betriebsabnahme.

## Referenzen

- [V1-Scope](../V1-SCOPE.md), [V1-B2 Taskbrief](../V1-B2-TASK.md)
- [ADR-17](ADR-17-online-first-v1.md), [ADR-14 als spätere Vollversionsreferenz](ADR-14-manual-backup-restore-epoch.md)
- [Onlinevertrag](../ONLINE-MUTATIONS.md)
