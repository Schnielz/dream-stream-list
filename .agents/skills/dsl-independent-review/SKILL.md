---
name: dsl-independent-review
description: Review Dream Stream diffs independently and precisely.
---

# Independent block review

## When to Use

One independent reviewer per vertical block/PR, including rule/architecture changes; pure status documents need no review. Use fresh context: an author must not claim an independent review of the same diff.

## Procedure

1. Read the short handoff, actual diff, affected V1 criteria/contracts and only relevant ADR sections. Do not load the complete historical backlog by default.
2. In one review, check scope/specification fidelity then quality and safety: authorization, stale-write/reconciliation paths, test specificity, strict types, secrets, changed references and permissions. No second reviewer or separate ceremony required.
3. Independently run focused relevant checks. For rule/assets changes use `npm run check:baseline` and `npm run check:upstream`; do not routinely duplicate the author's entire final code-block suite. Missing reliable evidence stays a blocker.
4. Return `pass` or `request_changes` with diff identity, actual checks, concise findings and limits. Findings name severity, location, evidence and required correction. Inspect updated diff after fixes; at most six correction rounds/attempts, then escalate unresolved scope/architecture/rights/hardware questions.
5. Check the conditional Learnings decision; no meaningless edits required. Leave integration/external writes to the authorized orchestrator, do not edit the reviewed diff.

## Pitfalls

Self-check is not independent review. Mock/CI/Emulation is not a real-device or private HTTPS/Backup/Restore proof. Do not turn a suggestion into new scope or apply all 42 historical ACs to V1. A reviewer prompt is not a sandbox.

Follow the [feature-list maintenance policy](../../../docs/FEATURE-LIST.md): report requirement intake, work start, integration and acceptance facts to the authorized orchestrator for MCP update and exact read-back. Distinguish integrated/phone acceptance pending from accepted, and paused full-version backlog from active development. Hourly reconciliation is a backup, never a replacement for transition updates. No external writes by leaf agents.

## Verification

One fresh-context verdict on the actual diff, independently run relevant checks, blockers separate from notes, no claimed unexecuted product evidence. [Current workflow](../../../docs/WORKTREE-REVIEW-CONVENTIONS.md).
