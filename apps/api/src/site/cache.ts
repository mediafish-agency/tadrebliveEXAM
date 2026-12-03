// Copied from ECMS Pro apps/api/src/site/cache.ts (commit 22554e87), changed: the HTML cache only (no center payloads).
/**
 * The site server's HTML LRU (SITE_CACHE_MB, default 64 MB, 10-minute safety TTL), keyed
 * `host|lang|path|allowlisted-query|epoch`. Tracking keys (utm_*, fbclid, gclid) and query keys the route does not read
 * never reach the key, so random query strings cannot grow the cache.
 */
import { createHash } from 'node:crypto';
import { LRUCache } from 'lru-cache';

export const HTML_TTL_MS = 10 * 60_000;

/** A stored response: everything the site server writes back, plus the weak ETag of the body. */
export interface CachedResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  etag: string;
}

/** The weak ETag of a body (`W/"<27 base64url chars>"`). */
export const weakEtag = (body: Buffer): string => `W/"${createHash('sha1').update(body).digest('base64url')}"`;

/** Does `If-None-Match` name this ETag (weak comparison, lists and `*` included)? */
export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === '*') return true;
  const bare = (t: string) => t.trim().replace(/^W\//, '');
  return ifNoneMatch.split(',').some((t) => bare(t) === bare(etag));
}

/**
 * The cache key of a request: host, language, path, the route's allowlisted query (sorted, normalized) and the epoch.
 * `allowed` lists the query keys the route reads; every other key (tracking or unknown) is left out.
 */
export function htmlCacheKey(host: string, lang: string, path: string, query: Readonly<Record<string, string>>, allowed: readonly string[], epoch: number): string {
  const q = allowed.filter((k) => Object.hasOwn(query, k)).sort().map((k) => `${k}=${encodeURIComponent(query[k]!)}`).join('&');
  return `${host}|${lang}|${path}|${q}|${epoch}`;
}

export class HtmlCache {
  private readonly lru: LRUCache<string, CachedResponse>;
  hits = 0;
  misses = 0;

  constructor(maxBytes: number, ttlMs = HTML_TTL_MS) {
    this.lru = new LRUCache<string, CachedResponse>({
      maxSize: maxBytes,
      sizeCalculation: (v, k) => v.body.byteLength + Buffer.byteLength(k) + 512,
      ttl: ttlMs,
    });
  }

  get(key: string): CachedResponse | undefined {
    const v = this.lru.get(key);
    if (v) this.hits++;
    else this.misses++;
    return v;
  }

  set(key: string, value: CachedResponse): void {
    this.lru.set(key, value);
  }

  clear(): void {
    this.lru.clear();
  }

  get size(): number {
    return this.lru.size;
  }

  get bytes(): number {
    return this.lru.calculatedSize;
  }
}
