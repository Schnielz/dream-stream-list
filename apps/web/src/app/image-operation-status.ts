import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ImageOperations, type ImageOperation } from './image-operations';
import { SessionState } from './session-state';

/** Outside StreamEditor: navigation may destroy the initiating view. */
@Component({
  selector: 'app-image-operation-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (owner.notice()) {
      <p role="status">
        {{ owner.notice() }}
        <button
          type="button"
          aria-label="Bildmeldung schließen"
          (click)="owner.notice.set('')"
        >
          ×
        </button>
      </p>
    }
    @if (owner.operations().length || retainedSelections().length) {
      <section aria-label="Bildvorgänge">
        <h2>Bildvorgänge</h2>
        <p>
          Nur in diesem Tab. Nicht schließen oder neu laden, solange Dateien
          noch benötigt werden.
        </p>
        @for (selection of retainedSelections(); track selection.batch) {
          <article>
            <strong
              >{{ name(selection.scope.stream) }} ·
              {{ selection.batch.files().length }} Bilder</strong
            >
            <p>Noch nicht gesendet. Lokale Auswahl bleibt erhalten.</p>
            @if (selection.entry) {
              <button
                type="button"
                [disabled]="!state.online()"
                (click)="
                  owner.start(selection.scope.stream, {
                    kind: 'attach',
                    entryId: selection.entry,
                    imageId: '',
                  })
                "
              >
                Speichern
              </button>
            } @else {
              <p>
                Bildauswahl eines früheren Composers. Zum ursprünglichen Stream
                zurückkehren oder bewusst verwerfen.
              </p>
            }
            <button
              type="button"
              (click)="
                discardSelection(selection.scope.stream, selection.entry)
              "
            >
              Auswahl verwerfen
            </button>
          </article>
        }
        @for (op of owner.operations(); track op.id) {
          <article [attr.aria-busy]="op.busy()">
            <strong
              >{{ name(op.scope.stream) }} ·
              {{
                op.command.kind === 'createWithImages'
                  ? 'Neuer Eintrag'
                  : 'Bilder anhängen'
              }}</strong
            >
            <p role="status">
              {{ op.status() }} · {{ uploaded(op) }}/{{
                op.batch.files().length
              }}
              Bilder übertragen
            </p>
            @if (op.command.kind === 'createWithImages') {
              <details>
                <summary>Erhaltenen Entwurf ansehen</summary>
                <p class="draft">{{ op.command.content.text }}</p>
              </details>
            }
            @if (op.reviewText(); as text) {
              <details open>
                <summary>
                  Aktueller Eintrag – vor erneutem Speichern prüfen
                </summary>
                <p class="draft">{{ text }}</p>
              </details>
            }
            @if (!op.busy()) {
              @if (op.uncertain()) {
                <button
                  type="button"
                  [disabled]="!state.online()"
                  (click)="owner.recover(op, 'resolve')"
                >
                  Ergebnis aufklären
                </button>
              } @else if (hasPhase(op, 'unclear')) {
                <button
                  type="button"
                  [disabled]="!state.online()"
                  (click)="owner.recover(op, 'check')"
                >
                  Uploads prüfen
                </button>
              } @else if (hasPhase(op, 'missing')) {
                <button
                  type="button"
                  [disabled]="!state.online()"
                  (click)="owner.recover(op, 'resend')"
                >
                  Erneut senden
                </button>
              } @else {
                <button
                  type="button"
                  [disabled]="!state.online()"
                  (click)="owner.recover(op, 'send')"
                >
                  Erneut speichern
                </button>
              }
              <button type="button" (click)="discard(op)">
                Vorgang verwerfen
              </button>
            }
          </article>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    section {
      margin: 8px 0;
      padding: 12px;
      border: 1px solid var(--line);
      border-radius: 16px;
      background: var(--surface);
      max-height: min(38dvh, 340px);
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    h2 {
      font-size: 16px;
      margin: 0 0 8px;
    }
    p {
      font-size: 13px;
      line-height: 1.5;
      margin: 6px 0;
      overflow-wrap: anywhere;
    }
    article {
      padding: 8px 0;
      border-top: 1px solid var(--line);
    }
    strong,
    summary {
      font-size: 14px;
    }
    button {
      min-height: 44px;
      font: inherit;
      font-size: 13px;
      padding: 8px 12px;
      margin: 4px;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--paper);
      color: var(--ink);
      cursor: pointer;
    }
    button:focus-visible {
      outline: 3px solid var(--accent);
    }
    button:disabled {
      opacity: 0.5;
    }
    .draft {
      white-space: pre-wrap;
    }
  `,
})
export class ImageOperationStatus {
  protected readonly owner = inject(ImageOperations);
  protected readonly state = inject(SessionState);
  protected retainedSelections() {
    return this.owner
      .selections()
      .filter(
        (s) =>
          s.entry ||
          s.scope.stream !== this.state.selected() ||
          this.state.draft()?.kind !== 'create',
      );
  }
  protected name(stream: string): string {
    return (
      this.state.streams().find((s) => s.streamId === stream)?.name ??
      'Stream (Zugriff prüfen)'
    );
  }
  protected uploaded(op: ImageOperation): number {
    return op.batch.files().filter((f) => f.phase === 'uploaded').length;
  }
  protected hasPhase(op: ImageOperation, phase: string): boolean {
    return op.batch.files().some((f) => f.phase === phase);
  }
  protected discard(op: ImageOperation): void {
    if (
      window.confirm(
        'Bildvorgang und lokale Dateien verwerfen? Bei unklarem Ergebnis kann der Eintrag bereits gespeichert sein.',
      )
    )
      this.owner.discard(op);
  }
  protected discardSelection(stream: string, entry: string): void {
    if (window.confirm('Lokale Bildauswahl verwerfen?')) {
      this.owner.discardSelection(stream, entry);
      if (!entry && stream === this.state.selected())
        this.state.composerImagesPending.set(false);
    }
  }
}
