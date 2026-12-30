import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import type { Stream } from './read-api';
import { SharingState } from './sharing-state';

/**
 * ADR-30 §6: marks a shared stream with a people icon and visible text
 * („geteilt von Anna“, „mit 2 Personen geteilt“). The icon is decorative;
 * the text carries the information (not colour alone). Renders nothing for
 * a stream that is not shared.
 */
@Component({
  selector: 'app-shared-marker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (label(); as text) {
      <span
        class="shared"
        data-testid="shared-marker"
        [attr.title]="iconOnly() ? text : null"
        ><svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" />
          <circle cx="17" cy="9" r="2.6" />
          <path d="M15.5 13.7c3 .1 5.5 2 5.5 5.3" /></svg
        ><span [class.sr-only]="iconOnly()">{{ text }}</span></span
      >
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    .shared {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
      color: var(--muted);
      font-size: 13px;
      font-weight: 500;
      overflow-wrap: anywhere;
    }
    /* One line headers (nowrap) cut the text with an ellipsis. */
    .shared > span:not(.sr-only) {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    svg {
      flex: none;
      width: 16px;
      height: 16px;
      fill: none;
      stroke: var(--accent-strong, currentColor);
      stroke-width: 1.8;
      stroke-linecap: round;
    }
  `,
})
export class SharedMarker {
  private readonly sharing = inject(SharingState);
  readonly iconOnly = input(false);
  readonly stream = input.required<Pick<Stream, 'streamId' | 'role'>>();
  protected readonly label = computed(() => this.sharing.label(this.stream()));
}
