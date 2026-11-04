import type { Page, TestInfo } from '@playwright/test';

const installedPages = new WeakSet<Page>();
// Test-only instrumentation. Angular's debug API exists only in development builds;
// production runs still record DOM/events, but never infer state from the DOM.
export async function startComposerCapture(page: Page) {
  const install = () => {
    type State = {
      draft: () => { type: string; content: { text: string } } | null;
      saving: () => boolean;
      uncertain: () => unknown;
      needsReview: () => boolean;
      ready: () => boolean;
    };
    type DiagnosticWindow = Window & {
      ng?: {
        getComponent(
          element: Element,
        ): { state: State; composerType(): string } | null;
      };
      composerCapture113?: {
        events: unknown[];
        snapshot: (label: string, event?: Event) => void;
      };
    };
    const w = window as DiagnosticWindow;
    if (w.composerCapture113) return;
    let events: unknown[] = [];
    try {
      const saved: unknown = JSON.parse(
        sessionStorage.getItem('composerCapture113') ?? '[]',
      );
      if (Array.isArray(saved)) events = saved as unknown[];
    } catch {
      events = [];
    }
    const snapshot = (label: string, event?: Event) => {
      const input = document.querySelector<HTMLTextAreaElement>(
        '.composer-zone textarea',
      );
      const button = document.querySelector<HTMLButtonElement>('.composer-add');
      const host = document.querySelector('app-stream-editor');
      const component = host && w.ng?.getComponent?.(host);
      const state = component?.state;
      const draft = state?.draft();
      events.push({
        label,
        time: performance.now(),
        timeOrigin: performance.timeOrigin,
        eventTime: event?.timeStamp,
        isTrusted: event?.isTrusted,
        inputType: event instanceof InputEvent ? event.inputType : undefined,
        domValue: input?.value,
        textareaDisabled: input?.disabled,
        buttonDisabled: button?.disabled,
        state: state
          ? {
              draft: draft ?? null,
              saving: state.saving(),
              uncertain: !!state.uncertain(),
              needsReview: state.needsReview(),
              ready: state.ready(),
              composerType: component.composerType(),
            }
          : 'unavailable (production build)',
      });
      if (events.length > 1000) events.shift();
      try {
        sessionStorage.setItem('composerCapture113', JSON.stringify(events));
      } catch {
        // Capture must never break the interaction being diagnosed.
      }
    };
    w.composerCapture113 = { events, snapshot };
    for (const name of [
      'beforeinput',
      'input',
      'keydown',
      'keyup',
      'click',
      'change',
    ]) {
      document.addEventListener(
        name,
        (event) => {
          const target = event.target;
          if (!(target instanceof Element) || !target.closest('.composer-zone'))
            return;
          snapshot(`${name}:capture`, event);
          queueMicrotask(() => snapshot(`${name}:microtask`, event));
        },
        true,
      );
    }
    const observer = new MutationObserver((mutations) => {
      if (
        mutations.some(
          (mutation) =>
            mutation.target instanceof Element &&
            mutation.target.closest('.composer-zone'),
        )
      )
        snapshot('dom-mutation');
    });
    const observe = () => {
      if (!document.documentElement) return;
      observer.observe(document.documentElement, {
        attributes: true,
        childList: true,
        subtree: true,
      });
    };
    if (document.documentElement) observe();
    else document.addEventListener('DOMContentLoaded', observe, { once: true });
    snapshot('capture-start');
  };
  if (!installedPages.has(page)) {
    await page.addInitScript(install);
    installedPages.add(page);
  }
  await page.evaluate(install);
}

export async function attachComposerCapture(page: Page, info: TestInfo) {
  try {
    const data = await page.evaluate(() => {
      const w = window as Window & {
        composerCapture113?: {
          events: unknown[];
          snapshot(label: string): void;
        };
      };
      w.composerCapture113?.snapshot('failure');
      return w.composerCapture113?.events ?? ['capture unavailable'];
    });
    await info.attach('composer-events', {
      body: JSON.stringify(data, null, 2),
      contentType: 'application/json',
    });
  } catch (error) {
    await info.attach('composer-capture-error', {
      body: String(error),
      contentType: 'text/plain',
    });
  }
}
