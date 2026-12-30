import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
} from '@angular/core';
import { BACKGROUNDS } from './background';
import { BackgroundState } from './background-state';
import { I18n } from './i18n/i18n';

/**
 * #420: „Hintergrund“ of one stream as native radio tiles. Personal and local,
 * so it needs no role, no connection and no „Speichern“.
 */
@Component({
  selector: 'app-background-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset aria-describedby="background-hint">
      <legend>{{ i18n.t('streams.background.title') }}</legend>
      <p id="background-hint">{{ i18n.t('streams.background.hint') }}</p>
      <div class="tiles">
        @for (background of backgrounds; track background.id) {
          <label>
            <input
              type="radio"
              name="stream-background"
              [value]="background.id"
              [checked]="state.of(streamId()) === background.id"
              (change)="state.select(streamId(), background.id)"
            />
            <span
              [class]="'preview motif motif-' + background.id"
              aria-hidden="true"
            ></span>
            <span>{{ i18n.t(background.nameKey) }}</span>
          </label>
        }
      </div>
    </fieldset>
  `,
  styles: `
    fieldset {
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      padding: 0;
      font-weight: 600;
    }
    p {
      margin: 2px 0 8px;
      color: var(--muted);
      font-size: 13px;
    }
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(78px, 1fr));
      gap: 8px;
    }
    label {
      position: relative;
      display: grid;
      justify-items: center;
      align-content: start;
      gap: 4px;
      min-height: 64px;
      padding: 4px;
      border: 2px solid transparent;
      border-radius: 14px;
      font-size: 13px;
      font-weight: 500;
      text-align: center;
      overflow-wrap: anywhere;
      cursor: pointer;
    }
    input {
      position: absolute;
      inset: 0;
      z-index: 1;
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      opacity: 0;
      cursor: pointer;
    }
    label:has(input:checked) {
      border-color: var(--accent);
      background: var(--accent-soft);
    }
    label:has(input:focus-visible) {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .preview {
      position: relative;
      width: 100%;
      height: 44px;
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: 10px;
      background: var(--chat-bg);
    }
  `,
})
export class BackgroundPicker {
  protected readonly i18n = inject(I18n);
  protected readonly state = inject(BackgroundState);
  protected readonly backgrounds = BACKGROUNDS;
  readonly streamId = input.required<string>();
}
