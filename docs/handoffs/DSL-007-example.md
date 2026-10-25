# DSL-007 – Example handoff (template, not an execution record)

This is a complete shape for a handoff. Placeholder fields must be replaced only with observed evidence; it claims no commands, CI, review, or external write occurred.

## Scope and references

- Issue / acceptance criteria:
- Relevant instructions and ADRs:
- Model selection: `pure-implementation` with no research/planning uses `gpt-terra`; research, architecture/product planning, and independent review are `orchestrator-selected`.
- Non-goals: no merge, push, deployment, rights, branch-protection, runtime, or trust change.

## Diff scope

- Changed files:
- Explicitly unchanged files:

## RED/GREEN and checks

| Evidence            | Actual command | Exit/result          | What it proves |
| ------------------- | -------------- | -------------------- | -------------- |
| RED (if applicable) | `<command>`    | `<observed failure>` | `<rule>`       |
| GREEN               | `<command>`    | `<observed result>`  | `<rule>`       |
| Independent check   | `<command>`    | `<observed result>`  | `<boundary>`   |

## Two-stage independent review

### Stage 1 — specification fidelity

- Verdict: `request_changes`
- Severity/location/evidence: `<specific finding>`
- Required correction and integration impact: `<correction>`

### Stage 2 — quality and safety

- Verdict after correction: `pass` or `request_changes`
- Fresh reviewer context, actual diff, commands, blockers, and non-blocking notes: `<evidence>`

## Learnings

- `<meaningful reusable learning and target SKILL.md/AGENTS.md>`; or: no new reusable learnings, because `<reason>`.

## Limits and authorization boundary

- Limits: `<unverified device, CI, infrastructure, or other evidence boundary>`.
- External writes: no external write by the leaf agent. The authorized orchestrator alone may integrate after exact read-back.
