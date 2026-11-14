import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppUpdate,
  UPDATE_DOWNLOAD_WAIT_MS,
  UPDATE_READY_MESSAGE,
  UP_TO_DATE_MESSAGE,
} from './app-update';
import { SNACKBAR_MS } from './snackbar';
import { SessionState } from './session-state';

/** Controllable service worker update API. */
function setup(isEnabled = true) {
  const versionUpdates = new Subject<VersionEvent>();
  const unrecoverable = new Subject<never>();
  let finish: (found: boolean) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const checkForUpdate = vi.fn(
    () =>
      new Promise<boolean>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      }),
  );
  const session = {
    generation: 1,
    account: signal<unknown>({ accountId: 'a' }),
    message: signal(''),
    busy: signal(false),
    saving: signal(false),
    uncertain: signal<unknown>(null),
    draft: signal<unknown>(null),
    actionDraft: signal<unknown>(null),
    needsReview: signal(false),
    undo: signal<unknown>(null),
    offlineSince: signal<string | null>(null),
    offlineUnconfirmed: signal(false),
    ready: signal(true),
    outbox: { count: signal(0), sending: signal(false) },
    sessionGeneration() {
      return this.generation;
    },
  };
  TestBed.configureTestingModule({
    providers: [
      {
        provide: SwUpdate,
        useValue: { isEnabled, versionUpdates, unrecoverable, checkForUpdate },
      },
      { provide: SessionState, useValue: session },
    ],
  });
  const update = TestBed.inject(AppUpdate);
  const reload = vi.spyOn(update, 'reloadPage').mockImplementation(() => {});
  const ready = () => versionUpdates.next({ type: 'VERSION_READY' } as never);
  return {
    update,
    session,
    reload,
    checkForUpdate,
    ready,
    finish: (found: boolean) => finish(found),
    fail: (error: Error) => fail(error),
  };
}

let manifestOk = true;
let manifestThrows = false;
const fetchMock = vi.fn<
  (url?: string, init?: RequestInit) => Promise<Response>
>(() =>
  manifestThrows
    ? Promise.reject(new TypeError('offline'))
    : Promise.resolve({ ok: manifestOk } as Response),
);

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('AppUpdate (#207)', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    manifestOk = true;
    manifestThrows = false;
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does nothing without an active service worker', async () => {
    const t = setup(false);
    await t.update.check(Promise.resolve());
    expect(t.checkForUpdate).not.toHaveBeenCalled();
    expect(t.session.message()).toBe('');
    expect(t.reload).not.toHaveBeenCalled();
  });

  it('starts the check without waiting for the load', () => {
    const t = setup();
    const never = new Promise<void>(() => undefined);
    void t.update.check(never);
    expect(t.checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('says the app is current only after the load finished', async () => {
    const t = setup();
    let done: () => void = () => undefined;
    const load = new Promise<void>((resolve) => (done = resolve));
    const result = t.update.check(load);
    t.finish(false);
    await flush();
    expect(t.session.message()).toBe('');
    done();
    await result;
    expect(t.session.message()).toBe(UP_TO_DATE_MESSAGE);
    expect(t.reload).not.toHaveBeenCalled();
  });

  it('reuses a running check on repeated clicks', async () => {
    const t = setup();
    const first = t.update.check(Promise.resolve());
    const second = t.update.check(Promise.resolve());
    expect(second).toBe(first);
    t.finish(false);
    await first;
    void t.update.check(Promise.resolve());
    expect(t.checkForUpdate).toHaveBeenCalledTimes(2);
  });

  it('stays silent when the check fails and keeps a failed load apart', async () => {
    const t = setup();
    const result = t.update.check(Promise.reject(new Error('load')));
    t.fail(new Error('offline'));
    await expect(result).resolves.toBeUndefined();
    expect(t.session.message()).toBe('');
    expect(t.reload).not.toHaveBeenCalled();
  });

  it('reports a found version once downloaded and reloads when idle', async () => {
    const t = setup();
    const result = t.update.check(Promise.resolve());
    t.finish(true);
    await flush();
    expect(t.session.message()).toBe('');
    t.ready();
    await result;
    expect(t.update.ready()).toBe(true);
    expect(t.session.message()).toBe(UPDATE_READY_MESSAGE);
    expect(t.reload).toHaveBeenCalledTimes(1);
  });

  it('uses an already ready version without a new check', async () => {
    const t = setup();
    t.ready();
    await t.update.check(Promise.resolve());
    expect(t.checkForUpdate).not.toHaveBeenCalled();
    expect(t.session.message()).toBe(UPDATE_READY_MESSAGE);
    expect(t.reload).toHaveBeenCalledTimes(1);
  });

  const blockers: Array<[string, (t: ReturnType<typeof setup>) => void]> = [
    ['queued changes', (t) => t.session.outbox.count.set(1)],
    ['sending', (t) => t.session.outbox.sending.set(true)],
    ['saving', (t) => t.session.saving.set(true)],
    ['uncertain write', (t) => t.session.uncertain.set({})],
    ['draft', (t) => t.session.draft.set({})],
    ['action draft', (t) => t.session.actionDraft.set({})],
    ['review pending', (t) => t.session.needsReview.set(true)],
    ['active undo', (t) => t.session.undo.set({})],
    ['busy session', (t) => t.session.busy.set(true)],
    [
      'open dialog',
      () => {
        const dialog = document.createElement('dialog');
        dialog.setAttribute('open', '');
        document.body.append(dialog);
      },
    ],
  ];
  for (const [name, block] of blockers)
    it(`does not reload automatically with ${name}`, async () => {
      const t = setup();
      block(t);
      t.ready();
      await t.update.check(Promise.resolve());
      expect(t.session.message()).toBe(UPDATE_READY_MESSAGE);
      expect(t.update.ready()).toBe(true); // the banner offers „Neu laden“
      expect(t.reload).not.toHaveBeenCalled();
      document.querySelectorAll('dialog').forEach((d) => d.remove());
    });

  it('discards a late result after logout', async () => {
    const t = setup();
    const result = t.update.check(Promise.resolve());
    t.session.generation++;
    t.finish(false);
    await result;
    expect(t.session.message()).toBe('');
    const again = t.update.check(Promise.resolve());
    t.session.generation++;
    t.ready();
    t.finish(true);
    await again;
    expect(t.session.message()).toBe('');
    expect(t.reload).not.toHaveBeenCalled();
  });

  it('discards a late result after destroy', async () => {
    const t = setup();
    const result = t.update.check(Promise.resolve());
    TestBed.resetTestingModule();
    t.finish(false);
    await result;
    expect(t.session.message()).toBe('');
  });

  it('gives up silently when the download takes too long', async () => {
    vi.useFakeTimers();
    const t = setup();
    const result = t.update.check(Promise.resolve());
    t.finish(true);
    await vi.advanceTimersByTimeAsync(UPDATE_DOWNLOAD_WAIT_MS + 1);
    await result;
    expect(t.session.message()).toBe('');
    expect(t.reload).not.toHaveBeenCalled();
  });

  it('probes ngsw.json without cache and stays silent when it is not ok', async () => {
    const t = setup();
    manifestOk = false;
    const result = t.update.check(Promise.resolve());
    t.finish(false);
    await result;
    expect(fetchMock).toHaveBeenCalledWith('ngsw.json', {
      cache: 'no-store',
      headers: { 'ngsw-bypass': 'true' },
      signal: expect.any(AbortSignal) as AbortSignal,
    });
    expect(t.session.message()).toBe('');
  });

  it('gives up a hanging manifest probe so later clicks work again', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(
        (_url?: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            ),
          ),
      );
      const t = setup();
      const first = t.update.check(Promise.resolve());
      t.finish(false);
      await vi.advanceTimersByTimeAsync(10_001);
      await first;
      expect(t.session.message()).toBe('');
      manifestOk = true;
      const second = t.update.check(Promise.resolve());
      t.finish(false);
      await second;
      expect(t.session.message()).toBe('App ist aktuell');
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays silent when the manifest probe is dropped', async () => {
    const t = setup();
    manifestThrows = true;
    const result = t.update.check(Promise.resolve());
    t.finish(false);
    await result;
    expect(t.session.message()).toBe('');
  });

  it('stays silent after a failed entry load and keeps its error', async () => {
    const t = setup();
    const error = 'Einträge konnten nicht geladen werden.';
    const load = Promise.resolve().then(() => t.session.message.set(error));
    const result = t.update.check(load);
    t.finish(false);
    await result;
    expect(t.session.message()).toBe(error);
  });

  it('does not overwrite an error with a found version', async () => {
    const t = setup();
    t.session.message.set('Speichern fehlgeschlagen.');
    t.ready();
    await t.update.check(Promise.resolve());
    expect(t.session.message()).toBe('Speichern fehlgeschlagen.');
  });

  const untrusted: Array<[string, (t: ReturnType<typeof setup>) => void]> = [
    [
      'browser offline',
      () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false),
    ],
    ['cached data shown', (t) => t.session.offlineSince.set('2030-01-01')],
    ['unconfirmed session', (t) => t.session.offlineUnconfirmed.set(true)],
    ['entries not ready', (t) => t.session.ready.set(false)],
  ];
  for (const [name, apply] of untrusted)
    it(`stays silent about the current version while ${name}`, async () => {
      const t = setup();
      apply(t);
      const result = t.update.check(Promise.resolve());
      t.finish(false);
      await result;
      expect(t.session.message()).toBe('');
    });

  it('clears the result after the snackbar time only if unchanged', async () => {
    vi.useFakeTimers();
    const t = setup();
    const result = t.update.check(Promise.resolve());
    t.finish(false);
    await vi.advanceTimersByTimeAsync(0);
    await result;
    expect(t.session.message()).toBe(UP_TO_DATE_MESSAGE);
    await vi.advanceTimersByTimeAsync(SNACKBAR_MS + 1);
    expect(t.session.message()).toBe('');
    const again = t.update.check(Promise.resolve());
    t.finish(false);
    await vi.advanceTimersByTimeAsync(0);
    await again;
    t.session.message.set('Anderes');
    await vi.advanceTimersByTimeAsync(SNACKBAR_MS + 1);
    expect(t.session.message()).toBe('Anderes');
  });

  it('stops the clear timer on destroy', async () => {
    vi.useFakeTimers();
    const t = setup();
    const result = t.update.check(Promise.resolve());
    t.finish(false);
    await vi.advanceTimersByTimeAsync(0);
    await result;
    TestBed.resetTestingModule();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a repeated click cannot wipe the result of the first run', async () => {
    const t = setup();
    const first = t.update.check(Promise.resolve());
    let done: () => void = () => undefined;
    // The second load resets the status message when it finishes.
    const second = new Promise<void>((resolve) => (done = resolve)).then(() =>
      t.session.message.set(''),
    );
    expect(t.update.check(second)).toBe(first);
    t.finish(false);
    await flush();
    expect(t.session.message()).toBe('');
    done();
    await first;
    expect(t.session.message()).toBe(UP_TO_DATE_MESSAGE);
  });
});
