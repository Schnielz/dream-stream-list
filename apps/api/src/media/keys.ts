import {
  IMAGE_VARIANTS,
  isImageId,
  isImageStreamId,
  type ImageVariant,
} from '@dream-stream/contracts';

/**
 * Object keys and cache names come from validated IDs only (ADR-31 §1):
 * `streams/{streamId}/{imageId}/{full|thumb}.webp`. Anything else throws
 * before a key exists, so no client value can reach a path.
 */
export const OBJECT_PREFIX = 'streams/';

export function isImageVariant(value: unknown): value is ImageVariant {
  return (IMAGE_VARIANTS as readonly unknown[]).includes(value);
}

export function assertImageAddress(streamId: string, imageId: string): void {
  if (!isImageStreamId(streamId) || !isImageId(imageId))
    throw new Error('Image address is invalid.');
}

export function objectKey(
  streamId: string,
  imageId: string,
  variant: ImageVariant,
): string {
  assertImageAddress(streamId, imageId);
  if (!isImageVariant(variant)) throw new Error('Unknown image variant.');
  return `${OBJECT_PREFIX}${streamId}/${imageId}/${variant}.webp`;
}

/** The pair behind a listed key, or `null` for anything else in the bucket. */
export function parseObjectKey(
  key: string,
): { streamId: string; imageId: string; variant: ImageVariant } | null {
  const match = /^streams\/([^/]+)\/([^/]+)\/(full|thumb)\.webp$/u.exec(key);
  if (!match || !isImageStreamId(match[1]) || !isImageId(match[2])) return null;
  return {
    streamId: match[1],
    imageId: match[2],
    variant: match[3] as ImageVariant,
  };
}
