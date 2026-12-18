import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PushDevice } from './push-device';
import { I18n } from './i18n/i18n';

/**
 * #262 (ADR-33 §7): „Benachrichtigungen auf diesem Gerät“ in the settings
 * dialog (#271). Hidden without an active service worker (development build); the
 * permission prompt only runs inside the „Aktivieren“ click.
 */
@Component({
  selector: 'app-push-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (push.status() !== 'hidden') {
      <section
        aria-labelledby="push-settings-title"
        data-testid="push-settings"
      >
        <h3 id="push-settings-title">{{ i18n.t('settings.pushTitle') }}</h3>
        @switch (push.status()) {
          @case ('unsupported') {
            <p>{{ i18n.t('settings.pushUnsupported') }}</p>
          }
          @case ('unavailable') {
            <p>{{ i18n.t('settings.pushUnavailable') }}</p>
          }
          @case ('denied') {
            <p>{{ i18n.t('settings.pushDenied') }}</p>
          }
          @case ('off') {
            <p>{{ i18n.t('settings.pushOff') }}</p>
            <button
              type="button"
              [disabled]="push.busy()"
              (click)="push.enable()"
            >
              {{ i18n.t('settings.pushEnable') }}
            </button>
          }
          @case ('on') {
            <p>{{ i18n.t('settings.pushOn') }}</p>
            <button
              type="button"
              [disabled]="push.busy()"
              (click)="push.disable()"
            >
              {{ i18n.t('settings.pushDisable') }}
            </button>
            <button
              type="button"
              [disabled]="push.busy()"
              (click)="push.test()"
            >
              {{ i18n.t('settings.pushTest') }}
            </button>
          }
        }
        <p class="push-message" role="status" aria-live="polite">
          {{ push.message() }}
        </p>
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    section {
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--line);
    }
    h3 {
      margin: 0 0 6px;
      font-size: 13px;
      font-weight: 600;
    }
    p {
      margin: 0 0 8px;
      font-size: 13px;
      color: var(--muted);
      overflow-wrap: anywhere;
    }
    button {
      width: 100%;
      min-height: 44px;
      margin-bottom: 6px;
    }
    .push-message:empty {
      display: none;
    }
  `,
})
export class PushSettings {
  protected readonly push = inject(PushDevice);
  protected readonly i18n = inject(I18n);
}
