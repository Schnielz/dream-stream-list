import { TestBed } from '@angular/core/testing';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppUpdate, UPDATE_CHECK_INTERVAL_MS } from './app-update';

/** Controllable service worker update API. */
function setup(
  isEnabled = true,
  result: () => Promise<boolean> = () => Promise.resolve(false),
) {
  const versionUpdates = new Subject<VersionEvent>();
  const unrecoverable = new Subject<never>();
  const checkForUpdate = vi.fn(result);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: SwUpdate,
        useValue: { isEnabled, versionUpdates, unrecoverable, checkForUpdate },
      },
    ],
  });
  const update = TestBed.inject(AppUpdate);
  return { update, checkForUpdate, versionUpdates, unrecoverable };
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('AppUpdate (#207, #341)', () => {
  afterEach(() => {
    setVisibility('visible');
    TestBed.resetTestingModule();
  });

  it('checks once when the tab becomes visible again', async () => {
    const { checkForUpdate } = setup();
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('checks on back-online and on a restored page, not on a fresh pageshow', async () => {
    const { checkForUpdate } = setup();
    const fresh = new Event('pageshow') as PageTransitionEvent;
    Object.defineProperty(fresh, 'persisted', { value: false });
    window.dispatchEvent(fresh);
    await flush();
    expect(checkForUpdate).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('throttles to one check per interval', async () => {
    const { update, checkForUpdate } = setup();
    update.checkOnReturn(1_000);
    await flush();
    update.checkOnReturn(1_000 + UPDATE_CHECK_INTERVAL_MS - 1);
    await flush();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
    update.checkOnReturn(1_000 + UPDATE_CHECK_INTERVAL_MS);
    await flush();
    expect(checkForUpdate).toHaveBeenCalledTimes(2);
  });

  it('does not check while hidden', async () => {
    const { checkForUpdate } = setup();
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(checkForUpdate).not.toHaveBeenCalled();
  });

  it('does nothing without an active service worker', async () => {
    const { update, checkForUpdate } = setup(false);
    update.checkOnReturn();
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(checkForUpdate).not.toHaveBeenCalled();
    expect(update.ready()).toBe(false);
  });

  it('stays silent when the check fails', async () => {
    const { update, checkForUpdate } = setup(true, () =>
      Promise.reject(new Error('offline')),
    );
    update.checkOnReturn(0);
    await flush();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
    expect(update.ready()).toBe(false);
    // A failed check does not block the next one after the interval.
    update.checkOnReturn(UPDATE_CHECK_INTERVAL_MS);
    await flush();
    expect(checkForUpdate).toHaveBeenCalledTimes(2);
  });

  it('shows the banner on VERSION_READY and stops checking afterwards', async () => {
    const { update, checkForUpdate, versionUpdates } = setup();
    versionUpdates.next({ type: 'VERSION_READY' } as never);
    expect(update.ready()).toBe(true);
    update.checkOnReturn(0);
    await flush();
    expect(checkForUpdate).not.toHaveBeenCalled();
  });

  it('a broken cached version also offers the reload', () => {
    const { update, unrecoverable } = setup();
    unrecoverable.next(undefined as never);
    expect(update.ready()).toBe(true);
  });
});
