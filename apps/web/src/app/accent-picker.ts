import { isStorageArea } from './safe-storage';
import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  Injectable,
  inject,
  signal,
} from '@angular/core';
import {
  ACCENT_COLORS,
  ACCENT_STORAGE_KEY,
  type AccentColor,
  applyAccent,
  browserStorage,
  findAccent,
  parseAccent,
  readStoredAccent,
  storeAccent,
} from './accent';
import { I18n } from './i18n/i18n';

/**
 * Current accent colour of this device (#195). `main.ts` already applied the
 * stored colour before the first render; this keeps it in sync on change,
 * also when another tab of the app picks a colour (`storage` event).
 */
@Injectable({ providedIn: 'root' })
export class AccentState {
  private readonly document = inject(DOCUMENT);
  readonly current = signal<AccentColor>(readStoredAccent(browserStorage()));

  constructor() {
    const view = this.document.defaultView;
    if (!view) return;
    const onStorage = (event: StorageEvent) => {
      // key null: the other tab cleared the storage, so Lila again.
      if (event.key !== null && event.key !== ACCENT_STORAGE_KEY) return;
      if (
        event.storageArea &&
        !isStorageArea(event.storageArea, browserStorage())
      )
        return;
      const color = parseAccent(event.newValue);
      this.current.set(color);
      applyAccent(this.document, color);
    };
    view.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() =>
      view.removeEventListener('storage', onStorage),
    );
  }

  select(id: string): void {
    const color = findAccent(id);
    if (!color) return;
    this.current.set(color);
    applyAccent(this.document, color);
    // Not storable (private mode, quota): the colour holds for this page.
    storeAccent(browserStorage(), color);
  }
}

/**
 * „Akzentfarbe“ in the settings dialog (#271): native radio buttons (role radio,
 * arrow keys move and select, Tab enters at the active one), drawn as round
 * swatches with the colour name as accessible name and title.
 */
@Component({
  selector: 'app-accent-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="accent-picker"
      role="radiogroup"
      aria-labelledby="accent-picker-label"
    >
      <span id="accent-picker-label" class="accent-label">{{
        i18n.t('settings.accent')
      }}</span>
      <div class="swatches">
        @for (color of colors; track color.id) {
          <input
            type="radio"
            name="accent-color"
            class="swatch"
            [value]="color.id"
            [checked]="accent.current().id === color.id"
            [attr.aria-label]="i18n.t(color.nameKey)"
            [title]="i18n.t(color.nameKey)"
            [style.--swatch]="color.themeColor"
            [style.--swatch-hue]="color.hue"
            (change)="accent.select(color.id)"
          />
        }
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--line);
    }
    .accent-label {
      display: block;
      margin-bottom: 4px;
      font-size: 13px;
      font-weight: 600;
    }
    .swatches {
      display: flex;
      flex-wrap: wrap;
      gap: 2px;
    }
    .swatch {
      --swatch-display: light-dark(
        var(--swatch),
        oklch(78% 0.1 var(--swatch-hue))
      );
      appearance: none;
      width: 44px;
      height: 44px;
      margin: 0;
      border-radius: 50%;
      background: radial-gradient(
        circle,
        var(--swatch-display) 0 13px,
        transparent 13.5px
      );
      cursor: pointer;
    }
    /* Active colour: paper gap and an outer ring in the same colour. */
    .swatch:checked {
      background: radial-gradient(
        circle,
        var(--swatch-display) 0 10px,
        var(--paper) 10.5px 13px,
        var(--swatch-display) 13.5px 16px,
        transparent 16.5px
      );
    }
    .swatch:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
  `,
})
export class AccentPicker {
  protected readonly accent = inject(AccentState);
  protected readonly i18n = inject(I18n);
  protected readonly colors = ACCENT_COLORS;
}
