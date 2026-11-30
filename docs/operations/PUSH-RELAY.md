# Versanddienst `push-relay` (Web Push, ADR-33)

> **Hinweis ([ADR-35](../adr/ADR-35-homeserver-amd64-ssh-deploy.md), 30. November 2026):** Die Dienste laufen jetzt auf dem Homeserver. Maßgeblich für Compose sind `stacks/dsl-prod` und `stacks/dsl-staging` in `Schnielz/homelab-apps` (Pfade unter `/srv/<stack>`); `ops/compose.production.yaml` ist nur noch das Referenzmodell. Pi-, Portainer- und `deploy`-Branch-Schritte unten sind historisch.

Der Dienst schickt Erinnerungen ([ADR-33](../adr/ADR-33-entry-reminders-web-push.md)) als Web Push an die Push-Dienste der Browser. Er ist der zweite Dienst mit ausgehendem Internet neben `preview` ([ADR-25](../adr/ADR-25-link-preview.md)). Die API bleibt ohne Internet: Sie plant, verschlüsselt (RFC 8291) und signiert (VAPID, RFC 8292) selbst und übergibt nur fertiges Chiffrat an das Relay.

## Compose (`ops/compose.production.yaml`)

- **Dienst:** gleiches API-Image (`*api-image`), Befehl `node apps/api/dist/push-relay-server.js`, `DREAM_STREAM_PUSH_RELAY_PORT=3002`, Healthcheck `GET http://127.0.0.1:3002/health`. UID 1000, read-only Root, alle Capabilities entfernt, `no-new-privileges`, `/tmp` 8 MB `noexec`, 0,25 CPU, 96 MB RAM, 32 PIDs, Logs 3 × 10 MB. Kein Hostport, kein Volume, keine Datenbank, keine Secrets.
- **Netze:**
  - `push` (`internal: true`): nur `api` und `push-relay`. `web`, `nginx` und `preview` erreichen das Relay nicht; das Relay erreicht weder die Datenbank noch `preview`.
  - `push-egress`: ausgehendes Internet nur für `push-relay`, getrennt von `egress` (`preview`).
  - `api` hängt an `application` und `push` (beide intern) und bekommt `DREAM_STREAM_PUSH_RELAY_ORIGIN=http://push-relay:3002`. Fehlt die Variable, plant und versendet die API nichts und meldet `available: false`; die App zeigt dann „Der Server versendet keine Benachrichtigungen“.
- **Optionale Variable:** `DREAM_STREAM_PUSH_CONTACT` (`mailto:…` oder `https://…`) als VAPID-`sub` für die Push-Dienste; ohne sie wird `DREAM_STREAM_APPLICATION_ORIGIN` verwendet (der private Hostname wird dann den Push-Diensten bekannt). Kein Pflichtschritt.
- Keine nginx-, Proxy-, DNS- oder Portänderung.

## Ausgehende Ziele

Nur diese Hosts, jeweils Port 443, mit fester Pfadform (`isAllowedPushEndpoint`, `packages/contracts/src/push.ts`, identisch in API und Relay geprüft; Erweiterung nur per PR):

| Host                                             | Browser                                |
| ------------------------------------------------ | -------------------------------------- |
| `fcm.googleapis.com`                             | Chrome, Edge-Android, Samsung Internet |
| `updates.push.services.mozilla.com`              | Firefox                                |
| `web.push.apple.com`                             | Safari/iOS                             |
| `<ein Label>.notify.windows.com` (`/w/?token=…`) | Edge Desktop                           |

Das Relay löst DNS selbst auf, verlangt öffentliche Adressen und verbindet genau mit der geprüften Adresse (gemeinsame Adressprüfung `apps/api/src/net/`), prüft TLS-Zertifikate, folgt nie Redirects, bricht nach 10 s ab, liest höchstens 4 KB Antwort und sendet höchstens 4 gleichzeitig (Warteschlange 64). Ausgehende Header baut es selbst aus geprüften Feldern (`TTL`, `Urgency`, `Topic`, `Authorization: vapid t=…, k=…`, `Content-Encoding: aes128gcm`); freie Header gibt es nicht. Eine Firewall-Regel für `push-egress` auf genau diese Hosts ist möglich, aber nicht nötig.

## Logs

Zulässig sind in Relay- und API-Logs je Versuch nur `outcome` (`accepted`, `rejected`, `not_sent`, `unknown`), Statuscode, Push-Host und Dauer – nie Endpunktpfad, Header, JWT oder Nutzlast.

## Ausrollen

Der Releaseworkflow verweigert Vorlagenänderungen. Wie bei `preview` wird `deploy` einmal manuell auf die neue Vorlage mit unveränderten Digests gebracht (Commit „Deploy template: push-relay service“), direkt vor dem Merge (siehe [Compose-Deployment](../COMPOSE-DEPLOYMENT.md), „Einmaliger Übergang“). Bis das neue Image läuft, startet `push-relay` mit dem alten Image nicht (Befehl fehlt, Neustartschleife, harmlos). Reihenfolge nach Go von Nils: ADR-33 §11.

## VAPID-Schlüssel

Die API erzeugt den Schlüssel beim ersten Start mit Relay und speichert ihn in SQLite (`push_vapid_keys`); er liegt damit im Backup. Rotation und Backup-Risiko: [BACKUP](BACKUP.md).
