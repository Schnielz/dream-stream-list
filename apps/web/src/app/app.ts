import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  signal,
  untracked,
  viewChild,
  inject,
} from '@angular/core';
import { AppUpdate } from './app-update';
import { AccentState } from './accent-picker';
import { ThemeState } from './theme-picker';
import { AgentTokenManager } from './agent-token-manager';
import { BackgroundSync } from './background-sync';
import { I18n, readDeviceLanguage } from './i18n/i18n';
import { resolveLanguage } from './i18n/resolve-language';
import { ConfirmDialog, ConfirmDialogHost } from './confirm-dialog';
import { InvitationInbox } from './invitation-inbox';
import { InvitationPanel } from './invitation-panel';
import { LostAccessNotice } from './lost-access-notice';
import { SharedMarker } from './shared-marker';
import { OfflineCache } from './offline-cache';
import { NotificationJump } from './notification-jump';
import { PushDevice } from './push-device';
import { ReleaseNotesDialog } from './release-notes-dialog';
import { ReleaseNotesState } from './release-notes-state';
import { SessionState } from './session-state';
import { ItemTransferState } from './item-transfer-state';
import { SettingsDialog } from './settings-dialog';
import { ShareHandoff } from './share-handoff';
import { ShareView } from './share-view';
import { ArchivedStreamsState } from './archived-streams-state';
import { StreamAvatar } from './stream-avatar';
import { StreamIconState } from './stream-icon-state';

import { watchOutsideTap } from './outside-tap';
import { Snackbar } from './snackbar';
import { StreamEditor } from './stream-editor';
import { StreamManager } from './stream-manager';
import { StreamList } from './stream-list';
import { StreamNav } from './stream-nav';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { createHealthResponse } from '@dream-stream/contracts';
import {
  MeasuredVariableVirtualScrollDirective,
  type VirtualStreamRecord,
} from './variable-virtual-scroll';

function createScrollSpikeRecords(i18n: I18n): readonly VirtualStreamRecord[] {
  return Array.from({ length: 10_000 }, (_, index) => ({
    id: `spike-record-${index}`,
    text:
      index === 5_000
        ? `${i18n.t('shell.scrollSpikeMultilineRisk')}: ${'x'.repeat(1_970)}\nZ`
        : index % 97 === 0
          ? `${i18n.t('shell.scrollSpikeMultilineEntry', { index })}\n${i18n.t('shell.scrollSpikeStablePosition')}`
          : i18n.t('shell.scrollSpikeEntry', { index }),
  }));
}

@Component({
  selector: 'app-root',
  imports: [
    ScrollingModule,
    MeasuredVariableVirtualScrollDirective,

    StreamEditor,
    StreamManager,
    AgentTokenManager,
    StreamList,
    NgTemplateOutlet,
    Snackbar,
    SharedMarker,
    InvitationPanel,
    LostAccessNotice,
    ShareView,
    SettingsDialog,
    ReleaseNotesDialog,
    ConfirmDialogHost,
    StreamAvatar,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrls: ['./app.css', './app-auth.css'],
})
export class App {
  protected readonly i18n = inject(I18n);
  protected readonly snackbarVisible = signal(false);
  // Instantiate for the whole app lifetime, not only while the picker is open.
  protected readonly theme = inject(ThemeState);
  /**
   * #298: covers the gap between the click and `session.logout()` actually
   * starting (reading the queue, awaiting the confirm dialog) – `busy()`
   * alone only guards from there on, and a native `window.confirm` used to
   * freeze the whole tab for that gap; a double click must not open two
   * confirms or start two logouts.
   */
  protected readonly loggingOut = signal(false);

  protected readonly session = inject(SessionState);
  /** #327: header avatar before the current stream's title. */
  protected readonly streamIconState = inject(StreamIconState);
  /** Recovery discovery must not depend on opening a stream or lazy dialog. */
  protected readonly transfer = inject(ItemTransferState);
  /** ADR-30: an opened invitation link (memory only). */
  protected readonly invitation = inject(InvitationInbox);
  private readonly cache = inject(OfflineCache);
  protected readonly nav = inject(StreamNav);
  protected readonly share = inject(ShareHandoff);
  private readonly confirmDialog = inject(ConfirmDialog);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly appUpdate = inject(AppUpdate);
  /** #262: this device's push subscription and reminder taps (app lifetime). */
  private readonly push = inject(PushDevice);
  protected readonly notificationJump = inject(NotificationJump);
  /** #389: created with the app, before the device language is cached. */
  protected readonly releaseNotes = inject(ReleaseNotesState);
  /** A newer app version is installed and becomes active after a reload. */
  protected readonly updateReady = this.appUpdate.ready;
  /** Banner text while the visible data comes from the offline cache. */
  protected readonly offlineLabel = computed(() => {
    const connection = this.connectionLabel();
    const waiting = this.session.outbox.count();
    const reason = this.session.outbox.stopReason();
    const queue = !waiting
      ? ''
      : reason === 'auth'
        ? this.i18n.t(
            waiting === 1 ? 'shell.signInToSendOne' : 'shell.signInToSendOther',
            { count: waiting },
          )
        : this.i18n.t(
            reason === 'forbidden' ||
              reason === 'unclear' ||
              reason === 'format'
              ? waiting === 1
                ? 'shell.changesWaitingPausedOne'
                : 'shell.changesWaitingPausedOther'
              : waiting === 1
                ? 'shell.changesWaitingOne'
                : 'shell.changesWaitingOther',
            { count: waiting },
          );
    return [connection, queue].filter(Boolean).join(' · ');
  });
  /** The banner offers the reconnect/send icon. */
  protected readonly canRetry = computed(
    () => !!this.session.offlineSince() || this.session.outbox.count() > 0,
  );
  protected retry(): void {
    void this.session.reconnect();
  }
  /**
   * #298 review P2.1: `loggingOut` alone only disabled the two „Abmelden“
   * buttons; every other session-gated control (stream manager, settings,
   * agent tokens – all `[disabled]="session.busy()"`) stayed enabled
   * during this gap (reading the queue, awaiting the confirm dialog)
   * before `session.logout()` itself starts and sets `busy`. Holding
   * `session.busy` here too closes that gap; it is released right before
   * handing off to `session.logout()` (synchronously, no `await` in
   * between) so that call's own `if (this.busy()) return;` guard is not
   * self-defeated, and in every `finally` path that does not hand off.
   */
  protected async logout(): Promise<void> {
    if (this.loggingOut() || this.session.busy()) return;
    this.loggingOut.set(true);
    this.session.busy.set(true);
    let handedOff = false;
    try {
      // The stored queue counts, not the signal: it may be detached (restore).
      const waiting = await this.cache.queuedCount();
      if (waiting) {
        const proceed = await this.confirmDialog.confirm({
          message: this.i18n.t(
            waiting === 1
              ? 'shell.unsentChangesWillBeLostOne'
              : 'shell.unsentChangesWillBeLostOther',
            { count: waiting },
          ),
          confirmLabel: this.i18n.t('shell.signOut'),
          danger: true,
        });
        if (!proceed) return;
        // #298 review P3.3: the user approved discarding `waiting` items;
        // more may have queued while they decided (another tab, a
        // background flush). Re-asking silently for a now-stale count
        // would be confusing, so abort instead and let a fresh tap show
        // the fresh count – simpler and always safe (never logs out past
        // an approval the user never actually saw).
        const afterConfirm = await this.cache.queuedCount();
        if (afterConfirm > waiting) {
          this.session.writeMessage.set(
            this.i18n.t('shell.moreChangesSinceRetry'),
          );
          return;
        }
      }
      this.resetProfileSurprise();
      handedOff = true;
      this.session.busy.set(false);
      // #262: this device stops getting the account's reminders (best
      // effort; the server also deletes the session's devices in the
      // logout). Runs inside the logout after its own guards: a refused
      // logout (busy, saving, unclear write) leaves the device subscribed.
      void this.session.logout(false, () => this.push.beforeLogout());
    } finally {
      this.loggingOut.set(false);
      if (!handedOff) this.session.busy.set(false);
    }
  }
  private readonly connectionLabel = computed(() => {
    const since = this.session.offlineSince();
    // One place for every connection problem (Nils, 10.11.2026).
    if (!since)
      return this.session.online()
        ? ''
        : this.session.queueMode()
          ? this.i18n.t('shell.offline')
          : this.i18n.t('shell.offlineNotSending');
    const time = new Date(since);
    const today = new Date().toDateString() === time.toDateString();
    const stamp = time.toLocaleString(this.i18n.locale(), {
      ...(today ? {} : { day: '2-digit', month: '2-digit' }),
      hour: '2-digit',
      minute: '2-digit',
    });
    return this.i18n.t('shell.offlineStatusStamp', {
      status: this.session.offlineUnconfirmed()
        ? this.i18n.t('shell.offlineUnconfirmedSignIn')
        : this.i18n.t('shell.offline'),
      stamp,
    });
  });
  protected reloadApp(): void {
    document.location.reload();
  }
  constructor() {
    // #352 (ADR-39 §1): device ?? browser ?? fallback, before login; the
    // account's language (if any) is applied once the session loads it.
    this.i18n.setLanguage(
      resolveLanguage({
        account: null,
        device: readDeviceLanguage(),
        browser: navigator.languages,
      }),
    );
    // ADR-30 §5: others' changes appear while the app is visible.
    inject(BackgroundSync);
    // #271: the accent picker is in the lazy settings dialog; the colour
    // still follows other tabs (storage event) from the start.
    inject(AccentState);
    void this.session.restore();
    // The surprise belongs to a session, never to another account/login.
    effect(() => {
      this.profileSession();
      untracked(() => this.resetProfileSurprise());
    });
    // #216: when the share view closes, focus must not fall to <body>.
    let shareShown = this.share.visible();
    effect(() => {
      const shown = this.share.visible();
      if (shown === shareShown) return;
      shareShown = shown;
      if (!shown)
        untracked(() =>
          afterNextRender(
            () => {
              if (
                document.activeElement &&
                document.activeElement !== document.body
              )
                return;
              this.focusAccountButton();
            },
            { injector: this.injector },
          ),
        );
    });
    this.watchProfileMenu();
    afterNextRender(() => {
      const main = this.host.nativeElement.querySelector('main');
      const viewport = window.visualViewport;
      if (!main || !viewport) return;
      let frame = 0;
      const update = () => {
        if (window.matchMedia('(max-width: 600px)').matches) {
          main.style.setProperty('--visual-height', `${viewport.height}px`);
          main.style.setProperty('--visual-offset', `${viewport.offsetTop}px`);
          // Focus precedes the keyboard animation; re-scroll after its geometry settles.
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            const focused = document.activeElement;
            if (focused instanceof HTMLElement && main.contains(focused))
              focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          });
        } else {
          main.style.removeProperty('--visual-height');
          main.style.removeProperty('--visual-offset');
        }
      };
      viewport.addEventListener('resize', update);
      viewport.addEventListener('scroll', update);
      window.addEventListener('resize', update);
      update();
      this.destroyRef.onDestroy(() => {
        viewport.removeEventListener('resize', update);
        viewport.removeEventListener('scroll', update);
        window.removeEventListener('resize', update);
        cancelAnimationFrame(frame);
        main.style.removeProperty('--visual-height');
        main.style.removeProperty('--visual-offset');
      });
    });
  }
  /** First two letters of the user name for the profile button. */
  protected readonly initials = computed(() => {
    const letters = Array.from(this.session.account()?.username ?? '').filter(
      (character) => /[\p{L}\p{N}]/u.test(character),
    );
    return letters.length
      ? letters
          .slice(0, 2)
          .map((c) => c.toLocaleUpperCase(this.i18n.language()))
          .join('')
          .slice(0, 2)
      : '●';
  });
  protected readonly currentStream = computed(() =>
    this.session
      .streams()
      .find((item) => item.streamId === this.session.selected()),
  );
  /** #420: header subtitle; unknown (nothing shown) without entries. */
  protected readonly openCount = computed(() => {
    const items = this.session.entries().filter((e) => e.type === 'item');
    return items.length
      ? items.filter((e) => e.type === 'item' && !e.content.checked).length
      : null;
  });
  private readonly archivedState = inject(ArchivedStreamsState);
  /** ADR-40: the header marks an archived stream. */
  protected readonly currentStreamArchived = computed(() =>
    this.archivedState.archivedIds().has(this.session.selected()),
  );
  protected readonly currentStreamName = computed(() => {
    const streams = this.session.streams();
    const index = streams.findIndex(
      (item) => item.streamId === this.session.selected(),
    );
    return (
      streams[index]?.name || (index >= 0 ? `Stream ${index + 1}` : 'Stream')
    );
  });
  /**
   * Each click on „Agenten-Tokens“ counts up; the deferred dialog (own lazy
   * chunk, initial bundle budget) opens on every new value.
   */
  protected readonly agentTokensRequests = signal(0);
  /** #271 AC 9: same pattern for the deferred settings dialog. */
  protected readonly settingsRequests = signal(0);
  protected openSettings(): void {
    this.settingsRequests.update((count) => count + 1);
  }

  protected openAgentTokens(): void {
    this.agentTokensRequests.update((count) => count + 1);
  }
  protected readonly profileOpen = signal(false);
  private profileTapCount = 0;
  private lastProfileTap = 0;
  private tapSession = '';
  private readonly profileSession = computed(() => {
    const account = this.session.account();
    return account
      ? JSON.stringify([account.accountId, account.authenticationGeneration])
      : '';
  });
  protected readonly santaVisible = signal(false);
  private readonly santaDialog =
    viewChild<ElementRef<HTMLDialogElement>>('santaDialog');

  private resetProfileSurprise(): void {
    this.profileTapCount = 0;
    this.lastProfileTap = 0;
    this.tapSession = this.profileSession();
    this.profileOpen.set(false);
    this.closeSanta();
  }

  protected profileTap(): void {
    if (this.tapSession !== this.profileSession()) this.resetProfileSurprise();
    if (!this.session.account()) return;
    const now = Date.now();
    this.profileTapCount =
      now - this.lastProfileTap <= 4_000 ? this.profileTapCount + 1 : 1;
    this.lastProfileTap = now;
    if (this.profileTapCount === 5) {
      this.profileTapCount = 0;
      this.profileOpen.set(false);
      this.lastProfileTap = 0;
      this.santaVisible.set(true);
      this.santaDialog()?.nativeElement.showModal();
      return;
    }
    this.profileOpen.update((open) => !open);
  }

  /**
   * #199: the account menu closes on a tap/click outside (that tap does
   * nothing else, see `watchOutsideTap`) and on Escape.
   */
  private watchProfileMenu(): void {
    const stopOutsideTap = watchOutsideTap({
      isOpen: () => this.profileOpen(),
      isInside: (target) => this.insideProfile(target),
      close: () => this.closeProfileFromOutside(),
    });
    const onKey = (event: KeyboardEvent) => this.closeProfileOnEscape(event);
    window.addEventListener('keydown', onKey, true);
    this.destroyRef.onDestroy(() => {
      stopOutsideTap();
      window.removeEventListener('keydown', onKey, true);
    });
  }

  private insideProfile(target: EventTarget | null): boolean {
    return (
      target instanceof Node &&
      !!this.host.nativeElement.querySelector('.profile')?.contains(target)
    );
  }

  protected focusAccountButton(): void {
    this.host.nativeElement
      .querySelector<HTMLElement>('.profile .account')
      ?.focus({ preventScroll: true });
  }

  private closeProfileFromOutside(): void {
    // Focus inside the closing panel would fall to <body>.
    if (document.activeElement?.closest('.account-panel'))
      this.focusAccountButton();
    this.profileOpen.set(false);
  }

  private closeProfileOnEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !this.profileOpen()) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    this.profileOpen.set(false);
    this.focusAccountButton();
  }

  protected closeSanta(): void {
    const dialog = this.santaDialog()?.nativeElement;
    if (dialog?.open) dialog.close();
    this.santaVisible.set(false);
  }

  protected santaClosed(): void {
    this.santaVisible.set(false);
    this.focusAccountButton();
  }

  protected username = '';
  protected password = '';
  protected submit(action: 'login' | 'register'): void {
    const credentials = { username: this.username, password: this.password };
    this.password = '';
    void this.session[action](credentials);
  }
  protected readonly bootstrapStatus = createHealthResponse().status;
  protected readonly diagnosticMode =
    new URLSearchParams(window.location.search).get('diagnose') === 'scroll';
  protected readonly scrollSpikeRecords = signal(
    this.diagnosticMode ? createScrollSpikeRecords(this.i18n) : [],
  );
  private readonly virtualScrollStrategy = viewChild.required(
    MeasuredVariableVirtualScrollDirective,
  );

  protected trackByRecordId(_: number, record: VirtualStreamRecord): string {
    return record.id;
  }

  protected jumpToMeasuredTarget(): void {
    this.virtualScrollStrategy().scrollToId('spike-record-5000');
  }

  protected scrollToMeasuredBottom(): void {
    this.virtualScrollStrategy().scrollToEnd();
  }

  protected insertMeasuredRecordAboveReadingAnchor(): void {
    this.scrollSpikeRecords.update((records) => [
      {
        id: 'remote-record-above-reading-anchor',
        text: this.i18n.t('shell.scrollSpikeRemoteEntry'),
      },
      ...records,
    ]);
  }
}
