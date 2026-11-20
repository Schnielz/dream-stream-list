/**
 * In-memory admission state of the single API process (ADR-31 §2/§6/§8;
 * AGENTS.md: one writer instance). Both are synchronous on purpose: a check
 * and its claim happen without an `await` in between, so Node runs them as
 * one uninterrupted step.
 */

/**
 * Image IDs "in processing": held by an upload from the ID check until its
 * commit or cleanup finished, or by the orphan sweep around one `DELETE`.
 * Whoever does not get the ID answers `409 IMAGE_ID_CONFLICT` (upload) or
 * skips it (sweep). After a crash nothing is held, and the only leftovers
 * are objects without a row, which the sweep removes after 48 h.
 */
export class ImageIdReservations {
  private readonly held = new Set<string>();

  tryReserve(imageId: string): boolean {
    if (this.held.has(imageId)) return false;
    this.held.add(imageId);
    return true;
  }

  has(imageId: string): boolean {
    return this.held.has(imageId);
  }

  release(imageId: string): void {
    this.held.delete(imageId);
  }

  get size(): number {
    return this.held.size;
  }
}

/**
 * Upload slots taken after auth, rate limit and quota pre-check, before the
 * body is read: at most `total` at once and `perAccount` per account
 * (ADR-31 §2: 2 and 1). Released in every end path by the caller.
 */
export class UploadSlots {
  private readonly perAccountInUse = new Map<string, number>();
  private inUse = 0;

  constructor(
    private readonly total = 2,
    private readonly perAccount = 1,
  ) {}

  tryAcquire(accountId: string): (() => void) | null {
    const mine = this.perAccountInUse.get(accountId) ?? 0;
    if (this.inUse >= this.total || mine >= this.perAccount) return null;
    this.inUse++;
    this.perAccountInUse.set(accountId, mine + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inUse--;
      const left = (this.perAccountInUse.get(accountId) ?? 1) - 1;
      if (left <= 0) this.perAccountInUse.delete(accountId);
      else this.perAccountInUse.set(accountId, left);
    };
  }

  get size(): number {
    return this.inUse;
  }
}
