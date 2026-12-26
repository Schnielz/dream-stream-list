import { stripMarkdown } from '@dream-stream/contracts';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { ConfirmDialog } from './confirm-dialog';
import { I18n } from './i18n/i18n';
import {
  ImageOperations,
  type ConfirmedImages,
  type ImageOperation,
} from './image-operations';
import { SessionState } from './session-state';

/**
 * #286 AC6: an image write where its result will appear – a new entry at the
 * end of the list, an attachment in its row. It shows progress until the
 * stream displays the confirmed result; failed or unclear operations keep
 * their explicit recovery here instead of in a global status (#279).
 */
@Component({
  selector: 'app-image-placeholder',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.aria-busy]': 'working()' },
  template: `
    @if (text(); as text) {
      <p class="text">{{ text }}</p>
    }
    <div class="tiles" aria-hidden="true">
      @for (tile of tiles(); track $index) {
        <span class="tile">
          @if (tile) {
            <img [src]="tile" alt="" />
          }
        </span>
      }
    </div>
    @if (working()) {
      <div
        class="progress"
        role="progressbar"
        [attr.aria-label]="label()"
        aria-valuemin="0"
        [attr.aria-valuemax]="total()"
        [attr.aria-valuenow]="confirmed() ? null : uploaded()"
      >
        <span [style.width.%]="share()"></span>
      </div>
    } @else if (op(); as op) {
      <p class="problem" role="status">{{ op.status() }}</p>
      @if (op.reviewText(); as review) {
        <details open>
          <summary>{{ i18n.t('editor.reviewBeforeResave') }}</summary>
          <p class="text">{{ review }}</p>
        </details>
      }
      <div class="actions">
        @if (op.uncertain()) {
          <button
            type="button"
            [disabled]="!state.online()"
            (click)="owner.recover(op, 'resolve')"
          >
            {{ i18n.t('editor.clarifyResult') }}
          </button>
        } @else if (hasPhase(op, 'unclear')) {
          <button
            type="button"
            [disabled]="!state.online()"
            (click)="owner.recover(op, 'check')"
          >
            {{ i18n.t('editor.checkUploads') }}
          </button>
        } @else if (hasPhase(op, 'missing')) {
          <button
            type="button"
            [disabled]="!state.online()"
            (click)="owner.recover(op, 'resend')"
          >
            {{ i18n.t('editor.resend') }}
          </button>
        } @else {
          <button
            type="button"
            [disabled]="!state.online()"
            (click)="owner.recover(op, 'send')"
          >
            {{ i18n.t('editor.resave') }}
          </button>
        }
        <button type="button" (click)="discard(op)">
          {{ i18n.t('editor.discard') }}
        </button>
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .text {
      margin: 0;
      padding: 10px 0 6px;
      font-size: 16px;
      line-height: 1.42;
      color: var(--ink-2, var(--ink));
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .tiles {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }
    .tile {
      display: block;
      aspect-ratio: 4 / 3;
      max-height: 140px;
      overflow: hidden;
      border-radius: 8px;
      background: var(--surface-2, var(--surface));
    }
    .tile img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
      opacity: 0.6;
    }
    .progress {
      position: relative;
      height: 4px;
      margin: 10px 0;
      overflow: hidden;
      border-radius: 2px;
      background: var(--accent-soft-2, var(--line));
    }
    .progress span {
      display: block;
      height: 100%;
      min-width: 12%;
      border-radius: inherit;
      background: var(--accent);
      transition: width 200ms ease-out;
      animation: pulse 1.2s ease-in-out infinite alternate;
    }
    @keyframes pulse {
      to {
        opacity: 0.45;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .progress span {
        transition: none;
        animation: none;
      }
    }
    .problem {
      margin: 8px 0 4px;
      font-size: 13px;
      line-height: 1.5;
      color: var(--warn-ink, var(--ink));
      overflow-wrap: anywhere;
    }
    summary {
      font-size: 13px;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding-bottom: 8px;
    }
    button {
      min-height: 44px;
      font: inherit;
      font-size: 13px;
      padding: 8px 12px;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--paper);
      color: var(--ink);
      cursor: pointer;
    }
    button:focus-visible {
      outline: 3px solid var(--accent);
    }
    button:disabled {
      opacity: 0.5;
    }
  `,
})
export class ImagePlaceholder {
  protected readonly i18n = inject(I18n);
  readonly op = input<ImageOperation | null>(null);
  readonly confirmed = input<ConfirmedImages | null>(null);
  protected readonly owner = inject(ImageOperations);
  protected readonly state = inject(SessionState);
  private readonly confirmDialog = inject(ConfirmDialog);
  protected readonly working = computed(
    () => !!this.confirmed() || !!this.op()?.busy(),
  );
  protected readonly text = computed(() => {
    const command = this.op()?.command;
    const raw =
      command?.kind === 'createWithImages'
        ? command.content.text
        : (this.confirmed()?.text ?? null);
    return raw && stripMarkdown(raw);
  });
  protected readonly total = computed(
    () =>
      this.op()?.batch.files().length ?? this.confirmed()?.imageIds.length ?? 0,
  );
  protected readonly uploaded = computed(
    () =>
      this.op()
        ?.batch.files()
        .filter((file) => file.phase === 'uploaded').length ?? 0,
  );
  /** Uploads, then one entry write; a confirmed result waits for display. */
  protected readonly share = computed(() =>
    this.confirmed()
      ? 100
      : Math.round((100 * this.uploaded()) / (this.total() + 1)),
  );
  protected readonly tiles = computed(() => {
    const files = this.op()?.batch.files();
    return files
      ? files.map((file) => file.preview)
      : (this.confirmed()?.imageIds.map(() => '') ?? []);
  });
  protected readonly label = computed(() => {
    const kind = this.op()?.command.kind;
    const attach = kind
      ? kind !== 'createWithImages'
      : !!this.confirmed()?.entryId;
    return attach
      ? this.i18n.t('editor.imagesAttaching')
      : this.i18n.t('editor.entryWithImagesSaving');
  });
  protected hasPhase(op: ImageOperation, phase: string): boolean {
    return op.batch.files().some((file) => file.phase === phase);
  }
  protected async discard(op: ImageOperation): Promise<void> {
    if (
      await this.confirmDialog.confirm({
        message: this.i18n.t('editor.discardImagesConfirm'),
        confirmLabel: this.i18n.t('editor.discard'),
        danger: true,
      })
    )
      this.owner.discard(op);
  }
}
