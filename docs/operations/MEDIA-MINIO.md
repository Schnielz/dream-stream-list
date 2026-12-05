# Bilder: Dienst `media` und MinIO auf dem NAS

> **Hinweis ([ADR-35](../adr/ADR-35-homeserver-amd64-ssh-deploy.md), 30. November 2026):** Die Dienste laufen jetzt auf dem Homeserver. Maßgeblich für Compose sind `stacks/dsl-prod` und `stacks/dsl-staging` in `Schnielz/homelab-apps` (Pfade unter `/srv/<stack>`); `ops/compose.production.yaml` ist nur noch das Referenzmodell. Pi-, Portainer- und `deploy`-Branch-Schritte unten sind historisch.

Betriebsseite zu [ADR-31](../adr/ADR-31-entry-images.md) (Phase 1, #267). Läuft auf dem Pi (Stack) und dem Synology-NAS (MinIO). Einrichtung, Secrets, Hostregeln und Deploy macht **Nils**; Agenten haben keinen Zugriff auf Pi und NAS.

## Überblick

- **Speicher:** privater Bucket `dream-stream` im vorhandenen MinIO auf dem NAS, S3-API `http://192.168.1.20:9090`, Region `us-east-1`, Pfadstil. Objekte `streams/<streamId>/<imageId>/full.webp` (längste Seite ≤ 2048 px) und `…/thumb.webp` (≤ 480 px). `streamId` hat die Serverform `stream-<uuid>`, `imageId` ist eine UUID; Schlüssel werden nur aus diesen geprüften IDs gebaut.
- **Metadaten:** SQLite-Tabelle `entry_images` (Schema 8), Zustände `staged` → `attached` → `detached` → `purged`.
- **Dienst `media`:** gleiches Image wie `api`, Befehl `node apps/api/dist/media-server.js`, Port 3002 nur im internen Netz `media-internal` (mit `api`) und im vorab angelegten Netz `dream-stream-nas` (Bridge `br-ds-nas`) zum NAS. Einziger Inhaber der MinIO-Zugangsdaten; kodiert mit `sharp` neu (ohne EXIF/GPS/ICC/XMP), schreibt nach MinIO, hält einen Cache auf der Pi-SSD. Keine Datenbank, kein Hostport, `read_only`, `cap_drop: [ALL]`, `mem_limit 640m`.
- **Auslieferung:** nur `GET /v1/streams/:streamId/images/:imageId[?variant=thumb|full]` über nginx → `api` (Sitzung, Mitgliedschaft) → `media` (Cache oder gestreamt aus MinIO). Nie öffentlich, nie vorsigniert, nie direkt aus MinIO.
- **Keine Bildsicherung** (Entscheidung 4): Versionierung + Lifecycle schützen nur 7 Tage vor versehentlichem Löschen. NAS-/Bucketverlust = alle Bilder weg; Texte bleiben über das SQLite-Backup ([BACKUP.md](BACKUP.md)).

## Phase 0 – bereits erledigt (Nils, 19.11.2026)

Stand laut ADR-31 „Phase 0 – Ergebnisse“; hier nur zur Kontrolle, nicht erneut ausführen:

- [x] Bucket `dream-stream` privat, Versionierung `Enabled`, Lifecycle per S3-API (nicht aktuelle Versionen nach 7 Tagen, abgelaufene Löschmarker entfernen), Bucket-Kontingent 5 GiB.
- [x] Policy für den Benutzer `dream-stream-media` wie in ADR-31 Abschnitt 1, **ohne** `Deny` auf `s3:GetObjectVersion` (sperrte auch einfaches `GetObject`). Spike (b): `PutObject`/`GetObject`/`ListObjectsV2`/`DeleteObject` erlaubt; fremde Schlüssel/Buckets, Bucket-Verwaltung und `DeleteObject?versionId=…` verweigert.
- [x] Netz `dream-stream-nas` außerhalb des Stacks: Bridge `br-ds-nas`, Subnetz `172.30.250.0/28`, IPv6 aus.
- [x] Hostregeln `DS-NAS-FWD` (in `DOCKER-USER`) und `DS-NAS-IN` (in `INPUT`, nach `KUBE-ROUTER-INPUT`) über `/usr/local/sbin/dream-stream-nas-fw.sh` und `dream-stream-nas-fw.service`. Aus einem Testcontainer nur `192.168.1.20:9090` erreichbar; DNS läuft in einen Timeout (Resolver `192.168.1.1`, kein Loopback). **Offen:** Regeln nach Docker-Neustart erneut prüfen.
- [x] Cache-Volume `dream-stream-media-cache` als Bind-Volume auf `/mnt/usb1/dream-stream/media-cache` (SSD).
- [x] Secrets unter `/mnt/usb1/dream-stream/secrets`: `minio_access_key`, `minio_secret_key`, `media_internal_key` (Modus `0400`, UID 1000).
- [x] Spike (a): `sharp` 0.35.5 / libvips 8.18.7 unter Node 26 auf arm64 außerhalb des Produktiv-Images (24 MP: JPEG 1,3 s / 127 MB RSS, PNG RGBA16 3,8 s / 383 MB).

## Vor dem ersten Deploy von Phase 1 (Nils)

1. **Freigaben:** Merge = Schema-8-Migration (vorwärts-only), Compose-Änderung (Dienst `media`, Netze, Volume, Secrets), nginx-Änderung, neue Abhängigkeit `sharp` 0.35.5. Go von Nils für Phase 1 liegt vor (19.11.2026); Merge erst nach unabhängigem Review und grüner CI.
2. **Cache-Verzeichnis:** `/mnt/usb1/dream-stream/media-cache` muss UID 1000 gehören und beschreibbar sein (`media` läuft als `1000:1000`): `sudo chown 1000:1000 /mnt/usb1/dream-stream/media-cache`.
3. **Internes Geheimnis:** `media_internal_key` muss mindestens 32 Byte lang und eine einzige Zeile sein (ein abschließender Zeilenumbruch ist erlaubt), z. B. einmalig `openssl rand -base64 48 > …/media_internal_key`. Sonst starten `api` und `media` nicht (Fehlermeldung nennt nur die Variable, nie den Wert).
4. **Backup vorher:** manuellen Snapshot wie in [BACKUP.md](BACKUP.md) ziehen.
5. **Externer TLS-Proxy:** Body-Grenze für `PUT /v1/streams/*/images/*` mindestens 11 MB (nginx im Stack erlaubt 11 MiB nur auf dieser Route; alle anderen Routen bleiben bei 16 KB).

## Manueller Template-Deploy (wie bei ADR-25)

Der Releaseworkflow (`.github/workflows/container.yaml`, Schritt „Update deployment branch“ mit `scripts/update-deployment-compose.py --deployed`) ersetzt im ausgerollten Manifest nur die zwei Image-Digests und **verweigert** jede andere Abweichung zwischen geprüfter Vorlage und `deploy`-Manifest („Deployed manifest differs from reviewed template; manual review required“). Die neue Vorlage muss deshalb einmal von Hand nach `deploy` ([COMPOSE-DEPLOYMENT](../COMPOSE-DEPLOYMENT.md), „Einmaliger Übergang bei Vorlagenänderungen“). Zwei Wege, Nils wählt:

- **A – nach dem Merge (Standardweg laut COMPOSE-DEPLOYMENT):** Der erste Main-Lauf veröffentlicht die Images und scheitert dann geschlossen beim Deploy-Update (Lauf rot, `deploy` unverändert). Danach mit dem gerade veröffentlichten Digestpaar: `python3 scripts/update-deployment-compose.py ops/compose.production.yaml <deploy-checkout>/ops/compose.production.yaml sha256:<web> sha256:<api>`, normaler Commit/Push auf `deploy` (kein Force-Push). Portainer rollt Schema 8, nginx-Route und `media` zusammen aus.
- **B – vor dem Merge (so bei ADR-25/#166):** `deploy` einmal auf die neue Vorlage mit den **aktuell ausgerollten** Digests bringen (Commit „Deploy template: media service“). Bis zum Publish läuft `media` mit dem alten Image ohne `media-server.js` und startet wiederholt neu (harmlos, `api` hängt nicht von `media` ab); der Publish-Job aktualisiert danach wie gewohnt nur die Digests.

Danach in Portainer prüfen: `web`, `api`, `preview`, `media` healthy; `api` startet auch ohne erreichbares NAS. Weitere Releases laufen wieder automatisch. **Direkt danach Pi-Checkout aktualisieren** (`git -C /home/nils/dream-stream-list pull`), sonst lehnt das nächtliche Backup Schema 8 ab (fail-closed, wie bei Schema 6 und 7).

## Smoke nach dem Deploy (Nils)

- `docker inspect` für `media`: Netze nur `…_media-internal` und `dream-stream-nas`, kein Hostport; `api` nur `…_application` und `…_media-internal`.
- In der App (ab Phase 2 mit Oberfläche; bis dahin per `curl` mit Sitzung, optional): ein JPEG hochladen → `201`, `GET …?variant=thumb` → `200 image/webp`. Im Bucket erscheinen genau `streams/stream-…/<imageId>/full.webp` und `thumb.webp`.
- NAS kurz nicht erreichbar (z. B. Regel testweise): gecachte Vorschau weiter `200`, nicht gecachtes Vollbild `503`, Upload `503`; Texte unberührt.
- Logs von `media`/`api`: nur Ereignisklassen und Zahlen (`storage_unavailable`, `images: cleanup` mit Zählern), keine IDs, Schlüssel, Endpunkte oder Secrets.

## Aufräumer und Fristen

Der Aufräumer läuft im `api`-Prozess beim Start und dann stündlich; Netzaufrufe an `media` nie unter dem Schreiblock. Er protokolliert nur Zahlen (`images: cleanup`, `stagedRemoved`, `purged`, `orphansRemoved`, `failures`, `objectsWithoutRow`, `rowsWithoutObject`).

- `staged` älter als 24 h: ID reservieren, Objekte löschen, danach Zeile löschen; ID danach wieder frei. Während der Reservierung lehnen Upload (`409`) und Anhängen (`409`) diese ID ab.
- An Eintrag/Stream gelöscht vor mehr als 7 Tagen oder `detached` vor mehr als 7 Tagen: Purge mit Tombstone im Cache, Objekte löschen (Löschmarker), danach Zeile `purged` (Kontingent sinkt). Mit Lifecycle verschwindet die nicht aktuelle Version nach weiteren 7 Tagen → höchstens ≈ 14 Tage.
- Objekte ohne Zeile älter als 48 h (Absturz zwischen `PutObject` und Commit): ID reservieren, Zeile erneut prüfen, ohne Tombstone löschen.
- NAS nicht erreichbar: Zeilen bleiben unverändert, nächster Lauf versucht es erneut.

## Restore (ergänzt [BACKUP.md](BACKUP.md))

Die Datenbank wird allein eingespielt, MinIO bleibt, wie es ist. Objekte ohne Zeile sind unsichtbar und werden nach 48 h aufgeräumt. Zeilen ohne Objekt liefern `404` („Bild nicht verfügbar“). Ein vor ≤ 7 Tagen bereinigtes Objekt existiert noch als nicht aktuelle Version und kann **nur von Nils** in der MinIO-Konsole wiederhergestellt werden (kein Produktweg). Der Cache darf jederzeit geleert werden (kein Backup; enthält private Bilder, nur `media` mountet ihn).

## Was nicht gegen echtes MinIO getestet ist

Automatische Tests erreichen das NAS nie. Geprüft sind: der SigV4-Signierer gegen die veröffentlichten AWS-S3-Beispielsignaturen, der S3-Client gegen eine prozessinterne S3-Attrappe, die jede Signatur, Region und Payload-Prüfsumme nachrechnet (`apps/api/test/fake-s3.ts`), und – optional, nicht in `npm run check` – gegen moto als unabhängige S3-Implementierung (`DREAM_STREAM_S3_CONTRACT_ENDPOINT=http://127.0.0.1:9199 npx vitest run apps/api/test/s3-store.contract.test.ts`, Bucket vorher anlegen). **Nicht** automatisiert geprüft: Policy-Auswertung, Versionierung/Löschmarker, Lifecycle, Bucket-Kontingent (`PutObject` scheitert → `503 IMAGE_STORAGE_UNAVAILABLE`), Verhalten der installierten MinIO-Version bei Signatur und `ListObjectsV2`, Latenz nach Festplatten-Ruhezustand. Diese deckt Nils' Smoke nach dem Deploy ab.
