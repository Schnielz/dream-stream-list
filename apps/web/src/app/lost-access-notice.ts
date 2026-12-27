import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18n } from './i18n/i18n';
import { SessionState } from './session-state';

/**
 * ADR-30 §6: the open stream is gone. Shown over the overview (ADR-44) until
 * dismissed, so a kept draft text stays copyable.
 */
@Component({
  selector: 'app-lost-access-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (session.lostAccess(); as lost) {
    <section [attr.aria-label]="i18n.t('editor.noAccess')">
      <h3>
        {{ i18n.t('editor.noAccessToStream', { name: lost.streamName }) }}
      </h3>
      @if (lost.draftText !== null) {
        <p>{{ i18n.t('editor.draftNotSaved') }}</p>
        <label
          >{{ i18n.t('editor.draftTextLabel') }}
          <textarea readonly [value]="lost.draftText"></textarea>
        </label>
      }
      <button type="button" (click)="session.dismissLostAccess()">
        {{ i18n.t('editor.discard') }}
      </button>
    </section>
  }`,
  styles: `
    section {
      padding: 0.75rem;
      border-radius: var(--radius);
      background: var(--surface);
      margin-block: 0.75rem;
      overflow-wrap: anywhere;
    }
    h3 {
      margin-top: 0;
    }
    textarea {
      display: block;
      box-sizing: border-box;
      width: 100%;
    }
  `,
})
export class LostAccessNotice {
  protected readonly i18n = inject(I18n);
  protected readonly session = inject(SessionState);
}
