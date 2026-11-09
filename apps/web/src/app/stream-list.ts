import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';

/** Searchable list of the user's streams (chat-list style entry screen). */
@Component({
  selector: 'app-stream-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-list.html',
  styleUrl: './stream-list.css',
})
export class StreamList {
  protected readonly session = inject(SessionState);
  protected readonly nav = inject(StreamNav);
  readonly create = output<void>();
  protected readonly query = signal('');
  protected readonly items = computed(() => {
    const needle = this.query().trim().toLocaleLowerCase('de');
    const defaultId = this.session.account()?.defaultStreamId;
    return this.session
      .streams()
      .map((stream, index) => ({
        stream,
        label: stream.name || `Stream ${index + 1}`,
        isDefault: stream.streamId === defaultId,
      }))
      .filter((item) => item.label.toLocaleLowerCase('de').includes(needle));
  });
  protected input(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.query.set(event.target.value);
  }
  protected open(streamId: string): void {
    void this.nav.open(streamId);
  }
}
