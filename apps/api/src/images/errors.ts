import type { ImageErrorCode } from '@dream-stream/contracts';

/**
 * Errors of the image routes with their status and contract code
 * (`imageApiErrorSchema`). Messages are fixed texts: never a file name,
 * object key, endpoint or credential (ADR-31 §2).
 */
export class ImageRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: ImageErrorCode | 'INVALID_REQUEST',
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ImageRouteError';
  }
}

export const imageErrors = {
  notFound: () => new ImageRouteError(404, 'NOT_FOUND', 'Image not found.'),
  idConflict: () =>
    new ImageRouteError(409, 'IMAGE_ID_CONFLICT', 'Image ID is not available.'),
  quotaExceeded: () =>
    new ImageRouteError(409, 'QUOTA_EXCEEDED', 'Image quota exceeded.'),
  unsupported: () =>
    new ImageRouteError(415, 'IMAGE_UNSUPPORTED', 'Unsupported image type.'),
  invalid: () => new ImageRouteError(422, 'IMAGE_INVALID', 'Invalid image.'),
  tooLarge: () =>
    new ImageRouteError(413, 'INVALID_REQUEST', 'Request body is too large.'),
  busy: () => new ImageRouteError(503, 'BUSY', 'Too many uploads at once.', 5),
  storageUnavailable: () =>
    new ImageRouteError(
      503,
      'IMAGE_STORAGE_UNAVAILABLE',
      'Image storage is unavailable.',
    ),
  timeout: () =>
    new ImageRouteError(408, 'REQUEST_TIMEOUT', 'Upload took too long.'),
} as const;

/** Quota check inside the commit transaction failed. */
export class ImageQuotaExceededError extends Error {}
/**
 * A primary-key collision at commit although the ID was reserved: an
 * invariant violation (ADR-31 §6 step 6) – `500`, never a `DELETE`.
 */
export class ImageIdInvariantError extends Error {}
