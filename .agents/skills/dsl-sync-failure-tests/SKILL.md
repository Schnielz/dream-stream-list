---
name: dsl-sync-failure-tests
description: Transportfehler und spätere Replay-Invarianten prüfen.
---

# Dream Stream Transport- und Syncfehler

## Wann verwenden

**Verwenden bei:** ACK-Verlust, unklarem Requestausgang, Retry, Undo, stale Writes oder verspäteten Antworten nach Logout/Kontowechsel. **Nicht verwenden für:** normale UI-/Einzelfeldtests ohne Transportfolge. Für ausdrücklich beauftragte spätere Offlinearbeit zusätzlich nur betroffene Abschnitte des [Sync-Protokolls](../../../docs/SYNC-PROTOCOL.md) lesen.

## Ablauf

1. V1 oder spätere Vollversion im Taskbrief benennen. [V1-Scope](../../../docs/V1-SCOPE.md) verlangt keine Outbox/IndexedDB-Konfliktengine. Transport/Timer kontrollieren, Serverzustand tatsächlich prüfen.
2. V1: Netzverlust vor Sendung, vor Commit und nach Commit/ACK-Verlust getrennt testen. Keine falsche Speicherbestätigung; kein blindes Retry, erst sichere Reconciliation. Ein passender Text allein identifiziert keinen Commit.
3. Stale Revision nach Fremdänderung ohne Mutation ablehnen; Reload und bewusste Neubearbeitung statt Feld-Merge. Delete/Undo/Drag dürfen fremden Stand nicht überschreiben; kein pauschales Stream-Upsert und kein implizites Wiederbeleben eines Tombstone.
4. Späte Antworten nach Logout/Kontowechsel ignorieren, Konto-Daten nicht wieder einblenden. Offline oder unklar nicht als bestätigtes Logout deklarieren. Restore gegen alte Clientrevisionen prüfen.
5. Nur spätere Vollversion: unveränderlicher Envelope, ACK-Verlust → Fremdänderung → Retry ohne erneute Wirkung; Snapshot ersetzt Basis, nicht Absichten; kein TTL-Dedup. Durable Undo/Outbox/Multitab-/Epoch-Matrix gezielt aus der historischen Referenz ableiten, nicht als V1-Gate vorziehen.

## Pitfalls

„Retry erfolgreich“ ist kein Endzustandsbeweis. Reconciliation darf nicht still durch neue Commands ersetzt werden. Mocktransport ist keine echte Telefon-/Heimnetzabnahme. Keine erfundenen Replaygarantien aus einfachen Online-Tests.

Bei dauerhafter Browser-Recovery Cachebesitzer, offene Operation und Generation
in derselben IndexedDB-Transaktion wie den Zugriff prüfen. Ein vor dem Read
erfasstes Ticket braucht einen über die Bereinigung hinaus erhaltenen Takt und
eine DB-Inkarnation; sonst schreibt ein alter Callback nach Fence-Freigabe oder
DB-Neuanlage wieder veraltete Daten. Terminale Serverbestätigung vor lokaler
Bereinigung merken, Cachepurge und Freigabe atomar ausführen; bei Fehler nur die
lokale Bereinigung wiederholen. Beim synchronen Leeren einer Ansicht auch deren
angezeigtes Ticket verwerfen, damit eine späte Benachrichtigung nicht den neuen
Reload abbricht. Echte Chromium-IDB-Races prüfen, nicht nur Service-Mocks. In
Transporttests auf den tatsächlich wartenden Request warten statt feste
Microtask-Zahlen anzunehmen.

## Verifikation

Fokussierte Fehlertests über echte Grenzen, `npm run test:unit` für API/Contracts; finale `npm run check` einmal am endgültigen Codeblock. Doku-only strukturell nach [Workflow](../../../docs/WORKTREE-REVIEW-CONVENTIONS.md). Handoff kurz: Folge, beobachteter Server-/UI-Zustand, Befehle/Ergebnisse und Grenzen.
