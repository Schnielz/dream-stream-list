import { createHash } from 'node:crypto';
import { Transform, type TransformCallback } from 'node:stream';
import { imageErrors, type ImageRouteError } from './errors.js';

/**
 * The upload body on its way to `media` (ADR-31 §2): counted against the
 * 10-MiB limit, hashed (SHA-256, for idempotent repeats – before any write
 * lock) and bounded by a route-local total and idle timer. It never holds
 * more than the chunk in flight.
 */
export class UploadBody extends Transform {
  private readonly hash = createHash('sha256');
  private bytes = 0;
  private idle: NodeJS.Timeout | undefined;
  private readonly total: NodeJS.Timeout;
  private failure: ImageRouteError | null = null;

  constructor(
    private readonly limit: number,
    totalMilliseconds: number,
    private readonly idleMilliseconds: number,
  ) {
    super();
    this.total = setTimeout(
      () => this.fail(imageErrors.timeout()),
      totalMilliseconds,
    );
    this.armIdle();
  }

  /** Why the body was cut off (413/408), if it was. */
  get failed(): ImageRouteError | null {
    return this.failure;
  }

  get size(): number {
    return this.bytes;
  }

  digest(): string {
    return this.hash.digest('hex');
  }

  fail(error: ImageRouteError): void {
    if (this.failure) return;
    this.failure = error;
    this.stopTimers();
    this.destroy(error);
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: TransformCallback,
  ): void {
    this.bytes += chunk.length;
    if (this.bytes > this.limit) {
      this.fail(imageErrors.tooLarge());
      callback();
      return;
    }
    this.hash.update(chunk);
    this.armIdle();
    callback(null, chunk);
  }

  override _flush(callback: TransformCallback): void {
    this.stopTimers();
    callback();
  }

  override _destroy(
    error: Error | null,
    callback: (error?: Error | null) => void,
  ): void {
    this.stopTimers();
    callback(error);
  }

  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(
      () => this.fail(imageErrors.timeout()),
      this.idleMilliseconds,
    );
  }

  private stopTimers(): void {
    clearTimeout(this.idle);
    clearTimeout(this.total);
  }
}
