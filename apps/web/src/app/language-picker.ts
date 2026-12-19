import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  viewChildren,
} from '@angular/core';
import type { Language } from '@dream-stream/contracts';
import { I18n } from './i18n/i18n';
import { LanguagePreferenceService } from './i18n/language-preference';

/**
 * #352 (ADR-39 §1): language setting, same structure/styles as
 * `theme-picker.ts` (native radio fieldset). Legend and option labels
 * follow the current language; the two language names stay the same in
 * either language ("Deutsch", "English"). Selecting a language switches
 * the whole UI immediately (the legend text itself re-renders via the
 * `I18n` signal) and persists the choice.
 */
@Component({
  selector: 'app-language-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset>
      <legend>{{ i18n.t('settings.language') }}</legend>
      @for (option of options; track option.value) {
        <label>
          <input
            #radio
            type="radio"
            name="language-preference"
            [value]="option.value"
            [checked]="i18n.language() === option.value"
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
export class LanguagePicker {
  protected readonly i18n = inject(I18n);
  private readonly preference = inject(LanguagePreferenceService);
  private readonly radios = viewChildren<ElementRef<HTMLInputElement>>('radio');

  protected select(language: Language): void {
    void this.preference.select(language);
    for (const radio of this.radios()) {
      radio.nativeElement.checked = radio.nativeElement.value === language;
    }
  }

  protected readonly options: readonly { value: Language; label: string }[] = [
    { value: 'de', label: 'Deutsch' },
    { value: 'en', label: 'English' },
  ];
}
