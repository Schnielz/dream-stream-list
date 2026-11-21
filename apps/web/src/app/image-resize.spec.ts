import { afterEach, expect, it, vi } from 'vitest';
import { headerDimensions, prepareImage } from './image-resize';

afterEach(() => vi.unstubAllGlobals());

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  bytes.set(
    [...'IHDR'].map((c) => c.charCodeAt(0)),
    12,
  );
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
function jpeg(width: number, height: number): Uint8Array {
  // SOI, an APP1 segment (EXIF placeholder) and SOF0 with the size.
  const app1 = [0xff, 0xe1, 0x00, 0x08, 69, 120, 105, 102, 0, 0];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08];
  const bytes = new Uint8Array([
    0xff,
    0xd8,
    ...app1,
    ...sof,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    3,
    ...new Array<number>(12).fill(0),
  ]);
  return bytes;
}
function webpVp8x(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  const text = (value: string, at: number) =>
    bytes.set(
      [...value].map((c) => c.charCodeAt(0)),
      at,
    );
  text('RIFF', 0);
  text('WEBP', 8);
  text('VP8X', 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(24, (width - 1) & 0xffffff, true);
  view.setUint16(27, (height - 1) & 0xffff, true);
  bytes[29] = ((height - 1) >> 16) & 255;
  return bytes;
}

it('reads the pixel size from PNG, JPEG (after APP segments) and WebP headers', () => {
  expect(headerDimensions(png(6000, 5000))).toEqual({
    width: 6000,
    height: 5000,
  });
  expect(headerDimensions(jpeg(3000, 1600))).toEqual({
    width: 3000,
    height: 1600,
  });
  expect(headerDimensions(webpVp8x(4000, 3000))).toEqual({
    width: 4000,
    height: 3000,
  });
  expect(headerDimensions(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
});

it('refuses more than 24 megapixels from the header, before any decode', async () => {
  const decode = vi.fn(() => Promise.reject(new Error('must not decode')));
  vi.stubGlobal('createImageBitmap', decode);
  for (const bytes of [png(6000, 5000), jpeg(6000, 4001)])
    await expect(
      prepareImage(new File([bytes as BlobPart], 'big', { type: 'image/png' })),
    ).rejects.toThrow('höchstens 24 Megapixel');
  expect(decode).not.toHaveBeenCalled();
  // Within the limit the header lets the (here failing) decode run.
  await expect(
    prepareImage(new File([png(4000, 3000) as BlobPart], 'ok')),
  ).rejects.toThrow('kann nicht gelesen werden');
  expect(decode).toHaveBeenCalledOnce();
});
