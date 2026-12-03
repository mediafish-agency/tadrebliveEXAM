// Copied from ECMS Pro apps/api/test/media/image.spec.ts (commit 22554e87), changed: imports (media/ here).
/**
 * The media library's file checks (core/media/image.ts, media.service.ts prepareUpload, storage.ts paths), on real
 * sample files made with Pillow (fixtures/make-fixtures.py: JPEG with Exif + GPS, XMP, ICC, IPTC and a comment; a
 * progressive JPEG; a JPEG with an archive appended; WebP with EXIF / XMP / ICCP, lossy, lossless and with alpha; an
 * animated WebP) and PNGs built here with every metadata chunk:
 *  - sniffing by bytes: PNG / JPEG / WebP only (SVG, GIF, HTML, arithmetic JPEG refused);
 *  - stripping: the metadata is gone, the image data is byte-identical, the result sniffs as the same image,
 *    stripping is idempotent, trailing bytes are dropped; animation and broken structure are refused;
 *  - upload limits: 2 MB per file, the 2560 px edge, WebP variants of the declared width and the original's aspect,
 *    the 1200×630 JPEG OG crop; content-addressed paths.
 */
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { MEDIA_LIMITS } from '@exam/shared';
import { checkMediaImage, sniffMediaImage, stripMetadata } from '../../src/media/image.js';
import { prepareUpload, type UploadedParts } from '../../src/media/media.service.js';
import { mediaPublicPath, mediaRelPath, relFromPublicPath } from '../../src/media/storage.js';
import { youtubePosterUrl } from '../../src/media/youtube.js';
import { jpeg, png, webpVp8 } from '../helpers/images.js';

const fixture = (name: string): Buffer => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const has = (b: Buffer, text: string): boolean => b.includes(Buffer.from(text, 'latin1'));

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/** A real PNG with every metadata chunk the stripper must drop, inserted after IHDR. */
function pngWithMetadata(extra: Buffer[] = []): Buffer {
  const base = png(16, 12);
  const ihdrEnd = 8 + 12 + 13;
  const meta = [
    pngChunk('tEXt', Buffer.from('Author\0Jane Photographer', 'latin1')),
    pngChunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0', 'latin1'), deflateSync(Buffer.from('shot at home'))])),
    pngChunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta>Jane</x:xmpmeta>', 'latin1')),
    pngChunk('eXIf', Buffer.from('MM\0*\0\0\0\x08GPSDATA', 'latin1')),
    pngChunk('tIME', Buffer.from([0x07, 0xea, 10, 8, 12, 0, 0])),
    pngChunk('iCCP', Buffer.concat([Buffer.from('Jane laptop profile\0\0', 'latin1'), deflateSync(Buffer.alloc(64))])),
    pngChunk('gAMA', Buffer.from([0, 0, 0xb1, 0x8f])),
    ...extra,
  ];
  return Buffer.concat([base.subarray(0, ihdrEnd), ...meta, base.subarray(ihdrEnd)]);
}

function codeOf(fn: () => unknown): { status: number; code: string; details: Record<string, unknown> } {
  try {
    fn();
  } catch (e) {
    if (e instanceof HttpException) {
      const body = e.getResponse() as { code: string; details: Record<string, unknown> };
      return { status: e.getStatus(), code: body.code, details: body.details };
    }
    throw e;
  }
  throw new Error('no error thrown');
}

const parts = (o: Record<string, Buffer>): UploadedParts => Object.fromEntries(Object.entries(o).map(([k, b]) => [k, [{ buffer: b, size: b.length }]]));

describe('sniffMediaImage', () => {
  it('knows PNG, JPEG (baseline, progressive) and WebP (lossy, lossless, extended) by their bytes', () => {
    expect(sniffMediaImage(png(16, 12))).toEqual({ mime: 'image/png', width: 16, height: 12 });
    expect(sniffMediaImage(fixture('exif-gps.jpg'))).toEqual({ mime: 'image/jpeg', width: 64, height: 48 });
    expect(sniffMediaImage(fixture('progressive-exif.jpg'))).toEqual({ mime: 'image/jpeg', width: 80, height: 60 });
    expect(sniffMediaImage(fixture('meta.webp'))).toEqual({ mime: 'image/webp', width: 64, height: 48 });
    expect(sniffMediaImage(fixture('lossless-meta.webp'))).toEqual({ mime: 'image/webp', width: 40, height: 30 });
  });

  it('refuses SVG, GIF, HTML, an arithmetic-coded JPEG and nonsense', () => {
    for (const b of [
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
      Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04', 'latin1'),
      Buffer.from('<!doctype html><script>alert(1)</script>'),
      jpeg(10, 10, 0xc9),
      Buffer.alloc(64),
    ]) expect(sniffMediaImage(b)).toBeNull();
  });
});

describe('stripMetadata: JPEG', () => {
  it('drops Exif (with GPS), XMP, ICC, IPTC and comments; the image data stays byte-identical', () => {
    const src = fixture('exif-gps.jpg');
    expect(has(src, 'Jane Photographer') && has(src, 'ExampleCam') && has(src, 'shot at home')).toBe(true);
    const r = checkMediaImage(src);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.removed).toEqual(expect.arrayContaining(['APP1:Exif', 'APP1:XMP', 'APP2:ICC', 'APP13:IPTC', 'COM']));
    for (const t of ['Exif\0', 'Jane Photographer', 'ExampleCam', 'shot at home', 'http://ns.adobe.com/xap', 'ICC_PROFILE', 'Photoshop 3.0']) expect(has(r.bytes, t)).toBe(false);
    expect(r.image).toEqual({ mime: 'image/jpeg', width: 64, height: 48 });
    expect([...r.bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect([...r.bytes.subarray(-2)]).toEqual([0xff, 0xd9]);
    // everything from the first DQT on (tables, frame, scan) is copied as it was
    const dqt = (b: Buffer) => b.subarray(b.indexOf(Buffer.from([0xff, 0xdb])));
    expect(dqt(r.bytes).equals(dqt(src))).toBe(true);
    // the JFIF header (no thumbnail) is kept
    expect(has(r.bytes, 'JFIF\0')).toBe(true);
    // stripping again changes nothing
    const again = stripMetadata(r.bytes, 'image/jpeg');
    expect(again.ok && again.bytes.equals(r.bytes) && again.removed.length === 0).toBe(true);
  });

  it('keeps a progressive JPEG decodable (every scan) and drops bytes appended after EOI', () => {
    const prog = checkMediaImage(fixture('progressive-exif.jpg'));
    expect(prog.ok && prog.image.width === 80 && has(prog.bytes, 'Jane Photographer') === false).toBe(true);
    const src = fixture('trailing-zip.jpg');
    expect(has(src, 'PK\x03\x04')).toBe(true);
    const r = checkMediaImage(src);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(has(r.bytes, 'PK\x03\x04') || has(r.bytes, 'hidden-archive')).toBe(false);
      expect([...r.bytes.subarray(-2)]).toEqual([0xff, 0xd9]);
    }
  });

  it('drops reserved / extension segments (room for arbitrary bytes) and keeps only what draws the image', () => {
    const src = fixture('exif-gps.jpg');
    const at = src.indexOf(Buffer.from([0xff, 0xdb])); // before the first DQT
    const payload = Buffer.from('smuggled payload <script>', 'latin1');
    const seg = (marker: number) => Buffer.concat([Buffer.from([0xff, marker, 0, payload.length + 2]), payload]);
    const smuggled = Buffer.concat([src.subarray(0, at), seg(0xf0), seg(0xdf), seg(0xc8), src.subarray(at)]);
    const r = checkMediaImage(smuggled);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.removed).toEqual(expect.arrayContaining(['0xF0', '0xDF', '0xC8']));
    expect(has(r.bytes, 'smuggled payload')).toBe(false);
    expect(r.image).toEqual({ mime: 'image/jpeg', width: 64, height: 48 });
  });

  it('refuses a truncated or corrupt JPEG instead of passing it through', () => {
    const src = fixture('exif-gps.jpg');
    expect(stripMetadata(src.subarray(0, 40), 'image/jpeg')).toEqual({ ok: false, code: 'malformed' });
    const broken = Buffer.from(src);
    broken[2] = 0x00; // the first marker
    expect(stripMetadata(broken, 'image/jpeg')).toEqual({ ok: false, code: 'malformed' });
    // a header-only JPEG (no scan) is not an image
    expect(checkMediaImage(jpeg(10, 10)).ok).toBe(false);
  });
});

describe('stripMetadata: WebP', () => {
  it('drops EXIF, XMP and ICCP and clears their VP8X flags', () => {
    const src = fixture('meta.webp');
    const r = checkMediaImage(src);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.removed).toEqual(['ICCP', 'EXIF', 'XMP']);
    expect(has(r.bytes, 'Jane Photographer') || has(r.bytes, 'EXIF') || has(r.bytes, 'XMP ') || has(r.bytes, 'ICCP')).toBe(false);
    expect(r.bytes.subarray(12, 16).toString('latin1')).toBe('VP8X');
    expect(r.bytes[20]! & 0x2c).toBe(0);
    expect(r.bytes.readUInt32LE(4)).toBe(r.bytes.length - 8);
    // the bitstream is untouched
    const vp8 = (b: Buffer) => b.subarray(b.indexOf(Buffer.from('VP8 ', 'latin1')));
    expect(vp8(r.bytes).equals(vp8(src).subarray(0, vp8(r.bytes).length))).toBe(true);
  });

  it('keeps the alpha channel (ALPH + flag) and lossless bitstreams', () => {
    const a = checkMediaImage(fixture('alpha-meta.webp'));
    expect(a.ok).toBe(true);
    if (a.ok) {
      expect(has(a.bytes, 'ALPH')).toBe(true);
      expect(a.bytes[20]! & 0x10).toBe(0x10);
    }
    const l = checkMediaImage(fixture('lossless-meta.webp'));
    expect(l.ok && has(l.bytes, 'VP8L') && !has(l.bytes, 'EXIF')).toBe(true);
  });

  it('refuses an animated WebP and a RIFF size beyond the file', () => {
    expect(checkMediaImage(fixture('anim.webp'))).toEqual({ ok: false, reason: 'animated' });
    const src = Buffer.from(fixture('meta.webp'));
    src.writeUInt32LE(src.length * 2, 4);
    expect(stripMetadata(src, 'image/webp')).toEqual({ ok: false, code: 'malformed' });
  });

  it('refuses a VP8X canvas that is not the bitstream\'s own size (a small canvas around a huge bitstream)', () => {
    for (const name of ['meta.webp', 'lossless-meta.webp']) {
      const src = Buffer.from(fixture(name));
      expect(checkMediaImage(src).ok, name).toBe(true);
      // 64×48 / 40×30 bitstream, canvas declared 16×16: sniffing alone would size it 16×16
      src.writeUIntLE(15, 24, 3);
      src.writeUIntLE(15, 27, 3);
      expect(sniffMediaImage(src), name).toMatchObject({ width: 16, height: 16 });
      expect(checkMediaImage(src), name).toEqual({ ok: false, reason: 'malformed' });
    }
  });
});

describe('stripMetadata: PNG', () => {
  it('keeps only the chunks that draw the image, with valid CRCs, and drops what follows IEND', () => {
    const src = Buffer.concat([pngWithMetadata(), Buffer.from('<script>alert(1)</script>')]);
    const r = checkMediaImage(src);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.removed).toEqual(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'iCCP']);
    for (const t of ['Jane', 'tEXt', 'iTXt', 'zTXt', 'eXIf', 'iCCP', '<script>']) expect(has(r.bytes, t)).toBe(false);
    expect(has(r.bytes, 'gAMA')).toBe(true);
    // exactly the original PNG with its gAMA chunk: the pixel data is untouched
    const base = png(16, 12);
    expect(r.bytes.equals(Buffer.concat([base.subarray(0, 33), pngChunk('gAMA', Buffer.from([0, 0, 0xb1, 0x8f])), base.subarray(33)]))).toBe(true);
  });

  it('refuses an animated PNG, a bad CRC and a PNG without IEND', () => {
    expect(checkMediaImage(pngWithMetadata([pngChunk('acTL', Buffer.alloc(8))]))).toEqual({ ok: false, reason: 'animated' });
    const bad = Buffer.from(png(16, 12));
    bad[bad.length - 13] ^= 0xff; // a byte of the IDAT data: its CRC no longer matches
    expect(checkMediaImage(bad)).toEqual({ ok: false, reason: 'malformed' });
    const p = png(16, 12);
    expect(checkMediaImage(p.subarray(0, p.length - 12))).toEqual({ ok: false, reason: 'malformed' });
  });
});

describe('prepareUpload: the server-side limits', () => {
  const wide = png(1280, 720);

  it('stores the stripped original and its variants content-addressed, sorted by width', () => {
    const og = fixture('og-1200x630.jpg');
    const p = prepareUpload(parts({ original: wide, w640: webpVp8(640, 360), og }));
    expect(p.image).toEqual({ mime: 'image/png', width: 1280, height: 720 });
    expect(p.variants.map((v) => [v.w, v.h, v.mime])).toEqual([[640, 360, 'image/webp'], [1280, 720, 'image/png']]);
    expect(p.variants[1]!.path).toBe(`/files/p/${p.sha256.slice(0, 2)}/${p.sha256}-1280.png`);
    expect(p.variants[0]!.path).toBe(`/files/p/${p.sha256.slice(0, 2)}/${p.sha256}-640.webp`);
    expect(p.og).toMatchObject({ w: 1200, h: 630, mime: 'image/jpeg', path: `/files/p/${p.sha256.slice(0, 2)}/${p.sha256}-og.jpg` });
    expect(p.files.find((f) => f.rel.endsWith('-og.jpg'))!.bytes.includes(Buffer.from('Exif\0'))).toBe(false);
  });

  it('refuses a file over 2 MB (413), a missing or unknown original, and an original over 2560 px', () => {
    const big = Buffer.alloc(MEDIA_LIMITS.maxVariantBytes + 1);
    expect(codeOf(() => prepareUpload(parts({ original: big })))).toMatchObject({ status: 413, code: 'cms_media_too_large' });
    expect(codeOf(() => prepareUpload({}))).toMatchObject({ status: 422, code: 'cms_media_invalid', details: { field: 'original', reason: 'required' } });
    expect(codeOf(() => prepareUpload(parts({ original: Buffer.from('<svg/>') })))).toMatchObject({ details: { reason: 'type' } });
    expect(codeOf(() => prepareUpload(parts({ original: fixture('anim.webp') })))).toMatchObject({ details: { reason: 'animated' } });
    expect(codeOf(() => prepareUpload(parts({ original: png(2561, 4) })))).toMatchObject({ details: { field: 'original', reason: 'dimensions' } });
  });

  it('refuses variants of the wrong type, width or aspect, and an OG image that is not a 1200×630 JPEG', () => {
    expect(codeOf(() => prepareUpload(parts({ original: wide, w640: png(640, 360) })))).toMatchObject({ details: { field: 'w640', reason: 'dimensions' } });
    expect(codeOf(() => prepareUpload(parts({ original: wide, w640: webpVp8(600, 338) })))).toMatchObject({ details: { field: 'w640' } });
    expect(codeOf(() => prepareUpload(parts({ original: wide, w640: webpVp8(640, 480) })))).toMatchObject({ details: { field: 'w640' } });
    // a variant as wide as the original is pointless
    expect(codeOf(() => prepareUpload(parts({ original: wide, w1280: webpVp8(1280, 720) })))).toMatchObject({ details: { field: 'w1280' } });
    expect(codeOf(() => prepareUpload(parts({ original: wide, og: png(1200, 630) })))).toMatchObject({ details: { field: 'og', reason: 'dimensions' } });
    expect(codeOf(() => prepareUpload(parts({ original: wide, og: fixture('exif-gps.jpg') })))).toMatchObject({ details: { field: 'og' } });
  });
});

describe('storage paths and the poster URL', () => {
  const sha = 'ab'.padEnd(64, '0');

  it('derives every path from the content address, and maps public paths back only for our own files', () => {
    const rel = mediaRelPath(sha, 640, 'image/webp');
    expect(rel).toBe(`p/ab/${sha}-640.webp`);
    expect(relFromPublicPath(mediaPublicPath(rel))).toBe(rel);
    expect(mediaRelPath(sha, 'og', 'image/jpeg')).toBe(`p/ab/${sha}-og.jpg`);
    for (const p of ['/files/../etc/passwd', `/files/p/ab/${sha}-640.svg`, `/files/p/ab/${sha}-640.webp?x=1`, '/media/x.woff2', `/files/p/zz/${sha}-1.png`]) {
      expect(relFromPublicPath(p)).toBeNull();
    }
    expect(() => mediaRelPath('../../etc', 1, 'image/png')).toThrow();
  });

  it('builds the thumbnail URL from an 11-character id only, on i.ytimg.com', () => {
    expect(youtubePosterUrl('dQw4w9WgXcQ')).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    for (const id of ['dQw4w9WgXc', 'dQw4w9WgXcQQ', '../../x?a=b', 'dQw4w9WgX/Q', 'evil.com/xx']) expect(youtubePosterUrl(id)).toBeNull();
  });
});
