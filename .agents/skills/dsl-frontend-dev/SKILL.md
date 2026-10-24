---
name: dsl-frontend-dev
description: Develop Dream Stream's Angular offline frontend safely.
---

# Dream Stream Frontend Development

Use this project skill for Dream Stream-specific browser behavior. It complements, rather than repeats, the vendored official [Angular developer skill](../angular-developer/SKILL.md) and [Angular new-app skill](../angular-new-app/SKILL.md); preserve their Angular-version binding, license, hashes, and [provenance](../../upstream/angular-skills/PROVENANCE.md). Do not modify those upstream files for project notes.

## When to Use

- Implement or change `apps/web`, browser persistence, UI state, touch, keyboard, focus, search, or browser evidence.
- Evaluate local persistence, offline behavior, lifecycle, or visible sync state.
- Do not use for a new Angular scaffold unless the task explicitly authorizes it; then load `angular-new-app` in addition.
- Do not use a mock, CI, or desktop browser run as evidence of a completed device, private-network, PWA, or production acceptance.

## Procedure

1. Read the issue, `AGENTS.md`, the relevant specification ACs, and [ADR-07](../../../docs/adr/ADR-07-durable-local-intents.md) plus [ADR-11](../../../docs/adr/ADR-11-worker-search-variable-viewport.md). For lifecycle or sync work, also read [the sync protocol](../../../docs/SYNC-PROTOCOL.md). Completion: state the affected invariant and exact acceptance boundary before editing.
2. Load `angular-developer` first. Follow its referenced guidance for Angular-specific design and testing; keep project decisions here: standalone components; LocalStore, projection, and SyncCoordinator remain separate; consume shared contracts rather than browser DTO copies.
3. Persist server basis, local intents, held Undo data, and one immutable outbound envelope by account partition in IndexedDB via Dexie. Commit the local transaction before showing “locally saved”; quota/write failures remain visible. Never store passwords or session tokens in IndexedDB or localStorage.
4. Preserve queue and projection rules: a pull/snapshot does not erase pending intents; stale callbacks cannot regress account generation, epoch, cursor, or a newer envelope; held deletes do not block unrelated edits. Treat text plus checkbox as one content state, existence and order separately.
5. Keep UI behavior faithful to the specification and Mock V3 only as a visual reference. Test inline edit, focus/keyboard paths, touch/drag separation, safe text highlighting without HTML injection, variable-height rendering, and account partition boundaries as applicable. Completion: changed behavior has a focused test and failure case.
6. Run only relevant existing commands: `npm run test:web`, `npm run build:web`, and, when browser behavior changed, `npm run test:e2e`. Record the actual command, result, environment, and what it proves.
7. Label evidence accurately: a Mock proves only its local demo; jsdom/unit tests prove controlled code paths; Chromium/mobile viewport Emulation is not a real-phone proof; CI is not a private-network, ARM64, or device result. Galaxy S25 with Android 16, Vivaldi, and Gboard remains a real-device gate when the AC requires it.
8. Before handoff, check whether a reusable frontend pitfall or procedure was learned. Update this SKILL.md when meaningful; update `AGENTS.md` only for a lasting project-wide rule. Otherwise say that no new reusable learnings arose.

## Pitfalls

- Do not claim an IndexedDB mock verifies a real browser transaction, quota behavior, restart, or tab coordination.
- Do not replace the Galaxy S25 search, installability, Gboard, touch, offline, or performance gate with Emulation.
- Do not shorten long entries, reintroduce a filtered search list, or use a whole-stream local overwrite to hide performance or sync failures.
- Service-worker shell caching is not private API caching and is not a substitute for durable IndexedDB data.

## Verification

- The applicable focused test is green after a previously observed failure where code behavior changed.
- `npm run test:web` and `npm run build:web` pass when the frontend scope requires them; browser changes additionally use the actual `npm run test:e2e` result.
- Handoff identifies Mock, unit, Emulation, CI, browser, and real-phone evidence separately, with remaining device gates stated plainly.
- The diff contains no upstream Angular skill change, secret, token, or unapproved infrastructure action.
