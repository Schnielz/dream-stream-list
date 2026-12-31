import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { ArchivedStreamsState } from './archived-streams-state';
import { HiddenOpenCountsState } from './hidden-open-counts-state';
import { I18n } from './i18n/i18n';
import type { MessageKey } from './i18n/catalog';
import { NetworkFailure } from './read-api';
import { SessionState } from './session-state';

/**
 * ADR-46 (#432): in „Stream bearbeiten“, whether the overview shows this
 * stream's open count, and archiving (ADR-40). Both personal, for every role,
 * online only; nothing changes before the server confirmed.
 */
@Component({
  selector: 'app-stream-overview-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label>
      <input
        type="checkbox"
        [checked]="!countHidden()"
        [disabled]="locked()"
        (change)="toggleCount($event)"
      />
      {{ i18n.t('streams.openCount.toggle') }}
    </label>
    <button type="button" [disabled]="locked()" (click)="toggleArchive($event)">
      {{
        i18n.t(
          archived() ? 'streams.archive.restore' : 'streams.archive.action'
        )
      }}
    </button>
    @if (error(); as key) {
      <p role="alert">{{ i18n.t(key) }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: 8px;
    }
    label {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 44px;
      font-weight: 600;
      cursor: pointer;
    }
    input {
      flex: none;
      width: 20px;
      height: 20px;
      margin: 0;
      accent-color: var(--accent);
    }
    button {
      min-height: 44px;
      padding: 0 14px;
    }
    button:disabled,
    label:has(input:disabled) {
      opacity: 0.55;
      cursor: default;
    }
    p {
      margin: 0;
      color: var(--danger);
      font-size: 14px;
      overflow-wrap: anywhere;
    }
  `,
})
export class StreamOverviewSettings {
  protected readonly i18n = inject(I18n);
  private readonly session = inject(SessionState);
  private readonly counts = inject(HiddenOpenCountsState);
  private readonly archive = inject(ArchivedStreamsState);
  private readonly injector = inject(Injector);
  readonly streamId = input.required<string>();

  protected readonly countHidden = computed(() =>
    this.counts.hiddenIds().has(this.streamId()),
  );
  protected readonly archived = computed(() =>
    this.archive.archivedIds().has(this.streamId()),
  );
  /** Streams with a running write; the dialog can change its stream. */
  private readonly pending = signal<ReadonlySet<string>>(new Set());
  protected readonly locked = computed(
    () =>
      !this.session.streamsEditable() || this.pending().has(this.streamId()),
  );
  private readonly failure = signal<{
    readonly streamId: string;
    readonly key: MessageKey;
  } | null>(null);
  protected readonly error = computed(() => {
    const failure = this.failure();
    return failure?.streamId === this.streamId() ? failure.key : null;
  });

  protected toggleCount(event: Event): void {
    const box = event.target as HTMLInputElement;
    const hidden = !this.countHidden();
    // The box follows the confirmed state, not the click.
    box.checked = !this.countHidden();
    void this.write(
      box,
      (accountId, streamId) =>
        this.counts.setHidden(accountId, streamId, hidden),
      'streams.openCount.failed',
    );
  }

  protected toggleArchive(event: Event): void {
    const archived = !this.archived();
    void this.write(
      event.target as HTMLElement,
      (accountId, streamId) =>
        this.archive.setArchived(accountId, streamId, archived),
      archived ? 'streams.archive.failed' : 'streams.archive.restoreFailed',
    );
  }

  private async write(
    control: HTMLElement,
    send: (accountId: string, streamId: string) => Promise<void>,
    failed: MessageKey,
  ): Promise<void> {
    const streamId = this.streamId();
    const accountId = this.session.account()?.accountId;
    if (!accountId || this.locked()) return;
    const generation = this.session.sessionGeneration();
    this.failure.set(null);
    this.pending.update((ids) => new Set(ids).add(streamId));
    try {
      await send(accountId, streamId);
    } catch (error) {
      if (
        accountId === this.session.account()?.accountId &&
        generation === this.session.sessionGeneration()
      )
        this.failure.set({
          streamId,
          key:
            error instanceof NetworkFailure ? 'streams.noConnection' : failed,
        });
    } finally {
      this.pending.update(
        (ids) => new Set([...ids].filter((id) => id !== streamId)),
      );
    }
    // Disabling the control dropped its focus; give it back.
    afterNextRender(
      () => {
        const active = document.activeElement;
        if (!active || active === document.body || active.matches('dialog'))
          control.focus();
      },
      { injector: this.injector },
    );
  }
}
