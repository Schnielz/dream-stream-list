import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { isInvitationCreateResponse } from '@dream-stream/contracts';
import { INVITATION_PATH } from './invitation-inbox';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { SharingState } from './sharing-state';
import { StreamAdmin } from './stream-admin';
import { I18n } from './i18n/i18n';

/** A link shown once after creation; never stored or shown again. */
export interface CreatedLink {
  readonly streamId: string;
  readonly url: string;
  readonly expiresAt: string;
}

/**
 * ADR-30 §2/§3: owner and member commands of the „Teilen“ section. Only
 * referenced by the lazily loaded sharing section, so it stays out of the
 * initial bundle. Messages go to the stream manager's snackbar
 * (`StreamAdmin.message`); every answer of an older session is dropped.
 */
@Injectable({ providedIn: 'root' })
export class SharingAdmin {
  private readonly i18n = inject(I18n);
  private readonly api = inject(ReadApi);
  private readonly session = inject(SessionState);
  private readonly sharing = inject(SharingState);
  private readonly admin = inject(StreamAdmin);
  readonly pending = signal(false);
  /** The plaintext link, in memory only until the dialog closes. */
  readonly created = signal<CreatedLink | null>(null);
  private generation = -1;
  /** Sharing sections on screen; the link lives only while one is. */
  private sections = 0;

  constructor() {
    // ADR-30 §2: logout or an account switch drops the shown link at once.
    let accountId = this.session.account()?.accountId;
    effect(() => {
      const current = this.session.account()?.accountId;
      untracked(() => {
        if (current === accountId) return;
        accountId = current;
        this.syncSession();
        this.forgetLink();
      });
    });
  }

  /** A sharing section was rendered (the stream manager is open). */
  attach(): void {
    this.sections++;
  }
  /**
   * A sharing section was removed (dialog closed, other stream): the link
   * is never shown again (ADR-30 §2).
   */
  detach(): void {
    this.sections = Math.max(0, this.sections - 1);
    if (!this.sections) this.forgetLink();
  }

  /** Drops a shown link and state of a previous session. */
  syncSession(): void {
    const generation = this.session.sessionGeneration();
    if (generation === this.generation) return;
    this.generation = generation;
    this.created.set(null);
    this.pending.set(false);
  }

  forgetLink(): void {
    this.created.set(null);
  }

  private begin(): number | null {
    this.syncSession();
    if (this.pending() || !this.session.streamsEditable()) return null;
    this.pending.set(true);
    this.admin.message.set('');
    return this.session.sessionGeneration();
  }
  private current(generation: number): boolean {
    return generation === this.session.sessionGeneration();
  }
  private async message(error: unknown, fallback: string): Promise<void> {
    if (!(error instanceof ApiFailure)) {
      this.admin.message.set(fallback);
      return;
    }
    if (error.status === 401) {
      this.session.rejectSession(this.session.sessionGeneration());
      return;
    }
    const code = await error.code();
    this.admin.message.set(
      code === 'INVITATION_LIMIT'
        ? this.i18n.t('shell.invitationLimitReached')
        : code === 'MEMBER_LIMIT'
          ? this.i18n.t('shell.memberLimitReached')
          : error.status === 429
            ? this.i18n.t('shell.tooManyLinksRetryLater')
            : error.status === 403
              ? this.i18n.t('shell.ownerOnlyManagesSharing')
              : fallback,
    );
  }

  async createLink(streamId: string): Promise<void> {
    const generation = this.begin();
    if (generation === null) return;
    this.created.set(null);
    this.admin.message.set(this.i18n.t('shell.creatingInvitationLink'));
    try {
      const response = await this.api.createInvitation(streamId);
      if (!this.current(generation)) return;
      if (!isInvitationCreateResponse(response)) throw new Error('Invalid');
      if (!this.sections) {
        // Closed meanwhile: the plaintext is not kept for a later opening.
        this.admin.message.set(
          this.i18n.t('shell.invitationLinkCreatedButHidden'),
        );
        return;
      }
      this.created.set({
        streamId,
        url: `${location.origin}${INVITATION_PATH}#${response.token}`,
        expiresAt: response.invitation.expiresAt,
      });
      this.admin.message.set(this.i18n.t('shell.invitationLinkCreated'));
    } catch (error) {
      if (!this.current(generation)) return;
      if (error instanceof ApiFailure && error.status < 500)
        await this.message(error, this.i18n.t('shell.linkNotCreated'));
      else
        // A lost answer leaves at most an unknown open link (ADR-30 §8).
        this.admin.message.set(
          this.i18n.t('shell.outcomeUnclearCheckOpenLinks'),
        );
    } finally {
      if (this.current(generation)) {
        this.pending.set(false);
        await this.sharing.refresh();
      }
    }
  }

  async revoke(streamId: string, invitationId: string): Promise<void> {
    const generation = this.begin();
    if (generation === null) return;
    try {
      await this.api.revokeInvitation(streamId, invitationId);
      if (this.current(generation))
        this.admin.message.set(this.i18n.t('shell.linkWithdrawn'));
    } catch (error) {
      if (this.current(generation))
        await this.message(
          error,
          this.i18n.t('shell.outcomeUnclearOpenLinksShowState'),
        );
    } finally {
      if (this.current(generation)) {
        this.pending.set(false);
        await this.sharing.refresh();
      }
    }
  }

  async remove(
    streamId: string,
    username: string,
    revokeOpenInvitations: boolean,
  ): Promise<boolean> {
    const generation = this.begin();
    if (generation === null) return false;
    try {
      await this.api.removeMember(streamId, username, revokeOpenInvitations);
      if (!this.current(generation)) return false;
      this.admin.message.set(
        revokeOpenInvitations
          ? this.i18n.t('shell.memberRemovedLinksWithdrawn', { name: username })
          : this.i18n.t('shell.memberRemoved', { name: username }),
      );
      return true;
    } catch (error) {
      if (this.current(generation))
        await this.message(
          error,
          this.i18n.t('shell.outcomeUnclearMemberListShowsState'),
        );
      return false;
    } finally {
      if (this.current(generation)) {
        this.pending.set(false);
        await this.sharing.refresh();
      }
    }
  }

  /** Leaves a joined stream and goes to the standard stream. */
  async leave(streamId: string): Promise<boolean> {
    if (this.session.imageOperations.hasForStream(streamId)) {
      this.admin.message.set(this.i18n.t('shell.imageOperationsOpenInStream'));
      return false;
    }
    const generation = this.begin();
    if (generation === null) return false;
    const account = this.session.account();
    try {
      await this.api.leaveStream(streamId);
      if (!this.current(generation) || !account) return false;
      // Also forgets the stream's cached entries (ADR-30 §7).
      this.session.setConfirmedStreams(
        this.session.streams().filter((stream) => stream.streamId !== streamId),
      );
      this.pending.set(false);
      await this.session.select(account.defaultStreamId);
      this.admin.message.set(this.i18n.t('shell.leftStream'));
      return true;
    } catch (error) {
      if (this.current(generation))
        await this.message(
          error,
          this.i18n.t('shell.outcomeUnclearStreamListShowsState'),
        );
      return false;
    } finally {
      if (this.current(generation)) {
        this.pending.set(false);
        await this.sharing.refresh();
      }
    }
  }
}
