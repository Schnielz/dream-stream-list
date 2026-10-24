---
name: dsl-release-safety
description: Gate Dream Stream releases without unsafe operations.
---

# Dream Stream Release Safety

Use this skill for release, deployment, backup, restore, private-origin, or infrastructure-adjacent decisions. It defines gates and evidence boundaries; it does not authorize deployment, DNS changes, host access, merges, or publication.

## When to Use

- Prepare or review an ARM64 image, delivery manifest, private HTTPS origin, persistence, migration, Backup, Restore, or release handoff.
- Assess whether a CI or infrastructure result is sufficient to advance a release gate.
- Do not use this skill to make external changes without explicit authorization and an approved target-specific procedure.

## Procedure

1. Read the issue, `AGENTS.md`, [ADR-10](../../../docs/adr/ADR-10-private-https-origin.md), [ADR-13](../../../docs/adr/ADR-13-arm64-digest-gitops.md), [ADR-14](../../../docs/adr/ADR-14-manual-backup-restore-epoch.md), and the affected specification ACs. Completion: list every applicable gate and whether it is planned, executed, passed, or blocked.
2. Require a reproducible build and exact ARM64 image identity. A mutable tag is insufficient: retain the tested digest, verify native dependencies and hardened runtime on the real target path, and keep validation separate from publication.
3. Keep the origin private: no public Cloudflare route, public port exposure, or browser-SSID substitute. Before any DNS, certificate, proxy, host, registry, Portainer, or permission action, confirm the concrete target and authorization. If a new right, difficult hardware condition, or substantial edge-case complexity is needed, involve Nils.
4. Gate persistence and schema changes: confirm the own persistent volume/storage path, migration order, health semantics, and rollback limits. An old image digest is not a data rollback.
5. Gate Backup and Restore independently. A Backup must be consistent and non-overwriting; Restore must run in an isolated test stack, include replay metadata, assign a new sync epoch before service, and preserve unconfirmed client intents. A written command is not a passed Restore.
6. Use only actual repository checks that exist for source validation, such as `npm run check`, `npm run check:baseline`, and `npm run check:upstream`, when their scope applies. Report the command result without treating it as a deployment, private HTTPS, host, ARM64, Backup, or Restore proof.
7. After an authorized external write, perform an exact read-back of the target state. Do not auto-merge, auto-publish, auto-deploy, bypass branch protection, or infer host state from repository permissions.
8. Before handoff, capture passed gates, blocked gates, evidence source, and remaining operational owner. Review recurring release-safety learnings: update this skill if meaningful and `AGENTS.md` only for lasting project-wide guidance; otherwise state no new reusable learnings.

## Pitfalls

- CI on a non-target runner is not an ARM64 runtime result; an emulated container is not an exact hardware acceptance unless the gate explicitly accepts it.
- A private repository, a GHCR digest, or a Portainer manifest is not proof of a private HTTPS origin or a live deployment.
- Do not copy a live SQLite file without WAL-aware consistency, promise zero RPO, or claim automatic rollback from a healthcheck.
- Do not log secrets, cookies, passwords, entry text, DNS credentials, or backup contents.

## Verification

- Every release gate is explicitly marked passed, blocked, or unexecuted with supporting command/output or exact read-back.
- ARM64, private HTTPS, Backup, and Restore have separate evidence; source checks alone are not a deployment proof.
- The handoff names authorization boundaries and unresolved DNS/host/registry/Portainer work instead of performing it.
- No merge, deployment, infrastructure modification, or global Hermes/runner trust change is claimed by this skill.
