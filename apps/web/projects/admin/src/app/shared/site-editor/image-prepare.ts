// Copied from ECMS Pro apps/web/src/app/shared/site-editor/image-prepare.ts (commit 22554e87), unchanged.
/**
 * Media library uploads, prepared in the browser (docs/SAAS-DESIGN.md §5.3 "Media library"; it generalizes
 * features/settings/center/logo-prepare.ts): the browser decodes the file (createImageBitmap: EXIF orientation
 * applied), scales it to at most MEDIA_LIMITS.maxEdgePx (2560) on its longer side and re-encodes it — which drops
 * every byte of metadata the original carried — then makes
 *  - WebP variants at MEDIA_LIMITS.variantWidths (640 / 1280 / 1920; only the widths the image actually reaches), and
 *  - the 1200×630 JPEG Open Graph crop (WhatsApp / Facebook previews), cut around the focal point.
 * Each file stays within MEDIA_LIMITS.maxVariantBytes (the quality steps down until it fits). The server checks the
 * bytes again (magic bytes, dimensions, metadata) and stores them content-addressed; it never trusts this step.
 * The geometry (fitWithin, variantWidths, coverCrop) is pure and unit-tested in image-prepare.spec.ts.
 */
import { CMS_MEDIA_UPLOAD_FIELDS, MEDIA_LIMITS, OG_IMAGE } from '@exam/shared';

/**
 * Why a file could not be prepared: not an image we take, not decodable, larger than MEDIA_INPUT_MAX_BYTES before
 * anything is done (`too_large`), or a picture so detailed that no quality step brings one of its files under
 * MEDIA_LIMITS.maxVariantBytes (`too_detailed`, the server's 2 MB rule).
 */
export type MediaPrepareCode = 'unsupported' | 'unreadable' | 'too_large' | 'too_detailed';

export class MediaPrepareError extends Error {
  override readonly name = 'MediaPrepareError';
  constructor(readonly code: MediaPrepareCode) {
    super(code);
  }
}

export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
}

/** What MediaLibraryApi.upload sends: the image (≤ 2560 px), its narrower WebP variants and the OG crop. */
export interface PreparedMedia {
  original: PreparedImage;
  variants: PreparedImage[];
  og: PreparedImage;
}

/** Inputs the browser can decode and we re-encode (never SVG: a script container). */
export const MEDIA_INPUT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif'] as const;
/** The `accept` attribute of the upload input. */
export const MEDIA_ACCEPT = MEDIA_INPUT_TYPES.join(',');
/** A file larger than this is not even decoded (a phone photo is far below it). */
export const MEDIA_INPUT_MAX_BYTES = 30 * 1024 * 1024;

/** w × h scaled so that the longer side is at most `max` (never enlarged). */
export function fitWithin(w: number, h: number, max: number = MEDIA_LIMITS.maxEdgePx): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/**
 * The variant widths an image of `width` px gets: every MEDIA_LIMITS.variantWidths entry strictly narrower than it
 * (the API refuses a variant as wide as the original — the original already serves that width); a small image gets
 * none.
 */
export function variantWidths(width: number): number[] {
  return MEDIA_LIMITS.variantWidths.filter((w) => w < width);
}

/** The multipart field of a variant (A2's media endpoint: `w640`, `w1280`, `w1920`). */
export const variantField = (w: number): string => CMS_MEDIA_UPLOAD_FIELDS.variant(w);

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * The largest rectangle with the `outW : outH` aspect inside a `srcW × srcH` image, centred on the focal point
 * (0–1 from the image's left / top; the middle when unset) and kept inside the image.
 */
export function coverCrop(srcW: number, srcH: number, outW: number, outH: number, focal: { x: number; y: number } | null = null): CropRect {
  const aspect = outW / outH;
  let sw = srcW;
  let sh = Math.round(srcW / aspect);
  if (sh > srcH) {
    sh = srcH;
    sw = Math.round(srcH * aspect);
  }
  const fx = clamp01(focal?.x ?? 0.5) * srcW;
  const fy = clamp01(focal?.y ?? 0.5) * srcH;
  const sx = Math.round(Math.min(Math.max(0, fx - sw / 2), srcW - sw));
  const sy = Math.round(Math.min(Math.max(0, fy - sh / 2), srcH - sh));
  return { sx, sy, sw, sh };
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);

/** Quality steps tried until a file fits MEDIA_LIMITS.maxVariantBytes. */
const QUALITIES = [0.9, 0.82, 0.72, 0.6] as const;

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

interface Draw {
  width: number;
  height: number;
  crop?: CropRect;
  /** JPEG: paint white first (no transparency) */
  opaque?: boolean;
}

async function encode(bitmap: ImageBitmap, doc: Document, d: Draw, types: readonly string[]): Promise<PreparedImage> {
  const canvas = doc.createElement('canvas');
  canvas.width = d.width;
  canvas.height = d.height;
  const g = canvas.getContext('2d');
  if (!g) throw new MediaPrepareError('unreadable');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  for (const type of types) {
    const opaque = d.opaque || type === 'image/jpeg';
    g.clearRect(0, 0, d.width, d.height);
    if (opaque) {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, d.width, d.height);
    }
    const c = d.crop;
    if (c) g.drawImage(bitmap, c.sx, c.sy, c.sw, c.sh, 0, 0, d.width, d.height);
    else g.drawImage(bitmap, 0, 0, d.width, d.height);
    for (const q of type === 'image/png' ? [undefined] : QUALITIES) {
      const blob = await toBlob(canvas, type, q);
      // a browser that cannot encode a type hands back a PNG instead: only take what was asked for
      if (!blob || blob.type !== type) break;
      if (blob.size <= MEDIA_LIMITS.maxVariantBytes) return { blob, width: d.width, height: d.height };
    }
  }
  throw new MediaPrepareError('too_detailed');
}

/** Decode, scale and encode `file` into the upload set (the OG crop around `focal`). */
export async function prepareMedia(file: Blob, focal: { x: number; y: number } | null = null, doc?: Document): Promise<PreparedMedia> {
  if (file.type === 'image/svg+xml' || (file.type && !(MEDIA_INPUT_TYPES as readonly string[]).includes(file.type))) throw new MediaPrepareError('unsupported');
  if (file.size > MEDIA_INPUT_MAX_BYTES) throw new MediaPrepareError('too_large');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new MediaPrepareError('unreadable');
  }
  try {
    doc ??= document;
    const size = fitWithin(bitmap.width, bitmap.height);
    // the original keeps its transparency (WebP, else PNG); JPEG only as the last resort
    const original = await encode(bitmap, doc, size, ['image/webp', 'image/png', 'image/jpeg']);
    // the variants are WebP only (the API's rule); a browser that cannot encode WebP, or a variant that does not fit,
    // simply has none: the site then serves the original
    const variants: PreparedImage[] = [];
    for (const w of variantWidths(size.width)) {
      const h = Math.max(1, Math.round((size.height * w) / size.width));
      try {
        variants.push(await encode(bitmap, doc, { width: w, height: h }, ['image/webp']));
      } catch (e) {
        if (!(e instanceof MediaPrepareError) || e.code !== 'too_detailed') throw e;
      }
    }
    const crop = coverCrop(bitmap.width, bitmap.height, OG_IMAGE.width, OG_IMAGE.height, focal);
    const og = await encode(bitmap, doc, { width: OG_IMAGE.width, height: OG_IMAGE.height, crop, opaque: true }, ['image/jpeg']);
    return { original, variants, og };
  } finally {
    bitmap.close();
  }
}

/** File name of an upload part (the server goes by the bytes, never by the name). */
export const mediaFileName = (img: PreparedImage, prefix: string): string =>
  `${prefix}-${img.width}.${img.blob.type === 'image/jpeg' ? 'jpg' : img.blob.type.replace('image/', '')}`;

/**
 * The multipart body of POST API.platform.cms.media: `original`, the WebP variants as `w640` / `w1280` / `w1920`,
 * `og`, and the JSON `meta` (CmsMediaUploadMeta) — the shape A2's media endpoint reads (core/media MEDIA_UPLOAD_FIELDS).
 */
export function mediaFormData(media: PreparedMedia, meta: unknown): FormData {
  const form = new FormData();
  form.append(CMS_MEDIA_UPLOAD_FIELDS.original, media.original.blob, mediaFileName(media.original, 'original'));
  for (const v of media.variants) form.append(variantField(v.width), v.blob, mediaFileName(v, 'w'));
  form.append(CMS_MEDIA_UPLOAD_FIELDS.og, media.og.blob, mediaFileName(media.og, 'og'));
  form.append(CMS_MEDIA_UPLOAD_FIELDS.meta, JSON.stringify(meta));
  return form;
}
