import sharp, { type Metadata } from 'sharp';
import { IMAGE_LIMITS, type ImageContentType } from '@dream-stream/contracts';

/**
 * Re-encoding inside the `media` service only (ADR-31 §2): the magic bytes
 * decide the type, the header is checked against the pixel limit before
 * decoding, the output is a fresh WebP without any metadata (EXIF/GPS, ICC,
 * XMP, comments). `withMetadata`/`keep*` are never used. libvips runs with
 * one thread and a small operation cache; callers encode one at a time.
 */
sharp.cache({ memory: 16, files: 0, items: 32 });
sharp.concurrency(1);

export type DetectedImageType = 'jpeg' | 'png' | 'webp';

/** 415: GIF, SVG, HEIC/AVIF, BMP, … or bytes that contradict the header. */
export class UnsupportedImageError extends Error {
  constructor() {
    super('Unsupported image type.');
    this.name = 'UnsupportedImageError';
  }
}
/** 422: not decodable, too many pixels, truncated or otherwise broken. */
export class InvalidImageError extends Error {
  constructor() {
    super('Invalid image.');
    this.name = 'InvalidImageError';
  }
}

export interface EncodedImage {
  readonly full: Buffer;
  readonly thumb: Buffer;
  readonly width: number;
  readonly height: number;
}

const CONTENT_TYPE_OF: Record<DetectedImageType, ImageContentType> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** Magic bytes only; never the client's Content-Type or file name. */
export function detectImageType(bytes: Buffer): DetectedImageType | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  )
    return 'jpeg';
  if (
    bytes.length >= 8 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'png';
  if (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP'
  )
    return 'webp';
  return null;
}

const INPUT_OPTIONS = {
  limitInputPixels: IMAGE_LIMITS.maxInputPixels,
  // One page/frame only: an animated WebP becomes its first frame.
  pages: 1,
  sequentialRead: true,
  failOn: 'error',
} as const;

export async function encodeImage(
  input: Buffer,
  declaredType: string,
): Promise<EncodedImage> {
  const detected = detectImageType(input);
  if (!detected || CONTENT_TYPE_OF[detected] !== declaredType)
    throw new UnsupportedImageError();
  let header: Metadata;
  try {
    header = await sharp(input, INPUT_OPTIONS).metadata();
  } catch {
    throw new InvalidImageError();
  }
  // Pre-check from the header, before any pixel is decoded (pixel bombs).
  if (
    header.format !== detected ||
    !header.width ||
    !header.height ||
    header.width * header.height > IMAGE_LIMITS.maxInputPixels
  )
    throw new InvalidImageError();
  try {
    const full = await sharp(input, INPUT_OPTIONS)
      .autoOrient()
      .toColourspace('srgb')
      .resize({
        width: IMAGE_LIMITS.fullMaxEdge,
        height: IMAGE_LIMITS.fullMaxEdge,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    // The thumbnail comes from the small re-encoded image, not the input.
    const thumb = await sharp(full.data, { failOn: 'error' })
      .resize({
        width: IMAGE_LIMITS.thumbMaxEdge,
        height: IMAGE_LIMITS.thumbMaxEdge,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer();
    return {
      full: full.data,
      thumb,
      width: full.info.width,
      height: full.info.height,
    };
  } catch {
    throw new InvalidImageError();
  }
}

/**
 * Encoding admission (ADR-31 §2): at most `capacity` jobs (one encoding,
 * one waiting, matching the two upload slots in `api`); jobs run strictly
 * one after another. A third concurrent job is refused (`503 BUSY`).
 */
export class EncodeQueue {
  private active = 0;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly capacity = 2) {}

  /** `null` when full; otherwise a release function that must be called. */
  tryEnter(): (() => void) | null {
    if (this.active >= this.capacity) return null;
    this.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
    };
  }

  /** Runs `job` after all earlier jobs settled. */
  run<T>(job: () => Promise<T>): Promise<T> {
    const result = this.tail.then(job, job);
    this.tail = result.catch(() => undefined);
    return result;
  }

  get size(): number {
    return this.active;
  }
}
