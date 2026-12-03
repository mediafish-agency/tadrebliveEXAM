// Copied from ECMS Pro apps/api/src/core/media/image.ts (commit 22554e87), unchanged.
/**
 * What an uploaded CMS image really is, from its bytes (never the file name or the client's Content-Type), and the same
 * bytes with their metadata removed (docs/SAAS-DESIGN.md §5.3 "Media library"). Generalizes modules/settings/logo-image.ts
 * (same sniffing rules) for the media library: PNG / JPEG / WebP only (no SVG, GIF, BMP, HTML…), and
 *  - JPEG: every APPn segment (Exif, XMP, ICC, IPTC / Photoshop…), COM and any reserved / extension segment is
 *    dropped — only the segments that draw the image stay (SOF0–2, DHT, DQT, DRI, SOS and the scans), plus a JFIF APP0
 *    without a thumbnail and the 12-byte Adobe APP14 (it tells decoders the colour transform); bytes after EOI are
 *    dropped;
 *  - PNG: only the chunks needed to draw the image are kept (IHDR, PLTE, IDAT, IEND, tRNS and the colour-space chunks
 *    gAMA / cHRM / sRGB / sBIT / bKGD / pHYs / cICP); tEXt / iTXt / zTXt / eXIf / tIME / iCCP and anything unknown go,
 *    every kept chunk's CRC is checked, bytes after IEND are dropped; an animated PNG (acTL) is refused;
 *  - WebP: EXIF, XMP and ICCP chunks go (and their VP8X flags are cleared), only VP8X / ALPH / VP8 / VP8L stay; an
 *    animated WebP and a VP8X canvas that is not the bitstream's own size are refused; bytes after the RIFF size are
 *    dropped.
 * A file whose structure does not parse is refused rather than passed through. Pure (unit-tested in test/media).
 */
import { crc32 } from 'node:zlib';
import type { CmsMediaMime } from '@exam/shared';

export interface SniffedImage {
  mime: CmsMediaMime;
  width: number;
  height: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const ascii = (buf: Uint8Array, at: number, text: string): boolean =>
  buf.length >= at + text.length && [...text].every((ch, i) => buf[at + i] === ch.charCodeAt(0));
const u16be = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number): number => ((b[at]! << 24) >>> 0) + ((b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!);
const u16le = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const u32le = (b: Uint8Array, at: number): number => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

const sized = (mime: CmsMediaMime, width: number, height: number): SniffedImage | null =>
  width > 0 && height > 0 ? { mime, width, height } : null;

/* ------------------------------------------------------------------ sniffing */

function sniffPng(b: Uint8Array): SniffedImage | null {
  if (b.length < 24 || !PNG_SIGNATURE.every((x, i) => b[i] === x)) return null;
  // the first chunk is always IHDR, 13 bytes: width, height (big endian), …
  if (u32be(b, 8) !== 13 || !ascii(b, 12, 'IHDR')) return null;
  return sized('image/png', u32be(b, 16), u32be(b, 20));
}

/** Markers without a length field: TEM, RST0–7, SOI. */
const STANDALONE = new Set([0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8]);
/** Baseline, extended sequential, progressive (Huffman): what every browser decodes. */
const SOF = new Set([0xc0, 0xc1, 0xc2]);
/** Another frame coding (lossless, hierarchical, arithmetic): refused. DHT (c4), JPG (c8) and DAC (cc) are not frames. */
const otherSof = (m: number): boolean => m >= 0xc3 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
/** The segments a Huffman-coded JPEG is drawn from (besides the kept APP0 / APP14): SOF0–2, DHT, SOS, DQT, DRI. */
const JPEG_KEEP = new Set([0xc0, 0xc1, 0xc2, 0xc4, 0xda, 0xdb, 0xdd]);

function sniffJpeg(b: Uint8Array): SniffedImage | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let at = 2;
  while (at < b.length) {
    if (b[at] !== 0xff) return null;
    while (at < b.length && b[at] === 0xff) at++; // fill bytes
    if (at >= b.length) return null;
    const marker = b[at]!;
    at++;
    if (STANDALONE.has(marker)) continue;
    // end of image or start of scan before any frame header, or another SOF coding
    if (marker === 0xd9 || marker === 0xda || otherSof(marker)) return null;
    if (at + 2 > b.length) return null;
    const len = u16be(b, at);
    if (len < 2) return null;
    if (SOF.has(marker)) {
      // length(2) precision(1) height(2) width(2)
      if (len < 7 || at + 7 > b.length) return null;
      return sized('image/jpeg', u16be(b, at + 5), u16be(b, at + 3));
    }
    at += len;
  }
  return null;
}

function sniffWebp(b: Uint8Array): SniffedImage | null {
  if (b.length < 30 || !ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WEBP')) return null;
  if (ascii(b, 12, 'VP8 ')) {
    // frame tag (3) then the key frame start code 9d 01 2a, then 14-bit width / height
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return sized('image/webp', u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff);
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
    return sized('image/webp', (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (ascii(b, 12, 'VP8X')) return sized('image/webp', u24le(b, 24) + 1, u24le(b, 27) + 1);
  return null;
}

/** The image's type and pixel size from its bytes, or null when it is not a PNG / JPEG / WebP we accept. */
export function sniffMediaImage(buf: Uint8Array): SniffedImage | null {
  return sniffPng(buf) ?? sniffJpeg(buf) ?? sniffWebp(buf);
}

/* ------------------------------------------------------------------ metadata stripping */

export type StripFailure = 'malformed' | 'animated';
export type StripResult = { ok: true; bytes: Buffer; removed: string[] } | { ok: false; code: StripFailure };

const fail = (code: StripFailure): StripResult => ({ ok: false, code });

/** APPn / COM names for the `removed` list (diagnostics and tests). */
function jpegSegmentName(marker: number, payload: Uint8Array): string {
  if (marker === 0xfe) return 'COM';
  const id = Buffer.from(payload.subarray(0, 32)).toString('latin1');
  if (marker === 0xe1 && id.startsWith('Exif\0')) return 'APP1:Exif';
  if (marker === 0xe1 && id.startsWith('http://ns.adobe.com/xap/')) return 'APP1:XMP';
  if (marker === 0xe2 && id.startsWith('ICC_PROFILE\0')) return 'APP2:ICC';
  if (marker === 0xed) return 'APP13:IPTC';
  return `APP${marker - 0xe0}`;
}

/** JFIF APP0 without a thumbnail (14 bytes of payload) and the fixed 12-byte Adobe APP14: no personal data, kept. */
function keepJpegApp(marker: number, payload: Uint8Array): boolean {
  if (marker === 0xe0) return payload.length === 14 && ascii(payload, 0, 'JFIF\0');
  if (marker === 0xee) return payload.length === 12 && ascii(payload, 0, 'Adobe');
  return false;
}

function stripJpeg(b: Buffer): StripResult {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return fail('malformed');
  const out: Buffer[] = [b.subarray(0, 2)];
  const removed: string[] = [];
  let at = 2;
  let frame = false;
  let scans = 0;
  for (;;) {
    if (at >= b.length) {
      // a scan that runs to the end of the file without EOI: close it (every decoder accepts the result)
      if (!scans) return fail('malformed');
      out.push(Buffer.from([0xff, 0xd9]));
      break;
    }
    if (b[at] !== 0xff) return fail('malformed');
    while (at < b.length && b[at] === 0xff) at++; // fill bytes
    if (at >= b.length) return fail('malformed');
    const marker = b[at]!;
    at++;
    if (marker === 0xd9) {
      if (!scans) return fail('malformed');
      out.push(Buffer.from([0xff, 0xd9])); // anything after EOI (an appended archive…) is dropped
      break;
    }
    if (marker === 0xd8 || marker === 0x00) return fail('malformed');
    if (STANDALONE.has(marker)) {
      out.push(Buffer.from([0xff, marker]));
      continue;
    }
    if (at + 2 > b.length) return fail('malformed');
    const len = u16be(b, at);
    const end = at + len;
    if (len < 2 || end > b.length) return fail('malformed');
    const payload = b.subarray(at + 2, end);
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) {
      if (keepJpegApp(marker, payload)) out.push(b.subarray(at - 2, end));
      else removed.push(jpegSegmentName(marker, payload));
      at = end;
      continue;
    }
    if (otherSof(marker)) return fail('malformed');
    if (!JPEG_KEEP.has(marker)) {
      // a reserved / extension segment (JPGn, DHP, EXP, DNL…): nothing a browser needs to draw the image, and room for
      // arbitrary bytes — dropped like the metadata
      removed.push(`0x${marker.toString(16).toUpperCase()}`);
      at = end;
      continue;
    }
    if (SOF.has(marker)) frame = true;
    out.push(b.subarray(at - 2, end));
    at = end;
    if (marker !== 0xda) continue;
    // start of scan: the entropy-coded data runs to the next marker (FF00 = a stuffed byte, FFD0–FFD7 = restart)
    if (!frame) return fail('malformed');
    scans++;
    let i = at;
    while (i < b.length) {
      if (b[i] === 0xff && i + 1 < b.length) {
        const next = b[i + 1]!;
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          i += 2;
          continue;
        }
        break;
      }
      i++;
    }
    out.push(b.subarray(at, i));
    at = i;
  }
  return { ok: true, bytes: Buffer.concat(out), removed };
}

/** Chunks a PNG needs to be drawn as intended; everything else is metadata or unknown and is dropped. */
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'bKGD', 'pHYs', 'cICP']);

function stripPng(b: Buffer): StripResult {
  if (b.length < 8 || !PNG_SIGNATURE.equals(b.subarray(0, 8))) return fail('malformed');
  const out: Buffer[] = [PNG_SIGNATURE];
  const removed: string[] = [];
  let at = 8;
  let first = true;
  let idat = false;
  for (;;) {
    if (at + 12 > b.length) return fail('malformed'); // no IEND
    const len = u32be(b, at);
    const end = at + 12 + len;
    if (len > 0x7fffffff || end > b.length) return fail('malformed');
    const type = b.subarray(at + 4, at + 8).toString('latin1');
    if (!/^[A-Za-z]{4}$/.test(type)) return fail('malformed');
    if (first && type !== 'IHDR') return fail('malformed');
    first = false;
    if (type === 'acTL') return fail('animated');
    if (PNG_KEEP.has(type)) {
      if ((crc32(b.subarray(at + 4, at + 8 + len)) >>> 0) !== u32be(b, at + 8 + len)) return fail('malformed');
      if (type === 'IDAT') idat = true;
      out.push(b.subarray(at, end));
    } else {
      removed.push(type);
    }
    at = end;
    if (type === 'IEND') break; // anything after IEND is dropped
  }
  if (!idat) return fail('malformed');
  return { ok: true, bytes: Buffer.concat(out), removed };
}

/** VP8X flag bits (WebP container spec). */
const VP8X = { icc: 0x20, alpha: 0x10, exif: 0x08, xmp: 0x04, animation: 0x02 } as const;

function riffChunk(fourcc: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

/** The pixel size a VP8 (lossy key frame) / VP8L (lossless) bitstream declares, or null when its header does not parse. */
function bitstreamSize(fourcc: string, d: Uint8Array): { width: number; height: number } | null {
  if (fourcc === 'VP8 ') {
    if (d.length < 10 || d[3] !== 0x9d || d[4] !== 0x01 || d[5] !== 0x2a) return null;
    return { width: u16le(d, 6) & 0x3fff, height: u16le(d, 8) & 0x3fff };
  }
  if (d.length < 5 || d[0] !== 0x2f) return null;
  const bits = u32le(d, 1);
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

function stripWebp(b: Buffer): StripResult {
  if (b.length < 20 || !ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WEBP')) return fail('malformed');
  const riffEnd = 8 + u32le(b, 4);
  if (riffEnd > b.length || riffEnd < 20) return fail('malformed');
  const chunks: { fourcc: string; data: Buffer }[] = [];
  let at = 12;
  while (at < riffEnd) {
    if (at + 8 > riffEnd) return fail('malformed');
    const fourcc = b.subarray(at, at + 4).toString('latin1');
    const size = u32le(b, at + 4);
    const end = at + 8 + size;
    if (end > riffEnd) return fail('malformed');
    chunks.push({ fourcc, data: b.subarray(at + 8, end) });
    at = end + (size & 1);
  }
  const head = chunks[0];
  if (!head) return fail('malformed');
  const removed: string[] = [];
  const kept: Buffer[] = [];
  const images = chunks.filter((c) => c.fourcc === 'VP8 ' || c.fourcc === 'VP8L');
  if (head.fourcc === 'VP8 ' || head.fourcc === 'VP8L') {
    // simple format: the bitstream is the whole file
    if (chunks.length > 1) removed.push(...chunks.slice(1).map((c) => c.fourcc.trim()));
    kept.push(riffChunk(head.fourcc, head.data));
  } else if (head.fourcc === 'VP8X') {
    if (head.data.length !== 10) return fail('malformed');
    const flags = head.data[0]!;
    if (flags & VP8X.animation || chunks.some((c) => c.fourcc === 'ANIM' || c.fourcc === 'ANMF')) return fail('animated');
    if (images.length !== 1) return fail('malformed');
    // the canvas (what was sized and checked against the limits) must be the bitstream's own size: decoders refuse
    // anything else, and a small canvas around a huge bitstream is how a decompression bomb would pass the size check
    const own = bitstreamSize(images[0]!.fourcc, images[0]!.data);
    if (!own || own.width !== u24le(head.data, 4) + 1 || own.height !== u24le(head.data, 7) + 1) return fail('malformed');
    const vp8x = Buffer.from(head.data);
    vp8x[0] = flags & ~(VP8X.icc | VP8X.exif | VP8X.xmp);
    kept.push(riffChunk('VP8X', vp8x));
    for (const c of chunks.slice(1)) {
      if (c.fourcc === 'ALPH' || c.fourcc === 'VP8 ' || c.fourcc === 'VP8L') kept.push(riffChunk(c.fourcc, c.data));
      else removed.push(c.fourcc.trim());
    }
  } else {
    return fail('malformed');
  }
  const body = Buffer.concat(kept);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WEBP', 8, 'latin1');
  return { ok: true, bytes: Buffer.concat([riff, body]), removed };
}

/** The image without its metadata (or why it was refused). `mime` is the sniffed type. */
export function stripMetadata(buf: Buffer, mime: CmsMediaMime): StripResult {
  if (mime === 'image/jpeg') return stripJpeg(buf);
  if (mime === 'image/png') return stripPng(buf);
  return stripWebp(buf);
}

/* ------------------------------------------------------------------ the whole check */

export type MediaImageCheck =
  | { ok: true; image: SniffedImage; bytes: Buffer; removed: string[] }
  | { ok: false; reason: 'type' | 'animated' | 'malformed' };

/**
 * Sniff, strip and re-sniff: the stored bytes are the stripped ones, and their header must still describe the same
 * image (a stripper that ever produced something else is caught here, not by a visitor's browser).
 */
export function checkMediaImage(buf: Buffer): MediaImageCheck {
  const image = sniffMediaImage(buf);
  if (!image) return { ok: false, reason: 'type' };
  const stripped = stripMetadata(buf, image.mime);
  if (!stripped.ok) return { ok: false, reason: stripped.code };
  const again = sniffMediaImage(stripped.bytes);
  if (!again || again.mime !== image.mime || again.width !== image.width || again.height !== image.height) return { ok: false, reason: 'malformed' };
  return { ok: true, image, bytes: stripped.bytes, removed: stripped.removed };
}
