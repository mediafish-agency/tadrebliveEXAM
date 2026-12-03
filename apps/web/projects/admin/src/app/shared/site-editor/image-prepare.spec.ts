// Copied from ECMS Pro apps/web/src/app/shared/site-editor/image-prepare.spec.ts (commit 22554e87), unchanged.
import { describe, expect, it } from 'vitest';
import { MEDIA_LIMITS } from '@exam/shared';
import { MEDIA_INPUT_MAX_BYTES, MediaPrepareError, coverCrop, fitWithin, mediaFileName, mediaFormData, prepareMedia, variantWidths } from './image-prepare';

describe('image-prepare geometry', () => {
  it('fitWithin keeps the aspect, never enlarges, caps the longer side at 2560', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2560, height: 1920 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1920, height: 2560 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1, 10_000)).toEqual({ width: 1, height: 2560 });
  });

  it('variantWidths: the widths strictly narrower than the image (the API refuses one as wide as the original)', () => {
    expect(variantWidths(2560)).toEqual([...MEDIA_LIMITS.variantWidths]);
    expect(variantWidths(1500)).toEqual([640, 1280]);
    expect(variantWidths(1280)).toEqual([640]);
    expect(variantWidths(640)).toEqual([]);
    expect(variantWidths(300)).toEqual([]);
  });

  it('coverCrop: the largest 1200:630 window, centred on the focal point, inside the image', () => {
    // a wide image: full height, width = h × 1200/630
    expect(coverCrop(4000, 1000, 1200, 630)).toEqual({ sx: 1048, sy: 0, sw: 1905, sh: 1000 });
    expect(coverCrop(4000, 1000, 1200, 630, { x: 0, y: 0.5 })).toMatchObject({ sx: 0 });
    expect(coverCrop(4000, 1000, 1200, 630, { x: 1, y: 0.5 })).toMatchObject({ sx: 4000 - 1905 });
    // a tall image: full width
    const tall = coverCrop(1000, 3000, 1200, 630, { x: 0.5, y: 0.1 });
    expect(tall).toEqual({ sx: 0, sy: 38, sw: 1000, sh: 525 });
    // a bad focal point falls back to the middle
    expect(coverCrop(1000, 3000, 1200, 630, { x: Number.NaN, y: Number.NaN }).sy).toBe(1238);
  });

  it('refuses SVG and unknown types before decoding', async () => {
    await expect(prepareMedia(new Blob(['<svg/>'], { type: 'image/svg+xml' }))).rejects.toMatchObject({ code: 'unsupported' });
    await expect(prepareMedia(new Blob(['x'], { type: 'application/pdf' }))).rejects.toBeInstanceOf(MediaPrepareError);
  });

  it('a file over the input limit is refused before decoding, as too_large (not the 2 MB too_detailed)', async () => {
    const big = { type: 'image/jpeg', size: MEDIA_INPUT_MAX_BYTES + 1 } as Blob;
    await expect(prepareMedia(big)).rejects.toMatchObject({ code: 'too_large' });
  });

  it('builds the multipart body the media endpoint reads', async () => {
    const img = (type: string, w: number) => ({ blob: new Blob(['x'], { type }), width: w, height: 10 });
    const form = mediaFormData({ original: img('image/webp', 2000), variants: [img('image/webp', 640), img('image/webp', 1280)], og: img('image/jpeg', 1200) }, { alt: { ar: 'أ', en: 'a' } });
    expect((form.get('original') as File).name).toBe('original-2000.webp');
    expect((form.get('w640') as File).name).toBe('w-640.webp');
    expect((form.get('w1280') as File).name).toBe('w-1280.webp');
    expect(form.getAll('variant')).toEqual([]);
    expect((form.get('og') as File).name).toBe('og-1200.jpg');
    expect(JSON.parse(form.get('meta') as string)).toEqual({ alt: { ar: 'أ', en: 'a' } });
    expect(mediaFileName(img('image/png', 5), 'x')).toBe('x-5.png');
  });
});
