// Copied from ECMS Pro apps/api/src/core/media/youtube.ts (commit 22554e87), unchanged.
/**
 * The one-time capture of a YouTube video's poster (docs/SAAS-DESIGN.md §1.6 "Facades load no third-party images"):
 * the site's CSP allows images from 'self' only, so the facade shows a copy of the thumbnail stored in the media
 * library. Only `https://i.ytimg.com/vi/<id>/hqdefault.jpg` is fetched, `<id>` matching YOUTUBE_ID_RE (the URL is
 * built here, never taken from input: no SSRF), with no redirect followed, a 5-second timeout and a 512 KB cap.
 */
import { MEDIA_LIMITS, YOUTUBE_ID_RE } from '@exam/shared';

export const POSTER_MAX_BYTES = 512 * 1024;
const POSTER_TIMEOUT_MS = 5_000;

export type PosterFetch = (url: string) => Promise<Buffer>;

/** The thumbnail URL of a video id (null for anything that is not an 11-character YouTube id). */
export function youtubePosterUrl(id: string): string | null {
  return YOUTUBE_ID_RE.test(id) ? `https://${MEDIA_LIMITS.youtubePosterHost}/vi/${id}/hqdefault.jpg` : null;
}

/** GET with no redirect, a timeout and a byte cap (the body is read as a stream and dropped past the cap). */
export const fetchPoster: PosterFetch = async (url) => {
  const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(POSTER_TIMEOUT_MS), headers: { accept: 'image/jpeg' } });
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`poster: status ${res.status}`);
  }
  if (Number(res.headers.get('content-length') ?? 0) > POSTER_MAX_BYTES) {
    await res.body.cancel().catch(() => undefined);
    throw new Error('poster: too large');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > POSTER_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error('poster: too large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
};

let fetchOverride: PosterFetch | null = null;

/** The fetch in use (tests replace it: no network in the suite). */
export const posterFetch = (): PosterFetch => fetchOverride ?? fetchPoster;

export function setPosterFetchForTests(f: PosterFetch | null): void {
  fetchOverride = f;
}
