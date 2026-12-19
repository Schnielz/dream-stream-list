import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  Injectable,
  ElementRef,
  inject,
  signal,
  viewChildren,
} from '@angular/core';
import { ThemeController, type ThemePreference, type ThemeMode } from './theme';
import { I18n } from './i18n/i18n';

@Injectable({ providedIn: 'root' })
export class ThemeState {
  private readonly value = signal<ThemePreference>('system');
  readonly current = this.value.asReadonly();
  private readonly modeValue = signal<ThemeMode>('light');
  readonly effective = this.modeValue.asReadonly();
  private readonly controller = new ThemeController(
    inject(DOCUMENT),
    undefined,
    (preference, mode) => {
      this.value.set(preference);
      this.modeValue.set(mode);
    },
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.controller.destroy());
  }

  select(preference: ThemePreference): void {
    this.controller.select(preference);
  }
}

/** Native radios keep keyboard navigation, checked state and labels without custom ARIA behavior. */
@Component({
  selector: 'app-theme-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset>
      <legend>{{ i18n.t('settings.appearance') }}</legend>
      @for (option of options(); track option.value) {
        <label>
          <input
            #radio
            type="radio"
            name="theme-preference"
            [value]="option.value"
            [checked]="theme.current() === option.value"
            (change)="select(option.value)"
          />
          {{ option.label }}
        </label>
      }
    </fieldset>
  `,
  styles: `
    :host {
      display: block;
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--line);
    }
    fieldset {
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      font-size: 13px;
      font-weight: 600;
    }
    label {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 44px;
      cursor: pointer;
    }
    input {
      width: 18px;
      height: 18px;
      margin: 0;
      accent-color: var(--accent);
    }
  `,
})
export class ThemePicker {
  protected readonly theme = inject(ThemeState);
  protected readonly i18n = inject(I18n);
  private readonly radios = viewChildren<ElementRef<HTMLInputElement>>('radio');

  protected select(preference: ThemePreference): void {
    this.theme.select(preference);
    // Native activation changes the entire group before this handler. If a
    // refused write leaves System unchanged, Angular skips unchanged bindings.
    // Reconcile every radio against the controller's authoritative result.
    for (const radio of this.radios()) {
      radio.nativeElement.checked =
        radio.nativeElement.value === this.theme.current();
    }
  }

  /**
   * #352: a method, not a static field, so the labels follow a language
   * switch (`i18n.t()` is looked up at render time, not once at startup).
   */
  protected options(): readonly { value: ThemePreference; label: string }[] {
    return [
      { value: 'system', label: this.i18n.t('settings.appearanceSystem') },
      { value: 'light', label: this.i18n.t('settings.appearanceLight') },
      { value: 'dark', label: this.i18n.t('settings.appearanceDark') },
    ];
  }
}
