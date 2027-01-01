# Bilder: Dienst `media` und MinIO

Betriebsseite zu [ADR-31](../adr/ADR-31-entry-images.md) (#267). Die Dienste laufen auf dem Server, MinIO auf einem separaten Netzwerkspeicher. Die maßgebliche Compose-Konfiguration liegt beim Betreiber außerhalb dieses Repositorys; `ops/compose.production.yaml` ist nur das Referenzmodell ([ADR-35](../adr/ADR-35-homeserver-amd64-ssh-deploy.md)). Einrichtung, Secrets und Netzregeln macht **Nils**.

## Überblick

- **Speicher:** privater Bucket `dream-stream` im MinIO auf dem Netzwerkspeicher, S3-API `http://<minio-host>:<port>`, Region `us-east-1`, Pfadstil. Objekte `streams/<streamId>/<imageId>/full.webp` (längste Seite ≤ 2048 px) und `…/thumb.webp` (≤ 480 px). `streamId` hat die Serverform `stream-<uuid>`, `imageId` ist eine UUID; Schlüssel werden nur aus diesen geprüften IDs gebaut.
- **Metadaten:** SQLite-Tabelle `entry_images` (Schema 8), Zustände `staged` → `attached` → `detached` → `purged`.
- **Dienst `media`:** gleiches Image wie `api`, Befehl `node apps/api/dist/media-server.js`, Port 3002 nur im internen Netz `media-internal` (mit `api`) und in einem vorab angelegten Netz zum Netzwerkspeicher. Einziger Inhaber der MinIO-Zugangsdaten; kodiert mit `sharp` neu (ohne EXIF/GPS/ICC/XMP), schreibt nach MinIO, hält einen Cache auf dem Server. Keine Datenbank, kein Hostport, `read_only`, `cap_drop: [ALL]`, `mem_limit 640m`.
- **Auslieferung:** nur `GET /v1/streams/:streamId/images/:imageId[?variant=thumb|full]` über nginx → `api` (Sitzung, Mitgliedschaft) → `media` (Cache oder gestreamt aus MinIO). Nie öffentlich, nie vorsigniert, nie direkt aus MinIO.
- **Keine Bildsicherung** (Entscheidung 4): Versionierung + Lifecycle schützen nur 7 Tage vor versehentlichem Löschen. Speicher-/Bucketverlust = alle Bilder weg; Texte bleiben über das SQLite-Backup ([BACKUP.md](BACKUP.md)).

## Voraussetzungen

- Privater Bucket mit Versionierung, Lifecycle (nicht aktuelle Versionen nach 7 Tagen, abgelaufene Löschmarker entfernen) und Kontingent.
- Eigener MinIO-Benutzer mit der Policy aus ADR-31, Abschnitt 1.
- `media` erreicht aus seinem Netz nur die S3-API.
- Secrets `minio_access_key`, `minio_secret_key` und `media_internal_key` als Dateien, nur für den Dienstbenutzer lesbar. `media_internal_key`: mindestens 32 Byte, eine Zeile.
- Das Cache-Verzeichnis gehört dem Dienstbenutzer und ist beschreibbar.
- Vorgeschaltete Proxys erlauben auf `PUT /v1/streams/*/images/*` mindestens 11 MB.

## Smoke nach dem Deploy (Nils)

- `docker inspect` für `media`: Netze nur `…_media-internal` und das Speicher-Netz, kein Hostport; `api` nur `…_application` und `…_media-internal`.
- In der App ein JPEG an einen Eintrag hängen: Vorschau und Vollbild erscheinen. Im Bucket erscheinen genau `streams/stream-…/<imageId>/full.webp` und `thumb.webp`.
- Speicher kurz nicht erreichbar (z. B. Regel testweise): gecachte Vorschau weiter `200`, nicht gecachtes Vollbild `503`, Upload `503`; Texte unberührt.
- Logs von `media`/`api`: nur Ereignisklassen und Zahlen (`storage_unavailable`, `images: cleanup` mit Zählern), keine IDs, Schlüssel, Endpunkte oder Secrets.

## Aufräumer und Fristen

Der Aufräumer läuft im `api`-Prozess beim Start und dann stündlich; Netzaufrufe an `media` nie unter dem Schreiblock. Er protokolliert nur Zahlen (`images: cleanup`, `stagedRemoved`, `purged`, `orphansRemoved`, `failures`, `objectsWithoutRow`, `rowsWithoutObject`).

- `staged` älter als 24 h: ID reservieren, Objekte löschen, danach Zeile löschen; ID danach wieder frei. Während der Reservierung lehnen Upload (`409`) und Anhängen (`409`) diese ID ab.
- An Eintrag/Stream gelöscht vor mehr als 7 Tagen oder `detached` vor mehr als 7 Tagen: Purge mit Tombstone im Cache, Objekte löschen (Löschmarker), danach Zeile `purged` (Kontingent sinkt). Mit Lifecycle verschwindet die nicht aktuelle Version nach weiteren 7 Tagen → höchstens ≈ 14 Tage.
- Objekte ohne Zeile älter als 48 h (Absturz zwischen `PutObject` und Commit): ID reservieren, Zeile erneut prüfen, ohne Tombstone löschen.
- Speicher nicht erreichbar: Zeilen bleiben unverändert, nächster Lauf versucht es erneut.

## Restore (ergänzt [BACKUP.md](BACKUP.md))

Die Datenbank wird allein eingespielt, MinIO bleibt, wie es ist. Objekte ohne Zeile sind unsichtbar und werden nach 48 h aufgeräumt. Zeilen ohne Objekt liefern `404` („Bild nicht verfügbar“). Ein vor ≤ 7 Tagen bereinigtes Objekt existiert noch als nicht aktuelle Version und kann **nur von Nils** in der MinIO-Konsole wiederhergestellt werden (kein Produktweg). Der Cache darf jederzeit geleert werden (kein Backup; enthält private Bilder, nur `media` mountet ihn).

## Was nicht gegen echtes MinIO getestet ist

Automatische Tests erreichen den Speicher nie. Geprüft sind: der SigV4-Signierer gegen die veröffentlichten AWS-S3-Beispielsignaturen, der S3-Client gegen eine prozessinterne S3-Attrappe, die jede Signatur, Region und Payload-Prüfsumme nachrechnet (`apps/api/test/fake-s3.ts`), und – optional, nicht in `npm run check` – gegen moto als unabhängige S3-Implementierung (`DREAM_STREAM_S3_CONTRACT_ENDPOINT=http://127.0.0.1:9199 npx vitest run apps/api/test/s3-store.contract.test.ts`, Bucket vorher anlegen). **Nicht** automatisiert geprüft: Policy-Auswertung, Versionierung/Löschmarker, Lifecycle, Bucket-Kontingent (`PutObject` scheitert → `503 IMAGE_STORAGE_UNAVAILABLE`), Verhalten der installierten MinIO-Version bei Signatur und `ListObjectsV2`, Latenz nach Festplatten-Ruhezustand. Diese deckt Nils' Smoke nach dem Deploy ab.
