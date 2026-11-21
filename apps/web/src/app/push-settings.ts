import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PushDevice } from './push-device';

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
        <h3 id="push-settings-title">Benachrichtigungen auf diesem Gerät</h3>
        @switch (push.status()) {
          @case ('unsupported') {
            <p>
              Dieser Browser kann keine Benachrichtigungen empfangen. iPhone:
              erst zum Home-Bildschirm hinzufügen.
            </p>
          }
          @case ('unavailable') {
            <p>Der Server versendet keine Benachrichtigungen.</p>
          }
          @case ('denied') {
            <p>
              Benachrichtigungen sind für diese Seite blockiert. Freigabe in den
              Browser-Einstellungen.
            </p>
          }
          @case ('off') {
            <p>Aus.</p>
            <button
              type="button"
              [disabled]="push.busy()"
              (click)="push.enable()"
            >
              Aktivieren
            </button>
          }
          @case ('on') {
            <p>An – Erinnerungen kommen auf dieses Gerät.</p>
            <button
              type="button"
              [disabled]="push.busy()"
              (click)="push.disable()"
            >
              Aus
            </button>
            <button
              type="button"
              [disabled]="push.busy()"
              (click)="push.test()"
            >
              Testbenachrichtigung senden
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
}
