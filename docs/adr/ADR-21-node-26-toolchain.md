# ADR-21 – Einheitliche Node-26-Toolchain

**Status:** Accepted nach unabhängigem Review; vollständiger CI-/ARM64-Nachweis für den finalen PR-Stand vor Integration erforderlich  
**Datum:** 2026-11-04  
**Entscheidungsgrundlage:** Nils' Wunsch nach einheitlichem Node 26 LTS im Dream-Stream-Projekt; ADR-15, Angular 22 und bestehende ARM64-Releasepipeline  
**Supersedes / Superseded by:** Ersetzt den Runtime-Pin aus [ADR-15](ADR-15-reproducible-workspace.md); dessen übrige Workspace-/Test-/Sicherheitsentscheidungen bleiben bestehen.

## Kontext

ADR-15 wählte Node 24.22.1 und npm 11.19.1 für einen damals reproduzierbar geprüften Workspace. Der lokale Standardprozess verwendet Node 26.11.1 und npm 11.20.0; isolierte Node-24-Läufe waren deshalb nötig. Nils möchte im Projekt einheitlich Node 26 LTS einsetzen. Eine floating-Version wäre keine reproduzierbare Vereinheitlichung.

## Entscheidung

- Alle **aktiven** Projekt-Pins (`.nvmrc`, `.node-version`, Root-/API-Engines, `packageManager`, Lockfile, CI und beide Node-Stufen des Dockerfiles) werden auf exakt Node **26.13.0 LTS** und npm **11.20.0** ausgerichtet. `@types/node` wird passend auf **26.6.6** aktualisiert. Die Docker-Basisreferenzen behalten verifizierte Multiarch-Manifest-Digests für `bookworm` und `bookworm-slim`; die API bleibt ein gehärteter ARM64-Container. Die Web-Laufzeit bleibt Nginx und benötigt kein Node.
- Für lokale Projektbefehle gilt die exakt gepinnte Runtime im isolierten PATH oder über einen Versionsmanager. Die global installierte Runtime von Hermes oder anderer Projekte wird **nicht** geändert. Historische Handoffs und die unveränderte Spezifikationsbaseline werden nicht umgeschrieben.
- Direkte Produktpaketversionen, API-Vertrag, Datenbankschema und Bereitstellungsrechte bleiben unverändert. Das automatische Main-Deployment nach der akzeptierten Releasepolitik bleibt aktiv; ein Merge dieses Toolchain-PRs kann deshalb einen echten Release auslösen, erst nach grüner Prüfung und unabhängigem Review.

## Alternativen

- Lokales Node auf 24 zurückstellen: technisch möglich, aber vom Nutzer zugunsten 26 LTS abgelehnt.
- Nur die lokale Umgebung auf Node 26 setzen: würde CI und Container weiter mit Node 24 betreiben und den Wunsch nach einer einheitlichen Projektlaufzeit verfehlen.
- Bewegliche `26`-/`latest`-Tags: vereinfachen Upgrades, lösen aber dieselbe Quelle nicht reproduzierbar auf; sie werden nicht verwendet.

## Konsequenzen

Node-26-ABI und Node-Typen sind im neuen Lockfile und frischen Installations-/Buildlauf zu prüfen. Ein neues API-Image kann denselben persistenten Datenbestand nur nach bestehendem Backup-/Releaseverfahren nutzen; keine Migration wird durch diesen ADR beschlossen. Rückkehr zum vorherigen Image ist nicht automatisch ein Datenrollback. Ein lokaler `npm run check` ersetzt weder den GitHub-ARM64-Build/Smoke noch den tatsächlich laufenden Zielcontainer. Die Releasepipeline veröffentlicht nur bei bestandenem CI-Gate (mit der dokumentierten, engen Ausnahme für Bug #118); „immer“ heißt nicht Bypass bei anderen Fehlern.

## Verifikation

Vor Integration: offizielle Node-Releaseindex-Daten zu Version und npm-Bundle sowie Angular-22-Engine-Anforderung prüfen; beide Docker-Registry-Multiarch-Digests inklusive ARM64 verifizieren. Lockfile unter exakt Node/npm 26 regenerieren, `npm ci`, `npm run check`, die echten Real-E2E-Tests und alle Release-Assertionen ausführen. Unabhängiges Review der Pins, Runtime-/Containergrenzen und des Diffs. CI muss ARM64-Web/API-Build und gehärteten Smoke bestätigen. Nach Integration: genauen Main-SHA, erfolgreichen Releaseworkflow, beide Digests und den Deploy-Ref zurücklesen; Hostgesundheit separat prüfen, nicht aus CI ableiten.

## Referenzen

- [ADR-15](ADR-15-reproducible-workspace.md), [ADR-22](ADR-22-automatic-main-promotion.md), [Release-Recovery](../release-recovery.md)
- Node.js Releaseindex `https://nodejs.org/dist/index.json`, Angular-22-Paketmetadaten `https://registry.npmjs.org/@angular/core/22.2.3`, offizielle Docker-Registry `registry-1.docker.io/v2/library/node/manifests/…`.
