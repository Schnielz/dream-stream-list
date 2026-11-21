---
name: dsl-tdd-tests
description: Test Dream Stream changes according to risk.
---

# Risk-based tests

## When to Use

Use for code behavior or documentation/agent-rule validation. Never use empty suites, fabricated outputs or mock-only paths as product evidence.

## Procedure

1. Define the affected criterion and risk from the short task brief. Regressions first; for auth, persistence, revisions, unknown request outcomes and lifecycle races use RED → GREEN → REFACTOR with the failure actually observed.
2. Trivial wiring does not require an artificial RED; add appropriate coverage and explain the boundary briefly. Documentation-only work uses structural/link checks, not product TDD.
3. Run focused tests during work. Existing runners: `npm run test:unit` (contracts/API), `npm run test:web` (Angular), `npm run test:e2e` (browser). Derive narrower invocations from actual package scripts, not invented commands.
4. Run final `npm run check` once on the final code block; after later code fixes repeat affected tests and final gate. Strict `npm run typecheck`, `npm run lint`, build and real tests remain required, not individually repeated after every patch.
5. Doku-only: baseline/rules/assets, upstream hashes, appropriate formatting and `git diff --check`. Report actual commands, exit results and limits in a short handoff.

## Pitfalls

Do not invent RED/GREEN or device/CI results. A suite-load failure is not a behavioral assertion. Do not remove assertions or use empty-suite bypasses. Real SQLite/browser/device requirements are not satisfied by mocks. No secrets or real entry texts in fixtures.

Playwright: Für Touch-Gesten echte Touch-Events (z. B. Chromium-CDP `Input.dispatchTouchEvent`) mit `hasTouch`/`isMobile` verwenden, nicht nur `page.mouse`: Ein nach Long-press eingeblendeter Auswahlbalken kann den synthetischen Kompatibilitätsklick auf ein anderes Bedienelement umlenken. Den Zustand nach `touchEnd` und den nächsten normalen Tap prüfen; reine Maus-Long-press-Tests erkennen das nicht.

Playwright: `press()` returns before Angular renders, and `focus()` on a still disabled element fails silently. Before keyboard steps, wait for the target state (`toBeEnabled()`) and assert `toBeFocused()`; no retries or longer timeouts as a fix. The `webServer` serves `apps/web/dist` without building, so run `npm run build:web` before targeted `npx playwright test`. Deep worktree paths or a full `/tmp` need a short `TMPDIR` on the main disk. If port 4174 is taken (another worktree's server), run `npm run test:e2e:real` with `DREAM_STREAM_E2E_PORT=<free port>` instead of stopping foreign processes. The mock UI suite hard-codes port 4173; when it is taken, use an untracked local config that spreads `playwright.config.ts` and only replaces `use.baseURL` and the `webServer` command/URL port (`npx playwright test -c <override>`), never commit it.

Follow the [feature-list maintenance policy](../../../docs/FEATURE-LIST.md): report requirement intake, work start, integration and acceptance facts to the authorized orchestrator for MCP update and exact read-back. Distinguish integrated/phone acceptance pending from accepted, and paused full-version backlog from active development. Hourly reconciliation is a backup, never a replacement for transition updates. No external writes by leaf agents.

Playwright may omit a streamed Blob request body from `Request.postDataBuffer()` even though the real upload succeeds. To verify client resizing, observe the actual Blob passed to `window.fetch` in the test page and decode those bytes independently; do not infer client dimensions from a server response that also resizes, and do not synthesize an upload response as evidence.

## Verification

Risky behavior/regressions have observed RED/GREEN evidence; trivial wiring has fitting tests, documentation has structural evidence. Deliberately broken policy fixtures must fail. [Current workflow](../../../docs/WORKTREE-REVIEW-CONVENTIONS.md) governs final checks; reusable Learnings only when meaningful.
