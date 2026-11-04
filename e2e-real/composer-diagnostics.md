# Composer failure diagnostics (#113)

Real E2E failures retain a Playwright trace, uploaded by CI with `test-results/`.
For `interactions.spec.ts`, the trace contains a `composer-events` attachment:
a bounded timeline of composer input, keyboard, click and DOM mutations, with
`isTrusted`, timestamps, textarea value, and disabled controls. These tests use
synthetic data; traces can contain full input text and other test data.
Treat artifacts as sensitive: they may include synthetic credentials and other
inputs from Playwright traces, not just the composer timeline. Restrict access,
avoid sharing them publicly, and follow the configured 14-day CI retention.

CI runs the real E2E suite with an Angular development build so the timeline can
capture draft, saving, uncertain, needsReview, ready and composer type. To run
the same diagnostic configuration locally, use:

```sh
COMPOSER_DIAGNOSTIC_DEV_BUILD=1 sh e2e-real/run.sh interactions.spec.ts
```

The default local real E2E command still uses a production build, where internal
state is unavailable. CI also retains the production real-E2E run after the
diagnostic run. The development build is unoptimized and not equivalent to production. Instrumentation
and build configuration can affect timing. A bounded sessionStorage timeline
survives same-tab, same-origin reloads; storage failures can lose earlier events.
Each event has a performance time origin to distinguish document timelines.
Snapshots are event/DOM-driven, not a complete log of every state transition.
A passing run does not establish the cause or fix the race. No x64 execution is
performed by this command unless the machine itself is x64.
