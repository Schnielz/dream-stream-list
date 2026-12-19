import { IMAGE_LIMITS, type Language } from '@dream-stream/contracts';

const MAX_PIXELS = 24_000_000;
/** JPEG SOF markers usually follow EXIF/ICC within the first few 100 KB. */
const HEADER_BYTES = 512 * 1024;

export interface ImageDimensions {
  readonly width: number;
  readonly height: number;
}

/**
 * Pixel size from the file header (PNG IHDR, WebP VP8/VP8L/VP8X, JPEG SOF)
 * without decoding; null when not found in the given bytes. Rotation by
 * EXIF orientation does not change the pixel count checked here.
 */
export function headerDimensions(bytes: Uint8Array): ImageDimensions | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (start: number, length: number) =>
    String.fromCharCode(...bytes.subarray(start, start + length));
  if (bytes.length >= 24 && ascii(12, 4) === 'IHDR')
    return { width: view.getUint32(16), height: view.getUint32(20) };
  if (bytes.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4);
    if (chunk === 'VP8 ')
      return {
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
    if (chunk === 'VP8L') {
      const bits = view.getUint32(21, true);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      };
    }
    const u24 = (at: number) =>
      bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);
    if (chunk === 'VP8X') return { width: u24(24) + 1, height: u24(27) + 1 };
    return null;
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset++;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const sof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (sof)
      return {
        height: view.getUint16(offset + 5),
        width: view.getUint16(offset + 7),
      };
    if (marker === 0xd9 || marker === 0xda) return null;
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}

/** Lazy client-side load shedding; the server still validates and re-encodes. */
export async function prepareImage(
  file: File,
  language: Language = 'de',
): Promise<Blob> {
  const en = language === 'en';
  if (file.size === 0 || file.size > 25 * 1024 * 1024)
    throw new Error(
      en
        ? 'Please choose an image file up to 25 MB.'
        : 'Bitte eine Bilddatei bis 25 MB auswählen.',
    );
  const header = new Uint8Array(
    await file.slice(0, HEADER_BYTES).arrayBuffer(),
  );
  const bytes = header.subarray(0, 12);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every(
    (byte, i) => bytes[i] === byte,
  );
  const webp =
    String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (!jpeg && !png && !webp)
    throw new Error(
      en
        ? 'This file format is not supported.'
        : 'Dieses Dateiformat wird nicht unterstützt.',
    );
  // Refuse oversized images before the full decode (memory on phones);
  // a header that cannot be read falls back to the check after decoding.
  const size = headerDimensions(header);
  if (size && size.width * size.height > MAX_PIXELS)
    throw new Error(
      en
        ? 'The image is too large (24 megapixels at most).'
        : 'Das Bild ist zu groß (höchstens 24 Megapixel).',
    );
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(
      en
        ? "This image can't be read. Please choose a different file."
        : 'Das Bild kann nicht gelesen werden. Bitte eine andere Datei wählen.',
    );
  }
  try {
    if (bitmap.width * bitmap.height > MAX_PIXELS)
      throw new Error(
        en
          ? 'The image is too large (24 megapixels at most).'
          : 'Das Bild ist zu groß (höchstens 24 Megapixel).',
      );
    const factor = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * factor));
    canvas.height = Math.max(1, Math.round(bitmap.height * factor));
    const context = canvas.getContext('2d');
    if (!context)
      throw new Error(
        en
          ? "This browser can't process images."
          : 'Bildverarbeitung ist in diesem Browser nicht verfügbar.',
      );
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.82),
    );
    canvas.width = canvas.height = 0;
    if (!blob || blob.size > IMAGE_LIMITS.maxUploadBytes)
      throw new Error(
        en
          ? 'The resized image exceeds 10 MB. Please choose a smaller image.'
          : 'Das verkleinerte Bild überschreitet 10 MB. Bitte ein kleineres Bild wählen.',
      );
    return blob;
  } finally {
    bitmap.close();
  }
}
