import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import type { SelectedImage } from './image-upload';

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
            'Bild ' + (i + 1) + ' von ' + files().length + ' – Auswahl öffnen'
          "
          (click)="opened.emit()"
        >
          <img [src]="file.preview" alt="" />
        </button>
        <button
          type="button"
          class="remove"
          aria-label="Bild entfernen"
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
  readonly files = input.required<readonly SelectedImage[]>();
  readonly label = input('Ausgewählte Bilder');
  readonly disabled = input(false);
  readonly opened = output<void>();
  readonly removed = output<string>();
}
