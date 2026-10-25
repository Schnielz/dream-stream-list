# Worktree and Independent Review Conventions

## Worktree convention

- **one issue, one branch/worktree:** use one isolated worktree and one responsible implementer per issue. Do not share it for concurrent implementation; preserve unrelated changes.
- **Model selection:** a task classified `pure-implementation` with no research or planning requirement uses `gpt-terra` (GPT Terra). Research, architecture/product planning, and independent review are `orchestrator-selected`; they must not be marked as Terra-required.
- Record the base, changed paths, actual commands/results, and limits in the handoff. Leaf agents do not push, merge, close issues, deploy, alter rights, or change runtime/trust settings.
- Definition of Ready requires bounded scope, explicit non-goals, dependencies and authorizations, linked instructions/ADRs, and existing checks. Definition of Done requires verified criteria, evidence, review outcome, diff scope, limits, and a Learnings decision.

## Two-stage independent review

1. **specification fidelity:** a fresh reviewer checks the actual diff against the issue, acceptance criteria, instructions, and affected ADRs. Missing or unverifiable evidence yields `request_changes`.
2. **quality and safety:** the reviewer independently checks changed tests, references, scope, secrets, prohibited external actions, and relevant existing commands. The verdict is `pass` or `request_changes`.

A correction is limited to the reported finding and receives review of the updated actual diff. At most six correction rounds/attempts are allowed; unresolved architecture, authorization, hardware, or scope conflicts escalate to the authorized owner. These conventions document a local workflow only; they do not configure branch protection, permissions, CI deployment, or automatic integration.
