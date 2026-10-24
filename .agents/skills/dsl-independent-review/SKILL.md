---
name: dsl-independent-review
description: Review Dream Stream diffs independently and precisely.
---

# Dream Stream Independent Review

Use this skill from a fresh context that did not author the same diff. Review specification fidelity before code quality and security; the reviewer reports evidence, not a ceremonial approval.

## When to Use

- Review an issue-sized implementation, test change, skill change, or release-facing configuration after the author handoff.
- Re-review one targeted correction round against the actual updated diff.
- Do not use for self-review: an author must not claim an independent review of the same diff.

## Procedure

1. Start with fresh context and read the issue including comments, `AGENTS.md`, relevant ACs, architecture instructions, ADRs, and the author handoff. Completion: list the intended scope and non-goals before interpreting the diff.
2. Inspect the actual diff and changed tests; do not approve based on a summary, branch name, prior review, CI badge, or a presumed agent sandbox.
3. Review specification fidelity first: contracts, invariants, local persistence, error behavior, UI semantics, and evidence limits. Then review quality and safety: strict types, test specificity, secrets, scope drift, external writes, and unsafe infrastructure assumptions.
4. Re-run the relevant existing checks independently. For project-skill changes run `npm run check:baseline` and `npm run check:upstream`; use other commands only when the changed boundary requires them. Record actual outcomes and limitations.
5. Return exactly `pass` or `request_changes`. A `pass` identifies the reviewed commit/diff scope and tests actually run; `request_changes` gives severity, file/line or focused location, reproduction/evidence, required correction, and whether it blocks integration.
6. Allow at most two focused correction rounds. After each, inspect the actual updated diff and re-run the affected checks. Escalate unresolved architectural, hardware, authorization, or scope conflicts to Nils instead of widening the patch.
7. Confirm the DoD learning review occurred: meaningful reusable procedure/pitfall belongs in the relevant SKILL.md, durable project-wide guidance in `AGENTS.md`; otherwise the handoff says no new reusable learnings. Do not demand meaningless edits.

## Pitfalls

- A passing test written by the author does not establish independent review without a separately performed review and command result.
- Mock, CI, Emulation, local Chromium, and a real Galaxy S25 demonstrate different boundaries; do not upgrade one into another.
- A reviewer role or read-only prompt is not a hard sandbox. Do not perform source edits, merge, deploy, close an issue, or change external services from review.
- Do not convert a non-blocking idea into unapproved scope.

## Verification

- The reviewer used fresh context, inspected the actual diff, and recorded the exact checks run.
- The result is `pass` or `request_changes`, not an ambiguous self-approval.
- Any claimed real device, private-network, ARM64, backup, or restore evidence is traceable to an actual stated execution; missing evidence remains a gate.
- The review report distinguishes blockers from non-blocking notes and leaves integration to the authorized orchestrator.
