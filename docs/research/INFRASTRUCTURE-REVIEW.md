# DreamStream infrastructure review

**Reviewed:** 23 October 2026 (UTC). **Scope:** read-only infrastructure/reference research and architecture recommendations; no application implementation, deployment, remote writes, access grants or changes to existing services.

## 1. Conclusions and evidence boundary

- Reuse the **delivery pattern**, not the Certification Platform application architecture: reviewed PR → protected `main` → GitHub Actions ARM64 build/tests → private GHCR digests → single deployment-manifest update on `deploy` → Portainer polling. This is documented in Notion and implemented in the inspected current remote-main commit. [R2, N3]
- **Important reference drift:** the checked-out branch and September Notion application description are static/no-database references, but current remote `main` also defines an unauthenticated shared-progress backend with persistent JSON storage. Neither version is an appropriate multi-account DreamStream backend. Do not describe the entire current reference repository as stateless. Actual services presently running on the Pi were not inspected. [R1, R2, N1]
- The recorded target is a **Raspberry Pi 5, ARM64/aarch64, 8 GB RAM, USB SSD**. These are documented hardware facts, not a current capacity assessment. Current free RAM, CPU headroom, disk space, service inventory and Docker state remain unknown. [N1, N5]
- **Private HTTPS is a blocking deployment gate.** An `nginx-ssl-proxy` container and `cloudflared-tunnel` appear in historical infrastructure records, but no DreamStream private hostname, routing rule, trusted certificate, renewal arrangement or phone trust has been established. Do not assume a ready-to-use TLS route; do not adopt a public tunnel as a shortcut. [N5; assessment]
- Architecture work can proceed with these explicit gates. Deployment/Android-installability readiness cannot be claimed until an authorized operator confirms the private HTTPS route, host capacity, dedicated persistent storage and bootstrap permissions. No permission expansion has been requested.

### Evidence labels

**Repository-verified** means bytes read from a specific existing Git object. **Remote-ref-verified** means a read-only `git ls-remote` result, not a deployed container. **Documented** means a fresh Notion GET of a record that can itself be historical. **Worker-verified** concerns this Docker worker only. **Recommendation/gate** is proposed work, not existing infrastructure or a passed test.

Fresh Notion retrieval began at **2026-10-23T15:11:50.980871+00:00**, using the existing `NOTION_API_KEY` environment variable and GET requests with `Notion-Version: 2026-03-11`. No credentials from page contents were used. Configuration code blocks and credential-bearing lines were excluded from displayed research output; no raw page export or secret snapshot was written to this project. Secret-bearing configuration and subordinate installation/configuration pages were not inspected for credentials.

## 2. Exact source inventory

### Git reference repository

Repository: `/workspace/projects/certification-learning-platform`. No checkout, fetch, edits, builds, tests, service commands or deployment mutations were performed there. Initial and final `git status --short` were empty. All source reads used existing tracked objects with `git show`.

| Ref / evidence | Exact commit | Interpretation |
|---|---|---|
| R1: checked-out `ci/secure-static-deployment` / HEAD | `d5f89c04b75cfe35e38bcc121b9bdb317e8df79a` | September proposal, not current main; commit timestamp `2026-09-23T21:16:41Z`. |
| R2: cached `refs/remotes/origin/main` | `e901ee5b485493bc5e2f04fdfe9e2998a2da7a06` | Matched the remote `refs/heads/main` returned by `git ls-remote` during this review; commit timestamp `2026-10-10T23:42:30+02:00`. |
| R3: cached `refs/remotes/origin/deploy` | `841677fc8744fa145158b3b7c3032ffe256d59a1` | Stale cached deployment ref; commit timestamp `2026-09-26T05:21:14Z`; app-only manifest. Not a live deployment claim. |
| R4: remote `refs/heads/deploy` | `2a8474996fbc59dc43a851d6e5912b63f6c89c52` | Ref verified by read-only `git ls-remote`; commit object not available locally. Its manifest content was not retrieved, and the reference checkout was not fetched or altered. |

**Exact inspected paths at R1**, relative to the repository root:

- `AGENTS.md`, `README.md`, `package.json`, `.dockerignore`
- `.github/workflows/container.yaml`
- `compose.yaml`, `compose.production.yaml`
- `docker/Dockerfile`, `docker/nginx.conf`
- `docs/deployment.md`, `docs/setup.md`, `docs/architecture.md`, `docs/tutor-backend.md`

**Exact inspected paths at R2**:

- `AGENTS.md`, `.dockerignore`, `.github/workflows/container.yaml`, `compose.yaml`
- `docker/Dockerfile`, `docker/nginx.conf`, `docker/sync.Dockerfile`
- `docs/deployment.md`, `ops/compose.production.yaml`
- `scripts/update-deployment-compose.js`, `scripts/update-deployment-compose.test.js`, `scripts/container-workflow.test.js`
- `sync-server/index.js`, `sync-server/app.js`, `sync-server/store.js`, `sync-server/package.json`

**Exact inspected path at R3:** `ops/compose.production.yaml`.

A lookup of `sync-server/storage.js` at R2 returned absent; the real implementation is `sync-server/store.js`. No claims rely on the absent path. The single tracked workflow at each inspected ref was read in full.

**DreamStream local inputs:** `/workspace/projects/dream-stream-list/docs/SPECIFICATION.md` (version 1.2, infrastructure, security, offline/sync, performance and decision-register sections) and `/workspace/projects/dream-stream-list/docs/NOTION.md`. The DreamStream directory is not currently a Git repository, so no DreamStream source commit can be attributed. No application or mock files were modified.

### Fresh Notion references

Page content was read fresh; `last_edited_time` below is the page's own recorded edit time, not verification that its infrastructure is still current.

| Label | Page | Exact page ID | Last edited (UTC) | Retrieval completeness |
|---|---|---|---|---|
| N1 | Certification Learning Platform | `3e47c7f1-3c37-8144-812e-fd526590076a` | `2026-09-23T22:27:00.000Z` | Complete Markdown, no unknown blocks |
| N2 | Administration | `3e47c7f1-3c37-81eb-a4bd-e3da38ac8e9e` | `2026-09-23T22:29:00.000Z` | Complete Markdown, no unknown blocks |
| N3 | Deployment & Updates | `3e47c7f1-3c37-81d9-ab63-f2e32cc16fa0` | `2026-09-25T10:47:00.000Z` | Complete Markdown, no unknown blocks |
| N4 | Raspi 5 overview | `2787c7f1-3c37-805b-9e6d-fe06cb8745bf` | `2026-09-23T20:51:00.000Z` | Complete Markdown; principally child-page links |
| N5 | Hermes infrastructure | `3d67c7f1-3c37-80fe-939e-ecbfbfdc9930` | `2026-09-23T20:51:00.000Z` | Complete Markdown; sensitive/configuration content excluded from research output |
| N6 | Dream Stream project root | `4027c7f1-3c37-81c3-87e2-e130be60f2a4` | `2026-10-23T14:02:00.000Z` | Complete Markdown, no unknown blocks |
| N7 | Portainer, linked from N4 | `2787c7f1-3c37-8051-9fec-ee0a00b27063` | `2025-09-25T10:58:00.000Z` | Complete Markdown; old operational reference |
| N8 | OS and packages, linked from N4 | `2787c7f1-3c37-801b-8f3a-ec8211f131dc` | `2025-10-29T15:58:00.000Z` | Complete Markdown; old backup/update reference |
| N9 | Pi-hole, linked from N4 | `2797c7f1-3c37-809e-8f78-d9edbbd5bba0` | `2026-01-14T21:48:00.000Z` | Partial: `truncated:true`; one unknown external-object block |

N9's unknown block is `2797c7f1-3c37-8087-899b-cec59a2797b6`, under block-list material. It was not expanded; this partial page cannot establish a complete DNS/TLS configuration. The DreamStream specification child page `4027c7f1-3c37-81a5-86f7-f92cb15dc793` was identified by N6 and the local Notion index, but not fetched in this review; the local specification was the detailed requirements input.

## 3. Sanitized factual inventory

### Host, resources and persistence

| Area | Evidence-backed fact | Limit / adaptation |
|---|---|---|
| CPU/platform | Raspberry Pi 5, ARM64/aarch64 documented; image target `linux/arm64`. [N1, N5, R2] | Actual host CPU load, clock, throttling and spare CPU were not measured. Worker architecture is not proof of host headroom. |
| RAM | 8 GB installed documented. N5 records controller limits of 2 GB / 2 CPUs and worker requests of 3,072 MB / 2 CPUs. [N5] | Historical configured limits are not current consumption or reservations; do not subtract them to claim free capacity. Immich, Pi-hole and other workloads share the host. |
| SSD | 128 GB USB SSD, ext4 `/dev/sda1`, mounted `/mnt/usb1`, approximately 117 GB filesystem recorded. Docker data root documented as `/mnt/usb1/docker`. [N5] | No current mount, capacity, ownership or volume inspection. Historical 75 GB SSD free and 6.5 GB SD free were explicitly old snapshots, not available capacity today. |
| Worker | `uname -m` returned `aarch64`; cwd was `/workspace/projects`; `/var/run/docker.sock` was absent. [worker observation] | No Docker daemon connection attempted. Absence at that path does not prove every possible remote Docker endpoint is unavailable. This is not the live Pi host shell. |
| Existing data | `/mnt/usb1/postgres` is documented as Immich's existing database; Docker-managed volumes are documented under the SSD-backed Docker data root. [N5] | Never attach DreamStream to Immich's database directory or reuse an existing service volume. No new DreamStream data path exists by implication. |
| Project persistence | Host `/mnt/usb1/hermes/projects` is documented as the worker's `/workspace/projects` mount. [N5] | A project working directory is not a suitable application database volume or backup destination by default. |
| Boot safety | N5 describes a Docker systemd mount dependency for SSD storage as requiring confirmation. [N5] | Operator must confirm SSD mount ordering before relying on unattended restart; otherwise data may be written to the wrong filesystem. |

### Existing application and network exposure

- N1/N2 document `certification-learning-platform`, service `app`, private GHCR, UID/GID `101:101`, and **LAN-bound HTTP** `192.168.1.40:8088 → container 8080`. This is not documented public-Internet exposure. R2 uses that exact host-IP binding. [N1, N2, R2]
- R1's proposed `127.0.0.1:8080:8080` production binding and R1's development `8080:80` mapping are not the documented active production arrangement. The development mapping is stale relative to the Dockerfile's 8080 listener. Prefer R2 for architecture reference; do not execute the older example. [R1, R2]
- The app runtime is unprivileged nginx with a read-only root, all capabilities dropped, `no-new-privileges`, bounded `/tmp` tmpfs, restart policy and resource/PID limits. R2 also limits JSON logs. Its app allocation is 0.50 CPU, 128 MiB and 64 PIDs; those are static-site settings, not a DreamStream sizing result. [R2]
- N1 says no server-side database and browser-local progress. R2 now defines `sync`, Node on container port 5180, same-origin `/api/` proxying and a `sync-data:/data` named volume. The sync service has no separately published host port; its settings are UID/GID `1000:1000`, 0.25 CPU, 128 MiB and 64 PIDs. The data is one global `/data/state.json` document, not a relational database or per-user store. [N1 versus R2]
- The R2 backend explicitly has **no authentication or user model**; all clients share one document, and its delete route wipes that document. Never reuse this API, data model or whole-document last-write-wins synchronization for private DreamStream accounts. Private network reachability is not account authorization. [R2; assessment against STR-01, DER-01]
- R2 specifies `sync-data`; its exact Docker volume name, existence, mountpoint and whether it is deployed today were not verified. R3 was app-only, and the live remote deployment ref differs from R3. Do not present source-main intentions as live-state confirmation. [R2, R3, R4]
- N5 historically lists `nginx-ssl-proxy` and `cloudflared-tunnel` among recovered containers. Portainer's HTTPS administration URL is not evidence of a trusted application HTTPS origin. Pi-hole's existence is not proof of a DreamStream DNS record, VPN DNS resolution or certificate issuance. [N5, N7, N9; assessment]

### Build, release and administration model

R2 implements the following; workflow existence was inspected, but current workflow success, registry contents, branch-protection settings and Portainer polling configuration were not independently queried:

1. Validate source, formatting, tests and regenerated static data before building. ARM64 validation builds and smoke-tests app and sync images under hardened runtime flags. [R2]
2. Publish only on push to protected `main`; validation retains `contents: read`, while the publication job has `contents: write` and `packages: write`. Actions are pinned by full commit SHA. [R2]
3. Publish separate app/sync images to private GHCR with full-commit `sha-…` and moving `stable` tags. An overwrite guard checks commit tags; deployment uses digest references rather than relying on tag immutability. [R2]
4. Capture both published digests, validate their syntax, copy the reviewed `ops/compose.production.yaml`, replace exactly the expected image references using the tested helper, and commit only that path to `deploy`. The sync placeholder is acceptable in the source template only because it is replaced before the deployment commit. [R2]
5. Portainer polling of `deploy` is the documented deployment mechanism; normal user approval occurs by reviewing/merging the source PR, not by agent-triggered host deployment. No manual digest variable is required in the deployed manifest. [N3, R2]
6. N2/R2 recommend identifying containers by Compose project/service labels, then checking status, health, logs and digest. These administration procedures were read, not executed. [N2, R2]

**Bootstrap separation:** N3 documents read-only private Git access (repository-restricted fine-grained PAT with Contents read) separately from private GHCR pull access (classic PAT with `read:packages`). These describe existing reference requirements, not credentials granted to DreamStream. Prefer the already-approved mechanism where supported; never copy values from Notion or add credentials to source/Compose. An authorized operator must confirm package/repository entitlement, Portainer GitOps registration, protected-main rules and permission for the workflow bot to update only the intended deploy branch. Any unavailable permission is an escalation gate, not an automatic access request. [N3, R2]

## 4. Recommended DreamStream adaptation

These are architecture recommendations, not deployed components or final product selections.

1. **Separate stack and namespace.** Use a dedicated DreamStream repository, GHCR image(s), Portainer stack, internal network and volume(s). Keep Certification Platform, Immich, Pi-hole, Hermes and their existing ports/data unchanged. Do not reuse port 8088 or a reference data volume.
2. **One stable private HTTPS origin.** Serve the Angular PWA and its authenticated API under the same private origin. Prefer reuse of the operator's existing reverse proxy only after its routing, certificate trust, private access controls and renewal are confirmed. A containerized proxy needs a deliberately configured shared network or reachable upstream; host-loopback bindings are not automatically reachable from another container.
3. **Angular build is different.** Replace the reference's copy-prebuilt-vanilla-site assumptions with an Angular production build and deterministic lockfile install in CI. Serve compiled output only. Configure Angular route fallback deliberately while retaining 404s for missing JS/CSS/JSON assets; do not blindly copy nginx rules. Cache public shell assets separately from authenticated API traffic.
4. **Dedicated authenticated API and database.** Select a transaction-capable backend/database in the architecture decision, with per-account authorization, revocable sessions, secure password hashing, login throttling and non-secret logs. PostgreSQL is a candidate, not a pre-existing commitment or free-to-reuse Immich service. No database port should be published to the LAN. All relevant images/native dependencies must support `linux/arm64`.
5. **Durable local offline storage and explicit sync.** Persist the complete loaded stream plus durable outbox on each authenticated device; do not use service-worker asset caching or the reference's global document as a substitute. Separate text/status, existence and manual order operations, idempotency and server-arrival ordering. Preserve months-old pending changes and deletion information according to the specification. Design reconnect/re-authentication behavior without silently dropping data.
6. **Preserve hardening, adapt writable paths.** Keep non-root execution, read-only roots where supported, dropped capabilities, bounded tmpfs/logs and resource limits. Permit writes only to the dedicated data mounts required by the chosen database. Reference UID 101/1000 and 128 MiB limits must not be copied blindly into unrelated runtimes or database images.
7. **Persistent data on verified SSD-backed storage.** Prefer a new stack-scoped Docker named volume if the host data root and mount safety are confirmed; alternatively approve a new dedicated bind path with explicit ownership. Proposed paths are not existing facts. Never manually populate Docker's internal volume directories. Data must survive container replacement and image rollback, and migration behavior must be explicit.
8. **Retain digest GitOps, add database gates.** Publish/test every runtime image first, then update all image digests atomically in the deployment manifest. Human-reviewed merges remain the release gate; no CI SSH, host sockets or Portainer deployment webhooks. A failing health check must not be mistaken for an automatic rollback mechanism: document who notices and how recovery is approved.
9. **Backup/restore before production data.** Define database-consistent manual backup, collision-resistant filenames, protected storage outside the active volume and an explicitly approved destination. The existing NAS and historical backup paths are not automatically available to DreamStream. Test restoration in a separate stack, including users, streams, ordering and timestamps; retain existing backups without automatic cleanup. Container/image rollback alone does not undo schema or data changes.

Relevant requirements: `DATA-01`, `OFF-01`–`OFF-04`, `SYNC-01`–`SYNC-03`, `CON-01`–`CON-05`, `AUTH-01`–`AUTH-06`, `DER-01`–`DER-04`, `OPS-01`–`OPS-03`, `CAP-01`, `UI-05`, `OPEN-09` and `OPEN-10` in the local specification.

## 5. Private HTTPS / Android PWA gate

A private HTTP URL on the Pi is not the phone's loopback origin. The installable offline PWA target requires a valid secure origin trusted by the phone, an appropriate web manifest and working service-worker/offline behavior. Do not equate a home-screen shortcut with successful PWA installation. MDN documents HTTPS/localhost installation requirements; Vivaldi's official Android help distinguishes Install from creating a shortcut. [W1, W2]

**Recommended decision order:**

- First, ask the authorized infrastructure owner to identify an already-operational private HTTPS hostname/proxy/certificate mechanism and confirm whether it resolves and is trusted on the Galaxy S25 through both LAN and the existing VPN.
- If a controlled domain and established DNS-based certificate process already exist, a privately routed application hostname with a trusted certificate is a candidate; do not assume domain ownership, DNS API rights or certificate automation.
- If an existing private CA is the established home-network practice, reuse only after explicit owner approval and demonstrated Android/Vivaldi trust; certificate warnings or browser security overrides are not acceptance.
- An existing VPN-managed trusted hostname/certificate arrangement is another candidate only if already available and approved. No VPN vendor or entitlement is established by this review.
- Never create a public tunnel, router forwarding, public application listener, new DNS permissions, new CA installation or VPN changes autonomously.

**Concrete escalation if reuse is not straightforward:**

> Deployment gate G1 is blocked: the records establish LAN HTTP, but not a trusted private HTTPS origin for DreamStream. Please have the existing infrastructure administrator identify an approved hostname, LAN/VPN DNS resolution, reverse-proxy owner/upstream route, certificate issuance/renewal method and certificate trust on the Galaxy S25. If none exists, select and separately authorize a private HTTPS solution; do not expose DreamStream publicly or grant new permissions as an implicit workaround. Architecture can continue with this gate open, but deployment and Android-installability acceptance remain blocked.

The later device acceptance must demonstrate actual **Install** in Vivaldi, standalone launch, `window.isSecureContext === true`, successful service-worker registration, offline cold reopen after prior synchronization and durable pending edits, then reconnect/sync over the intended LAN/VPN route. Test on **Galaxy S25 / Android 16 / Vivaldi / Gboard**, not just a mobile Chromium viewport. No such device test was performed here. [local specification AC-20, AC-29]

## 6. Gates before implementation/deployment readiness

| Gate | Required evidence / owner | Current state |
|---|---|---|
| G1 Private HTTPS | Infrastructure owner confirms stable hostname, private DNS on LAN/VPN, proxy route, trusted certificate and renewal; device validation later. | **Open; deployment-blocking.** Historical proxy name is insufficient. |
| G2 Host capacity | Authorized operator reports actual SSD mount/data root, free disk, RAM/CPU headroom and competing workload impact; architecture sets budgets and log/DB growth assumptions. | **Open.** No live host/port probing was done. |
| G3 Persistent storage | Approve separate volume/path, UID/GID, startup mount dependency and backup destination; later verify restart/container-replacement persistence. | **Open.** Existing paths must remain untouched. |
| G4 Bootstrap rights | Confirm repository/package access, protected-main checks, bot deploy-branch rights, Portainer stack Git read/polling and registry read without broadening access. | **Open.** Reference grants do not imply DreamStream grants. |
| G5 Architecture correctness | Decide API/database/local store/sync transport, durable operation processing, account isolation, sessions/reset and migrations against the specification. | **Architecture deliverable**, not authorization to implement. Reference global JSON API is rejected. |
| G6 ARM64 runtime | Later CI builds and runs each exact ARM64 image with intended restrictions, writable paths, health/readiness and bounded resources. | **Not run.** Reference workflow inspection is not DreamStream CI evidence. |
| G7 Stateful release/rollback | Version compatibility, explicit migration failure handling, previous immutable digests and tested restore strategy. | **Open.** Portainer polling and image rollback alone are insufficient. |
| G8 Backup/restore | Execute non-overwriting manual backup and isolated restore; verify account/stream data and record procedure in DreamStream's own documentation. | **Not run**; required by OPS-03 / AC-32. |
| G9 Real acceptance | Five active devices / ten accounts planning load, five-second visible sync, 10,000-entry search target, phone installation/offline/Gboard tests. | **Not run**; specifications are targets, not results. |

## 7. Research limitations and verification

- Notion's six explicitly requested pages were retrieved completely (`truncated:false`, no unknown blocks); auxiliary Pi-hole material was partial. Secret/configuration content was not copied to this document.
- Current remote-main hash was confirmed and its existing local object inspected without changing the reference repository. Current remote-deploy hash was confirmed, but cached deploy content was older; deployed digest, current stack contents, registry pulls and workflow runs remain unverified.
- No SSH, dashboard access, LAN port probe, Docker daemon call, registry mutation, Notion write, Git push, service restart or new permission request occurred.
- No current claim about host free capacity, DNS/TLS readiness, active database volumes or backup success is made. Historical Docker versions and recorded service recovery are not treated as fresh live observations.
- The web extraction helper was unavailable in this runtime; direct read-only HTTPS retrieval verified W1 and W3. W2 was obtained from the official help page's indexed content; direct retrieval was blocked (HTTP 403), so it is procedural reference, not device evidence.
- The citation skill's ledger helper was not present at its reported filesystem path in the Docker worker; this report uses the explicit source labels, exact Git objects/paths and Notion IDs above instead. No credentials or raw Notion snapshots were persisted to work around that limitation.

### External technical references

- **W1 — MDN, Making PWAs installable**, retrieved 23 October 2026: `https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable`. HTTPS/local-development origin and manifest requirements; installation and offline support are distinct concerns.
- **W2 — Vivaldi official help, Progressive Web Apps on Android**, indexed official-page content retrieved 23 October 2026: `https://help.vivaldi.com/android/android-tools/progressive-web-apps-on-android`. Installation flow: Vivaldi menu → Add Page To → Home screen → Install; unsupported sites instead offer a shortcut.
- **W3 — Notion official API, Retrieve a page as markdown**, retrieved 23 October 2026: `https://developers.notion.com/reference/retrieve-page-markdown`. Confirms GET Markdown retrieval, version `2026-03-11`, truncation/unknown-block fields.

**Deliverable boundary:** this review creates only `docs/research/INFRASTRUCTURE-REVIEW.md` in DreamStream. It does not settle all architectural product choices, publish documentation remotely, or authorize app/service implementation or deployment.
