// Copied from ECMS Pro apps/api/test/helpers/images.ts (commit 22554e87), unchanged.
/**
 * Tiny image files for the logo specs: a real PNG (zlib-compressed RGBA, decodable by any viewer), and the headers of
 * a JPEG and of the three WebP flavours (enough bytes for the sniffer, which reads no further).
 */
import { crc32, deflateSync } from 'node:zlib';

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/** A w×h RGBA PNG; `pixel(x, y)` gives [r, g, b, a] (default: a red disc on white). */
export function png(w: number, h: number, pixel?: (x: number, y: number) => [number, number, number, number]): Buffer {
  const px = pixel ?? ((x, y) => ((x - w / 2) ** 2 + (y - h / 2) ** 2 < (Math.min(w, h) / 3) ** 2 ? [200, 30, 40, 255] : [255, 255, 255, 255]));
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < w; x++) raw.set(px(x, y), row + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** SOI, an APP0 (JFIF) segment, then a frame header `sof` (0xc0 baseline, 0xc2 progressive…) of w×h, then EOI. */
export function jpeg(w: number, h: number, sof = 0xc0): Buffer {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const frame = [0xff, sof, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  return Buffer.from([0xff, 0xd8, ...app0, 0xff, 0xff /* a fill byte */, ...frame.slice(1), 0xff, 0xd9]);
}

function riff(fourcc: string, payload: number[]): Buffer {
  const data = Buffer.from(payload);
  const head = Buffer.alloc(20);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(12 + data.length, 4);
  head.write('WEBP', 8, 'ascii');
  head.write(fourcc, 12, 'ascii');
  head.writeUInt32LE(data.length, 16);
  return Buffer.concat([head, data, Buffer.alloc(16)]);
}

/** Lossy WebP (VP8 key frame header). */
export function webpVp8(w: number, h: number): Buffer {
  return riff('VP8 ', [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, w & 0xff, (w >> 8) & 0x3f, h & 0xff, (h >> 8) & 0x3f]);
}

/** Lossless WebP (VP8L: 0x2f, then 14-bit width − 1 and height − 1). */
export function webpVp8l(w: number, h: number): Buffer {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return riff('VP8L', [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff]);
}

/** Extended WebP (VP8X: flags, reserved, 24-bit canvas width − 1 and height − 1). */
export function webpVp8x(w: number, h: number): Buffer {
  const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
  return riff('VP8X', [0x10, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);
}
