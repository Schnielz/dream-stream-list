import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { SessionState } from './session-state';
import { SNACKBAR_MS } from './snackbar';

/** A hanging manifest probe is given up after this long. */
const PROBE_TIMEOUT_MS = 10_000;

/** Longest wait for the download of a found version (silent afterwards). */
export const UPDATE_DOWNLOAD_WAIT_MS = 30_000;
export const UPDATE_READY_MESSAGE = 'Neue Version geladen';
export const UP_TO_DATE_MESSAGE = 'App ist aktuell';

/**
 * App version handling (#207): tracks a ready new version and checks for one
 * on demand. The check never touches the data load; failures stay silent.
 * The new version only takes effect by a page reload, which happens
 * automatically only when nothing can be lost.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdate {
  private readonly updates = inject(SwUpdate, { optional: true });
  private readonly session = inject(SessionState);
  /** A newer app version is installed and becomes active after a reload. */
  readonly ready = signal(false);
  private running: Promise<void> | null = null;
  private destroyed = false;
  private readonly waiters = new Set<() => void>();
  /** Loads of repeated clicks during a running check: all finish before the result. */
  private readonly extraLoads: Promise<unknown>[] = [];
  private clearTimer: ReturnType<typeof setTimeout> | null = null;
  private probe: AbortController | null = null;

  constructor() {
    const updates = this.updates;
    if (!updates?.isEnabled) return;
    const subscription = updates.versionUpdates.subscribe((event) => {
      if (event.type === 'VERSION_READY') this.markReady();
    });
    // A broken cached version can only be repaired by loading the new one.
    const broken = updates.unrecoverable.subscribe(() => this.markReady());
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.stopClearTimer();
      this.probe?.abort();
      subscription.unsubscribe();
      broken.unsubscribe();
      this.markWaiters();
    });
  }

  private markReady(): void {
    this.ready.set(true);
    this.markWaiters();
  }
  private markWaiters(): void {
    for (const wake of this.waiters) wake();
    this.waiters.clear();
  }

  /** Nothing unsent, unconfirmed or being edited: a reload loses no data. */
  canReloadSafely(): boolean {
    const session = this.session;
    return (
      !!session.account() &&
      session.outbox.count() === 0 &&
      !session.outbox.sending() &&
      !session.busy() &&
      !session.saving() &&
      !session.uncertain() &&
      !session.draft() &&
      !session.actionDraft() &&
      !session.needsReview() &&
      !session.undo() &&
      !document.querySelector('dialog[open]')
    );
  }

  /** Replaced in tests; the page reload itself cannot run in jsdom. */
  reloadPage(): void {
    document.location.reload();
  }

  /**
   * Checks for a new version next to the data load `load` and reports after
   * both finished (the load resets the status message). Repeated calls while
   * a check runs reuse it; their loads are awaited too, so none of them
   * can wipe the result afterwards. Does nothing without an active service worker.
   */
  check(load: Promise<unknown>): Promise<void> {
    if (!this.updates?.isEnabled) return Promise.resolve();
    if (this.running) {
      this.extraLoads.push(load);
      return this.running;
    }
    this.running = this.run(load).finally(() => (this.running = null));
    return this.running;
  }

  private async run(load: Promise<unknown>): Promise<void> {
    const updates = this.updates!;
    const generation = this.session.sessionGeneration();
    const check = this.ready()
      ? Promise.resolve(true)
      : updates.checkForUpdate().catch(() => null);
    const [, found] = await Promise.all([load.catch(() => undefined), check]);
    if (found === null) return; // failed check: silent
    if (found && !(await this.downloaded())) return;
    // A false answer is also what the service worker gives on a server or
    // network failure: confirm that the manifest is really reachable.
    const current =
      !this.ready() && !found ? await this.manifestReachable() : false;
    // Loads of repeated clicks must not reset the result afterwards.
    while (this.extraLoads.length)
      await Promise.allSettled(this.extraLoads.splice(0));
    // Late results of a closed or changed session are discarded.
    if (this.destroyed || generation !== this.session.sessionGeneration())
      return;
    if (this.ready()) {
      this.show(UPDATE_READY_MESSAGE);
      if (this.canReloadSafely()) this.reloadPage();
    } else if (current && this.trustworthy()) {
      this.show(UP_TO_DATE_MESSAGE);
    }
  }

  /** The answer „up to date“ means something only with a healthy session. */
  private trustworthy(): boolean {
    const session = this.session;
    return (
      navigator.onLine &&
      !session.offlineSince() &&
      !session.offlineUnconfirmed() &&
      session.ready() &&
      !session.message()
    );
  }

  private async manifestReachable(): Promise<boolean> {
    // A hanging connection must not keep the shared check running forever.
    this.probe = new AbortController();
    const abort = this.probe;
    const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
    try {
      const response = await fetch('ngsw.json', {
        cache: 'no-store',
        headers: { 'ngsw-bypass': 'true' },
        signal: abort.signal,
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      if (this.probe === abort) this.probe = null;
    }
  }

  /** Shows a result without overwriting any message; it expires like a snackbar. */
  private show(text: string): void {
    if (this.session.message()) return;
    this.session.message.set(text);
    this.stopClearTimer();
    this.clearTimer = setTimeout(() => {
      this.clearTimer = null;
      if (this.session.message() === text) this.session.message.set('');
    }, SNACKBAR_MS);
  }

  private stopClearTimer(): void {
    if (this.clearTimer !== null) clearTimeout(this.clearTimer);
    this.clearTimer = null;
  }

  /** Waits for VERSION_READY of a found version; false after the timeout. */
  private downloaded(): Promise<boolean> {
    if (this.ready()) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(wake);
        resolve(false);
      }, UPDATE_DOWNLOAD_WAIT_MS);
      const wake = () => {
        clearTimeout(timer);
        resolve(this.ready());
      };
      this.waiters.add(wake);
    });
  }
}
