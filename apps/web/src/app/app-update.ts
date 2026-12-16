import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

/** #341: at most one version check per this interval when returning. */
export const UPDATE_CHECK_INTERVAL_MS = 60_000;

/**
 * App version handling (#207, #341): tracks a ready new version, which the
 * header banner („Neue Version verfügbar“ → „Neu laden“) offers. Since #340
 * there is no manual reload button any more; instead the app asks the
 * service worker for a new version whenever the user returns to it (tab
 * visible again, page restored from the back/forward cache, back online),
 * at most once per minute. Checks are silent: no „up to date“ message, no
 * error message, no automatic reload.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdate {
  private readonly updates = inject(SwUpdate, { optional: true });
  /** A newer app version is installed and becomes active after a reload. */
  readonly ready = signal(false);
  private lastCheck = Number.NEGATIVE_INFINITY;
  private checking = false;

  constructor() {
    const updates = this.updates;
    if (!updates?.isEnabled) return;
    const subscription = updates.versionUpdates.subscribe((event) => {
      if (event.type === 'VERSION_READY') this.ready.set(true);
    });
    // A broken cached version can only be repaired by loading the new one.
    const broken = updates.unrecoverable.subscribe(() => this.ready.set(true));
    const onVisibility = () => this.checkOnReturn();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) this.checkOnReturn();
    };
    const onOnline = () => this.checkOnReturn();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);
    inject(DestroyRef).onDestroy(() => {
      subscription.unsubscribe();
      broken.unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onOnline);
    });
  }

  /**
   * #341: asks the service worker once for a new version when the user is
   * back, throttled; a found version arrives as `VERSION_READY` and shows
   * the banner. Nothing happens while hidden, offline, with a version
   * already waiting or without an active service worker.
   */
  checkOnReturn(now = Date.now()): void {
    const updates = this.updates;
    if (!updates?.isEnabled || this.ready() || this.checking) return;
    if (document.visibilityState !== 'visible') return;
    if (navigator.onLine === false) return;
    if (now - this.lastCheck < UPDATE_CHECK_INTERVAL_MS) return;
    this.lastCheck = now;
    this.checking = true;
    updates
      .checkForUpdate()
      .catch(() => false)
      .finally(() => (this.checking = false));
  }
}
