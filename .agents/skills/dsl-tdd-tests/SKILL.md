---
name: dsl-tdd-tests
description: Run Dream Stream changes through evidence-based TDD.
---

# Dream Stream Test-Driven Development

Use a small RED → GREEN → REFACTOR loop for behavior changes. This skill applies project invariants and existing commands; it does not turn configuration-only work into fabricated product RED/GREEN evidence.

## When to Use

- Add or repair behavior in contracts, API, frontend, synchronization, persistence, or browser paths.
- Add structural tests for documentation or skill rules when the deliverable is documentation or agent assets.
- Do not use a passing empty suite, a mock-only path, or a planned command as product evidence.

## Procedure

1. Read the issue, ACs, `AGENTS.md`, and affected contracts/ADRs. Define one observable rule and the smallest boundary that can expose it. Completion: the expected success and failure are written in the test name or structural assertion.
2. Write the narrow regression or acceptance-facing test before implementation. Run the actual relevant command and inspect the failure. RED must be observed: record whether it is an assertion failure, compile failure, missing implementation, or structural failure.
3. Make the minimal implementation that satisfies the rule. Run the same command for GREEN; do not broaden the change merely to make a suite pass.
4. Refactor only while tests remain green. Re-run the focused command after each meaningful refactor. Completion: the assertion remains specific enough to catch the original defect.
5. Choose the existing runner that matches the boundary: `npm run test:unit` for contracts/API smokes, `npm run test:web` for Angular/TestBed, `npm run test:e2e` for the production bundle in local Chromium, `npm run typecheck` for strict types, and `npm run lint` for lint. Use `npm run check:baseline` for structural project-rule work. Do not invent per-file runners or CI job names.
6. Add negative coverage for the relevant risk: rejected invalid input, failed persistence/queue path, stale response, forbidden operation, or broken reference. Controlled doubles are useful for deterministic transport/time, but do not replace the real boundary named by the AC.
7. Report commands and outcomes exactly. Do not invent RED, GREEN, CI, browser, network, ARM64, or telephone results. State when the task is documentation-only and RED/GREEN is not applicable.
8. Review learnings before handoff: keep a meaningful recurring test procedure or pitfall in the affected SKILL.md; place only durable project-wide guidance in `AGENTS.md`. Otherwise state that no new reusable learning was found.

## Pitfalls

- A suite-load failure is not an assertion RED; label it accurately.
- A mock validates the controlled seam, not IndexedDB, server, browser, real network, or device behavior.
- Do not use `--passWithNoTests`, remove an assertion, or weaken a boundary to manufacture GREEN.
- Avoid fixtures containing passwords, cookies, tokens, or real entry text.

## Verification

- RED and GREEN are both observed for behavior changes, with their actual command and result recorded.
- Structural/documentation work has a targeted structural or smoke test instead of an invented product RED.
- Relevant `npm run typecheck` and `npm run lint` results are reported when source changes require them.
- The final test change fails when its guarded rule is deliberately broken and passes after restoration, when such a probe is safe and within scope.
