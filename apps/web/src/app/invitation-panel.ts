import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  isInvitationAcceptResponse,
  isInvitationPreviewResponse,
  isInvitationToken,
  type InvitationPreviewResponse,
} from '@dream-stream/contracts';
import { InvitationInbox } from './invitation-inbox';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { SharingState } from './sharing-state';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

type PanelState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'preview'; readonly preview: InvitationPreviewResponse }
  | { readonly kind: 'error'; readonly text: string; readonly retry: boolean }
  | { readonly kind: 'sending' };

/**
 * ADR-30 §2/§6: an opened invitation link. Shows stream name and inviter
 * and asks for explicit consent; nothing is joined before „Annehmen“.
 * Loaded lazily (own chunk); the token comes from `InvitationInbox`
 * (memory only) and is sent in POST bodies only. Answers that arrive after
 * logout or an account switch are dropped.
 */
@Component({
  selector: 'app-invitation-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './invitation-panel.css',
  template: `
    <dialog
      #dialog
      class="invitation"
      aria-labelledby="invitation-title"
      (cancel)="$event.preventDefault(); close()"
    >
      <div class="panel" tabindex="-1" #panel>
        <h2 id="invitation-title">{{ i18n.t('shell.invitationTitle') }}</h2>
        <!-- Present before the first text, so every status is announced. -->
        <p class="status" aria-live="polite">{{ status() }}</p>
        @switch (state().kind) {
          @case ('preview') {
            @let preview = previewOf();
            @if (preview?.relation === 'invitee') {
              <p class="question">
                {{
                  i18n.t('shell.invitationInviterInvites', {
                    inviter: preview.inviterName,
                    stream: preview.streamName,
                  })
                }}
              </p>
              <p class="hint">
                {{ i18n.t('shell.invitationAcceptHint') }}
              </p>
              <div class="actions">
                <button type="button" class="primary" (click)="accept()">
                  {{ i18n.t('shell.accept') }}
                </button>
                <button type="button" (click)="decline()">
                  {{ i18n.t('shell.decline') }}
                </button>
              </div>
            } @else if (preview?.relation === 'member') {
              <p class="question">
                {{
                  i18n.t('shell.alreadyMemberOf', {
                    stream: preview.streamName,
                  })
                }}
              </p>
              <div class="actions">
                <button type="button" class="primary" (click)="accept()">
                  {{ i18n.t('shell.goToStream') }}
                </button>
                <button type="button" (click)="close()">
                  {{ i18n.t('common.close') }}
                </button>
              </div>
            } @else {
              <p class="question">
                {{ i18n.t('shell.invitationOwnStreamHint') }}
              </p>
              <div class="actions">
                <button type="button" (click)="close()">
                  {{ i18n.t('common.close') }}
                </button>
              </div>
            }
          }
          @case ('error') {
            <div class="actions">
              @if (retryable()) {
                <button type="button" class="primary" (click)="load()">
                  {{ i18n.t('shell.retry') }}
                </button>
              }
              <button type="button" (click)="close()">
                {{ i18n.t('common.close') }}
              </button>
            </div>
          }
        }
      </div>
    </dialog>
  `,
})
export class InvitationPanel {
  protected readonly i18n = inject(I18n);
  private readonly api = inject(ReadApi);
  private readonly session = inject(SessionState);
  private readonly sharing = inject(SharingState);
  private readonly nav = inject(StreamNav);
  private readonly inbox = inject(InvitationInbox);
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  protected readonly state = signal<PanelState>({ kind: 'loading' });
  protected readonly status = noticeSignal(this.i18n);
  private releaseRefresh: (() => void) | null = null;

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      this.panel().nativeElement.focus();
      // A dialog keeps background refreshes back (ADR-30 §5).
      this.releaseRefresh = this.session.holdBackgroundRefresh();
      void this.load();
    });
    inject(DestroyRef).onDestroy(() => this.releaseRefresh?.());
  }

  protected previewOf(): InvitationPreviewResponse | null {
    const state = this.state();
    return state.kind === 'preview' ? state.preview : null;
  }
  protected retryable(): boolean {
    const state = this.state();
    return state.kind === 'error' && state.retry;
  }

  /** The answer belongs to the same session and the same token. */
  private stillCurrent(generation: number, token: string): boolean {
    return (
      generation === this.session.sessionGeneration() &&
      this.inbox.token() === token
    );
  }

  protected async load(): Promise<void> {
    const token = this.inbox.token();
    if (!token) return;
    if (!isInvitationToken(token)) {
      this.fail(this.i18n.t('shell.invitationInvalidOrExpired'), false);
      return;
    }
    const generation = this.session.sessionGeneration();
    this.state.set({ kind: 'loading' });
    this.status.set(this.i18n.t('shell.invitationChecking'));
    try {
      const preview = await this.api.invitation('preview', token);
      if (!this.stillCurrent(generation, token)) return;
      if (!isInvitationPreviewResponse(preview)) throw new Error('Invalid');
      this.state.set({ kind: 'preview', preview });
      this.status.set(
        preview.relation === 'invitee'
          ? this.i18n.t('shell.invitationFromToStream', {
              inviter: preview.inviterName,
              stream: preview.streamName,
            })
          : '',
      );
    } catch (error) {
      if (this.stillCurrent(generation, token)) await this.failure(error);
    }
  }

  protected async accept(): Promise<void> {
    const token = this.inbox.token();
    if (!token || this.state().kind !== 'preview') return;
    const generation = this.session.sessionGeneration();
    this.state.set({ kind: 'sending' });
    this.status.set(this.i18n.t('shell.invitationAccepting'));
    try {
      const result = await this.api.invitation('accept', token);
      if (!this.stillCurrent(generation, token)) return;
      if (!isInvitationAcceptResponse(result)) throw new Error('Invalid');
      // The stream appears at once in the list and is opened.
      const list = await this.api.streams();
      if (!this.stillCurrent(generation, token)) return;
      this.session.setConfirmedStreams(list.streams);
      void this.sharing.refresh();
      this.finish();
      if (!(await this.nav.open(result.streamId)))
        this.session.message.set(this.i18n.t('shell.joinedOpenAfterPending'));
    } catch (error) {
      if (this.stillCurrent(generation, token)) await this.failure(error);
    }
  }

  protected async decline(): Promise<void> {
    const token = this.inbox.token();
    if (!token || this.state().kind !== 'preview') return;
    const generation = this.session.sessionGeneration();
    this.state.set({ kind: 'sending' });
    this.status.set(this.i18n.t('shell.invitationDeclining'));
    try {
      await this.api.invitation('decline', token);
      if (!this.stillCurrent(generation, token)) return;
      this.finish();
      this.session.message.set(this.i18n.t('shell.invitationDeclined'));
    } catch (error) {
      if (this.stillCurrent(generation, token)) await this.failure(error);
    }
  }

  private async failure(error: unknown): Promise<void> {
    const invalid = this.i18n.t('shell.invitationInvalidOrExpired');
    if (error instanceof ApiFailure) {
      if (error.status === 401) {
        this.session.rejectSession(this.session.sessionGeneration());
        return;
      }
      if (error.status === 404) return this.fail(invalid, false);
      if (error.status === 429)
        return this.fail(
          this.i18n.t('shell.tooManyAttemptsRetryMinutes'),
          true,
        );
      if (error.status === 409 && (await error.code()) === 'MEMBER_LIMIT')
        return this.fail(this.i18n.t('shell.memberLimitReached'), false);
      if (error.status < 500) return this.fail(invalid, false);
    }
    // Accept and decline are idempotent per link: trying again is safe.
    this.fail(this.i18n.t('shell.outcomeUnclearNoConnectionRetry'), true);
  }

  private fail(text: string, retry: boolean): void {
    this.state.set({ kind: 'error', text, retry });
    this.status.set(text);
  }

  /** Done: the token is forgotten; focus goes back into the app. */
  private finish(): void {
    this.inbox.discard();
    this.closeDialog();
  }

  protected close(): void {
    this.inbox.discard();
    this.closeDialog();
  }

  private closeDialog(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) dialog.close();
    this.releaseRefresh?.();
    this.releaseRefresh = null;
    // Never leave focus on <body>.
    queueMicrotask(() => {
      if (document.activeElement && document.activeElement !== document.body)
        return;
      document
        .querySelector<HTMLElement>(
          '.back-button, .list-head .new, .profile .account',
        )
        ?.focus();
    });
  }
}
