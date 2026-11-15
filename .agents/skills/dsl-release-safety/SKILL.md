---
name: dsl-release-safety
description: Gate Dream Stream releases without unsafe operations.
---

# Release safety

## When to Use

Use for private HTTPS, persistence, Backup, Restore, target runtime and release decisions. This skill grants no deployment, DNS, host, registry or additional permissions.

## Procedure

1. Read the short brief and [V1-AC-08/09](../../../docs/V1-SCOPE.md). List actual target, existing approval and unproven gates; not the complete historical 42-AC matrix.
2. Require a reproducible identified build and persistent SQLite path across restarts. On an ARM64 target, prove the actual runtime; if using container images retain the tested digest. No automatic full GitOps pipeline prerequisite for V1.
3. Verify private HTTPS, no public Cloudflare fallback. Before any DNS/proxy/host/certificate/registry change confirm concrete target and approval; ask Nils for new rights, hardware limits or substantial edge complexity.
4. Prove a consistent WAL-aware Backup and an isolated Restore, with account separation and stale-client protection after restore. An image rollback is not a data rollback. No unconfirmed client-intent recovery promise in V1; full replay/epoch recovery remains later.
5. Provide short tested start/stop, backup/restore and rollback-limit instructions plus real-phone smoke. Code checks (`npm run check`) are not operational evidence; docs-only work uses structural checks.
6. After any authorized external write, exact read-back of the target. Never infer new permissions, auto-publish/integrate or change global runtime/trust settings. Handoff passed/open gates, actual evidence and owner briefly.

## Pitfalls

No raw live SQLite copy without consistency, no zero-RPO promise or automatic rollback claim. Never log credentials, cookies or private data. Non-target CI is not ARM64 proof; source checks are not a deployment proof. V1 minimum operations are required, not optional polish.

Follow the [feature-list maintenance policy](../../../docs/FEATURE-LIST.md): report requirement intake, work start, integration and acceptance facts to the authorized orchestrator for MCP update and exact read-back. Distinguish integrated/phone acceptance pending from accepted, and paused full-version backlog from active development. Hourly reconciliation is a backup, never a replacement for transition updates. No external writes by leaf agents.

## Verification

Separate private HTTPS, persisted restart, Backup, Restore, account separation and real-device evidence. Missing evidence remains a gate. No wider rights or full-version acceptance claimed; reusable Learnings only when meaningful. [Current workflow](../../../docs/WORKTREE-REVIEW-CONVENTIONS.md).
