/**
 * Identifies a raster image by its bytes (never by the server's claim) and
 * reads its size. SVG and anything unknown is refused: it could carry script.
 */

export interface ImageInfo {
  readonly contentType: string;
  /** 0 when the format does not tell cheaply (AVIF). */
  readonly width: number;
  readonly height: number;
}

export function imageInfo(data: Uint8Array): ImageInfo | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const at = (offset: number, ...bytes: number[]) =>
    bytes.every((byte, index) => data[offset + index] === byte);
  const ascii = (offset: number, text: string) =>
    at(offset, ...[...text].map((char) => char.charCodeAt(0)));
  if (data.length < 12) return null;

  if (
    at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) &&
    data.length >= 24
  )
    return {
      contentType: 'image/png',
      width: view.getUint32(16),
      height: view.getUint32(20),
    };
  if (ascii(0, 'GIF8'))
    return {
      contentType: 'image/gif',
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
    };
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP') && data.length >= 30) {
    const kind = String.fromCharCode(...data.subarray(12, 16));
    if (kind === 'VP8 ')
      return {
        contentType: 'image/webp',
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
    if (kind === 'VP8L') {
      const bits = view.getUint32(21, true);
      return {
        contentType: 'image/webp',
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      };
    }
    if (kind === 'VP8X')
      return {
        contentType: 'image/webp',
        width: 1 + (data[24]! | (data[25]! << 8) | (data[26]! << 16)),
        height: 1 + (data[27]! | (data[28]! << 8) | (data[29]! << 16)),
      };
    return { contentType: 'image/webp', width: 0, height: 0 };
  }
  if (at(0, 0xff, 0xd8)) {
    let offset = 2;
    while (offset + 9 < data.length) {
      if (data[offset] !== 0xff) return null;
      const marker = data[offset + 1]!;
      if (marker === 0xff) {
        offset++;
        continue;
      }
      const length = view.getUint16(offset + 2);
      // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC).
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      )
        return {
          contentType: 'image/jpeg',
          width: view.getUint16(offset + 7),
          height: view.getUint16(offset + 5),
        };
      offset += 2 + length;
    }
    return { contentType: 'image/jpeg', width: 0, height: 0 };
  }
  if (ascii(4, 'ftyp') && (ascii(8, 'avif') || ascii(8, 'avis')))
    return { contentType: 'image/avif', width: 0, height: 0 };
  if (at(0, 0, 0, 1, 0) && data.length >= 22)
    return {
      contentType: 'image/x-icon',
      width: data[6] || 256,
      height: data[7] || 256,
    };
  return null;
}
