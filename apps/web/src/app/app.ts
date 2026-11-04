import {
  ChangeDetectionStrategy,
  Component,
  signal,
  viewChild,
  inject,
} from '@angular/core';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { createHealthResponse } from '@dream-stream/contracts';
import {
  MeasuredVariableVirtualScrollDirective,
  type VirtualStreamRecord,
} from './variable-virtual-scroll';

function createScrollSpikeRecords(): readonly VirtualStreamRecord[] {
  return Array.from({ length: 10_000 }, (_, index) => ({
    id: `spike-record-${index}`,
    text:
      index === 5_000
        ? `Mehrzeiliger Risikoeintrag: ${'x'.repeat(1_970)}\nZ`
        : index % 97 === 0
          ? `Mehrzeiliger Eintrag ${index}\nLeseposition bleibt an der stabilen ID.`
          : `Eintrag ${index}`,
  }));
}

@Component({
  selector: 'app-root',
  imports: [
    ScrollingModule,
    MeasuredVariableVirtualScrollDirective,
    StreamEditor,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly session = inject(SessionState);
  constructor() {
    void this.session.restore();
  }
  protected profileOpen = false;
  protected username = '';
  protected password = '';
  protected submit(action: 'login' | 'register'): void {
    const credentials = { username: this.username, password: this.password };
    this.password = '';
    void this.session[action](credentials);
  }
  protected readonly bootstrapStatus = createHealthResponse().status;
  protected readonly diagnosticMode =
    new URLSearchParams(window.location.search).get('diagnose') === 'scroll';
  protected readonly scrollSpikeRecords = signal(
    this.diagnosticMode ? createScrollSpikeRecords() : [],
  );
  private readonly virtualScrollStrategy = viewChild.required(
    MeasuredVariableVirtualScrollDirective,
  );

  protected trackByRecordId(_: number, record: VirtualStreamRecord): string {
    return record.id;
  }

  protected jumpToMeasuredTarget(): void {
    this.virtualScrollStrategy().scrollToId('spike-record-5000');
  }

  protected scrollToMeasuredBottom(): void {
    this.virtualScrollStrategy().scrollToEnd();
  }

  protected insertMeasuredRecordAboveReadingAnchor(): void {
    this.scrollSpikeRecords.update((records) => [
      {
        id: 'remote-record-above-reading-anchor',
        text: 'Remote ergänzter mehrzeiliger Eintrag\noberhalb des Leseankers.',
      },
      ...records,
    ]);
  }
}
