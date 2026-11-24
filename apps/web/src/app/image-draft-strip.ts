import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import type { SelectedImage } from './image-upload';

/**
 * #286 AC1: the local, not yet posted image selection as small previews.
 * Tapping a preview reopens the picker; × removes only that local file.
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
          [disabled]="disabled()"
          [attr.aria-label]="'Bild ' + (i + 1) + ' aus Auswahl entfernen'"
          (click)="removed.emit(file.id)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </li>
    }
  </ul>`,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      position: relative;
      width: 64px;
      height: 64px;
      /*
       * The 44 × 44 px × target sits beside the tile's top corner (2 px gap),
       * so it never covers the preview's own tap area.
       */
      margin: 0 40px 0 0;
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
    .remove {
      position: absolute;
      top: -10px;
      left: calc(100% + 2px);
      display: grid;
      place-items: center start;
      width: 44px;
      height: 44px;
      padding: 0;
      border: 0;
      background: none;
      color: var(--ink);
      cursor: pointer;
    }
    .remove svg {
      box-sizing: border-box;
      width: 24px;
      height: 24px;
      padding: 4px;
      border: 1px solid var(--line);
      border-radius: 50%;
      background: var(--paper);
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
    }
    button:focus-visible {
      outline: 3px solid var(--accent);
      outline-offset: 2px;
    }
    button:disabled {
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
