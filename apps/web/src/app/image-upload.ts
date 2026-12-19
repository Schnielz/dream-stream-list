import { signal } from '@angular/core';
import type { Language } from '@dream-stream/contracts';

export type UploadPhase =
  'ready' | 'uploaded' | 'unclear' | 'missing' | 'rejected';
export interface SelectedImage {
  readonly id: string;
  readonly blob: Blob;
  readonly preview: string;
  readonly phase: UploadPhase;
}
export interface UploadTransport {
  put(id: string, blob: Blob): Promise<void>;
  check(id: string): Promise<void>;
  /** Only a definite 4xx rejection permits another explicit send. */
  rejected(error: unknown): boolean;
  conflict(error: unknown): boolean;
  absent(error: unknown): boolean;
}

/** Tab-only staged uploads. Never replayed or put in the text outbox. */
export class ImageUploadBatch {
  readonly files = signal<readonly SelectedImage[]>([]);
  readonly busy = signal(false);
  readonly message = signal('');
  private generation = 0;
  constructor(private readonly transport: UploadTransport) {}
  add(blob: Blob): void {
    this.files.update((files) => [
      ...files,
      {
        id: crypto.randomUUID(),
        blob,
        preview: URL.createObjectURL(blob),
        phase: 'ready',
      },
    ]);
  }
  remove(id: string): void {
    if (this.busy()) return;
    const file = this.files().find((file) => file.id === id);
    if (file) URL.revokeObjectURL(file.preview);
    this.files.update((files) => files.filter((file) => file.id !== id));
  }
  clear(): void {
    this.generation++;
    for (const file of this.files()) URL.revokeObjectURL(file.preview);
    this.files.set([]);
    this.busy.set(false);
    this.message.set('');
  }
  private phase(id: string, phase: UploadPhase): void {
    this.files.update((files) =>
      files.map((file) => (file.id === id ? { ...file, phase } : file)),
    );
  }
  /**
   * A 409 ID conflict is permanent for that ID (held, expired or another
   * file's): the next explicit send uses a fresh ID. Unclear or missing
   * uploads keep theirs, so a resend stays idempotent on the server.
   */
  private renew(id: string): void {
    this.files.update((files) =>
      files.map((file) =>
        file.id === id
          ? { ...file, id: crypto.randomUUID(), phase: 'rejected' }
          : file,
      ),
    );
  }
  /** Explicit „Uploads senden“: new and rejected files, never unclear ones. */
  async send(language: Language = 'de'): Promise<void> {
    await this.upload(['ready', 'rejected'], language);
  }
  /**
   * Explicit „Erneut senden“ after a GET 404: same imageId, so a late
   * original upload and this one meet the idempotent server PUT (same
   * uploader, stream and SHA-256) instead of creating a second image.
   */
  async resend(language: Language = 'de'): Promise<void> {
    await this.upload(['missing'], language);
  }
  private async upload(
    phases: readonly UploadPhase[],
    language: Language = 'de',
  ): Promise<void> {
    if (this.busy() || !navigator.onLine) return;
    const generation = this.generation;
    this.busy.set(true);
    try {
      for (const file of this.files()) {
        if (!phases.includes(file.phase)) continue;
        try {
          await this.transport.put(file.id, file.blob);
          if (generation !== this.generation) return;
          this.phase(file.id, 'uploaded');
        } catch (error) {
          if (generation !== this.generation) return;
          if (this.transport.conflict(error)) this.renew(file.id);
          else
            this.phase(
              file.id,
              this.transport.rejected(error) ? 'rejected' : 'unclear',
            );
          throw error;
        }
      }
      this.message.set(this.summary(language));
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
  private summary(language: Language): string {
    const files = this.files();
    if (files.some((file) => file.phase === 'unclear'))
      return language === 'en'
        ? 'Not sure the images arrived. Please tap "Check uploads".'
        : 'Unklar, ob die Bilder angekommen sind. Bitte „Uploads prüfen“ tippen.';
    if (files.some((file) => file.phase === 'missing'))
      return language === 'en'
        ? 'An image didn\'t arrive. Please tap "Resend".'
        : 'Ein Bild ist nicht angekommen. Bitte „Erneut senden“ tippen.';
    // #293: a successful upload needs no message.
    return '';
  }
  /**
   * GET of each unclear upload: success confirms it; 404 means it has not
   * landed (yet) – offered for an explicit same-ID resend, never replayed
   * automatically. Other failures keep it unclear.
   */
  async check(language: Language = 'de'): Promise<void> {
    if (this.busy() || !navigator.onLine) return;
    const generation = this.generation;
    this.busy.set(true);
    try {
      for (const file of this.files()) {
        if (file.phase !== 'unclear') continue;
        try {
          await this.transport.check(file.id);
        } catch (error) {
          if (generation !== this.generation) return;
          if (!this.transport.absent(error)) throw error;
          this.phase(file.id, 'missing');
          continue;
        }
        if (generation !== this.generation) return;
        this.phase(file.id, 'uploaded');
      }
      this.message.set(this.summary(language));
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
