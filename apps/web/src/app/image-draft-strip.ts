import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  output,
} from '@angular/core';
import { I18n } from './i18n/i18n';
import type { SelectedImage } from './image-upload';

let instances = 0;

/**
 * #286 AC1: the local, not yet posted image selection as small previews.
 * Tapping a preview reopens the picker; the round „−“ on its corner (#293)
 * removes only that local file.
 */
@Component({
  selector: 'app-image-draft-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<ul class="strip" [attr.aria-label]="label()">
    @for (file of files(); track file.id; let i = $index) {
      <li>
        <button
          type="button"
          class="thumb"
          [disabled]="disabled()"
          [attr.aria-label]="
            i18n.t('editor.imageOfTotalOpenPicker', {
              index: i + 1,
              total: files().length,
            })
          "
          (click)="opened.emit()"
        >
          <img [src]="file.preview" alt="" />
        </button>
        <span hidden [id]="positionId + i">{{
          i18n.t('editor.imagePosition', {
            position: i + 1,
            total: files().length,
          })
        }}</span>
        <button
          type="button"
          class="remove"
          [attr.aria-label]="i18n.t('editor.imageRemove')"
          [attr.aria-describedby]="positionId + i"
          [disabled]="disabled()"
          (click)="removed.emit(file.id)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 12h10" />
          </svg>
        </button>
      </li>
    }
  </ul>`,
  styleUrl: './image-remove.css',
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .strip {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      margin: 0;
      /* Room for the remove targets that overhang the top-right corners. */
      padding: 14px 14px 0 0;
      list-style: none;
    }
    li {
      position: relative;
      width: 64px;
      height: 64px;
    }
    /*
     * #293: the 44 × 44 px target overhangs the corner by 14 px, so the
     * visible „−“ sits on the corner and the preview's centre stays its own.
     */
    li > button.remove {
      top: -14px;
      right: -14px;
    }
    .thumb {
      display: block;
      width: 64px;
      height: 64px;
      padding: 0;
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--surface);
      cursor: pointer;
    }
    .thumb img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .thumb:focus-visible {
      outline: 3px solid var(--accent);
      outline-offset: 2px;
    }
    .thumb:disabled {
      opacity: 0.5;
      cursor: default;
    }
  `,
})
export class ImageDraftStrip {
  /** #297: several strips and a picker can be in the DOM at once. */
  protected readonly positionId = `strip-image-position-${instances++}-`;
  protected readonly i18n = inject(I18n);
  readonly files = input.required<readonly SelectedImage[]>();
  readonly label = input(this.i18n.t('editor.imagesSelected'));
  readonly disabled = input(false);
  readonly opened = output<void>();
  readonly removed = output<string>();
}
