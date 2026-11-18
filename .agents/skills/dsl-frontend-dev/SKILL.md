---
name: dsl-frontend-dev
description: Develop Dream Stream's Angular frontend safely.
---

# Dream Stream Frontend

## When to Use

Use for Angular/UI, focus, touch, search, account lifecycle and visible save state. Load the official [Angular developer skill](../angular-developer/SKILL.md), [new-app skill](../angular-new-app/SKILL.md) only for authorized scaffolding. Preserve upstream versions/license/[provenance](../../upstream/angular-skills/PROVENANCE.md).

## Procedure

1. Read the task brief and affected [V1 criteria](../../../docs/V1-SCOPE.md), not the complete historical specification. Keep standalone components, display and API/state logic separate; consume shared contracts.
2. V1 saves only after server confirmation. Show pending/offline/unknown/rejected states; preserve unconfirmed input visibly. No IndexedDB/Dexie outbox, automatic replay or conflict engine in V1, except what [ADR-24](../../../docs/adr/ADR-24-minimal-offline-outbox.md) allows: per-account read cache (phase 1) and the small create/check queue (phase 2). Never store passwords/session tokens in browser storage.
3. Reconcile unknown outcomes safely before another colliding mutation; reject stale writes + reload, no merge. Fence stale account/session responses. Offline local lock is not confirmed server logout.
4. Preserve Mock V3 basic controls: composer/edit/details, checkbox/headings, selection/long-press, single/multi drag, trash, five-second online Undo, scroll/focus and search navigation. No filtered-list substitute or HTML injection. Do not silently cut functions to simplify architecture.
5. Run focused component/browser tests for changed behavior; risk-based RED first for lifecycle/races, no forced RED for trivial wiring. Use the real `npm run test:web`, `npm run test:e2e`, `npm run build:web` commands as applicable; final `npm run check` once per final code block.
6. Real Galaxy S25 / Vivaldi / Gboard smoke remains a V1 gate. Emulation is not a real-phone proof; distinguish Mock, unit, browser and actual-device results.

## Pitfalls

Angular `(animate.leave)`/`(animate.enter)` callbacks never run in the jsdom unit tests (no `getAnimations`, TestBed disables animations) and may run after `afterRenderEffect` has recorded the new state: keep the animation logic in a plain helper tested directly, decide against the state before the render, and prove the real animation in Playwright (record classes with a MutationObserver, no sleeps). Late callbacks must not refill another account or overwrite a newer view. Enter callbacks run in an `afterNextRender` queue after `afterRenderEffect`, so a FLIP "Last" measured there sees entering rows at full height: do not FLIP rows an expand animation already pushes, and drop transient layout (e.g. drop-indicator borders) before measuring "First". Record WAAPI glides in Playwright by wrapping `Element.prototype.animate` in `addInitScript`, with their offsets, and compare them to on-screen row boxes. Measure FLIP boxes in viewport coordinates and skip scroll-anchor corrections and bottom-follow (including its deferred frame) on the render of a pure local reorder (same rows): the anchor row may be the swapped neighbour, and a later scroll lands in the glide. If the reload also brings rows from elsewhere, anchor on an untouched row; drop the exception when the reload fails. Online Undo still needs stale-write/reconciliation tests. Later offline architecture ([ADR-07](../../../docs/adr/ADR-07-durable-local-intents.md), [ADR-11](../../../docs/adr/ADR-11-worker-search-variable-viewport.md)) is reference only, not a V1 implementation requirement.

Follow the [feature-list maintenance policy](../../../docs/FEATURE-LIST.md): report requirement intake, work start, integration and acceptance facts to the authorized orchestrator for MCP update and exact read-back. Distinguish integrated/phone acceptance pending from accepted, and paused full-version backlog from active development. Hourly reconciliation is a backup, never a replacement for transition updates. No external writes by leaf agents.

Keep lazy display separate from offline installation: an image behind a conditional DOM node avoids initial rendering/JS embedding, but a first-ever offline opening requires the service worker to prefetch that independent asset. Document the network/cache tradeoff and test a completed installation followed by offline reload before the first opening, not only a previously warmed image cache.

Floating visual companions must measure the visible intersection of their scroll frame, every clipping ancestor (including independently scrolling `main`) and `visualViewport`, not only `window.innerHeight`. Observe list size after rendering (also during row collapse/expand), batch scroll reads in animation frames, and clean up observers/listeners plus any source-only visual hiding on destruction. Keep the flat interactive source accessible; a companion is inert, hidden from assistive technology and pointer-transparent. Regress reverse section transitions and actual touch passthrough in the built browser. Geometry tests of original heading chips must explicitly scroll the source below the floating threshold, before and after selection changes, rather than assume every in-DOM chip remains visually present.

## Verification

Record actual focused checks and final block gate, with UX/error cases and evidence limits. Documentation-only work is structural, not a product build. Add reusable Learnings only if meaningful; leave upstream Angular files unchanged. [Workflow](../../../docs/WORKTREE-REVIEW-CONVENTIONS.md).
