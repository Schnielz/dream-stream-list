import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import type { Entry } from '@dream-stream/contracts';
import { SessionState } from './session-state';

@Component({
  selector: 'app-stream-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-editor.html',
  styles: `
    :host {
      display: block;
    }
    form,
    li {
      margin-block: 1rem;
    }
    textarea {
      display: block;
      width: min(100%, 42rem);
      min-height: 5rem;
    }
    .entry-text {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    button {
      margin: 0.25rem;
      min-height: 2.75rem;
    }
    .notice {
      border-left: 0.25rem solid currentColor;
      padding: 0.75rem;
    }
  `,
})
export class StreamEditor {
  protected readonly state = inject(SessionState);
  protected text(event: Event): void {
    if (event.target instanceof HTMLTextAreaElement)
      this.state.setDraftText(event.target.value);
  }
  protected toggle(event: Event, entry: Entry): void {
    if (event.target instanceof HTMLInputElement && entry.type === 'item')
      event.target.checked = entry.content.checked;
    void this.state.toggle(entry);
  }
  protected checked(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.state.setDraftChecked(event.target.checked);
  }
}
