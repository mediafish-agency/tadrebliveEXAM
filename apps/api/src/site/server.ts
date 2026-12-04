// Copied from ECMS Pro apps/api/src/site/server.ts (commit 22554e87), changed: exam (03 D10): one host, CMS pages only (no blog, help, /signin, redirects, center hosts or rate limits); no page reads the query; course pages, category pages (S6) and the courses block from the BFF's catalog.
/**
 * The site server's HTTP handler. Plain node:http, no framework:
 *  - GET / HEAD only (405 otherwise); `X-ECMS-Renderer: site` on every response;
 *  - `/__site/*` only from loopback, without X-Forwarded-For / Via / Forwarded, and (purge) with a valid X-ECMS-Site-Key;
 *    Caddy answers 404 there anyway;
 *  - Arabic at `/…`, English at `/en/…` (CMS pages, /courses/<slug>, /categories[/<id>]), robots.txt, sitemap.xml,
 *    /.well-known/security.txt, trailing slashes (301), real 404 / 500 pages;
 *  - every HTML answer from the HTML LRU when it can be (keyed by path and epoch; the query never matters), with a weak
 *    ETag and 304s.
 */
import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { SITE_INTERNAL_PATHS, SITE_INTERNAL_PREFIX, SITE_KEY_HEADER, SITE_RENDERER_HEADER, SITE_RENDERER_VALUE, SITE_SCOPE_PLATFORM, type Lang } from '@exam/shared';
import { isValidSiteKey } from '../cms/site-key.js';
import { renderCategoryPage, renderCoursePage, renderPlatformPage, renderPlatformView, type RenderResult, type SitePageView, type SiteView } from '../site-kit/api.js';
import { robotsTxt, securityTxt, sitemapEntries, sitemapXml } from '../site-kit/sitemap.js';
import { splitLang } from '../site-kit/url.js';
import type { WebAssets } from './assets.js';
import { etagMatches, htmlCacheKey, weakEtag, type CachedResponse, type HtmlCache } from './cache.js';
import type { SiteCatalog, SiteCatalogAnswer } from './catalog.js';
import type { Snapshot, SiteStore } from './store.js';

export interface SiteServerDeps {
  store: SiteStore;
  html: HtmlCache;
  /** the chosen courses and their category tree (/courses/<slug>, /categories[/<id>], the courses block, the sitemap) */
  catalog: Pick<SiteCatalog, 'courses'>;
  assets: WebAssets;
  /** the X-ECMS-Site-Key the purge must present (null: purge refused) */
  siteKey: string | null;
  /** production: PUBLIC_ORIGIN, whatever the Host header says; null (development): `http://<Host>` */
  origin: string | null;
  /** development only: also serve site.css / site.js / media / files (Caddy does it in production) */
  devStatic?: { filesDir: string } | null;
  log: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
}

const isLoopback = (addr: string | undefined): boolean => !!addr && (addr === '::1' || addr === '::ffff:127.0.0.1' || addr.startsWith('127.'));

/** /__site/* comes from the BFF on this machine only: never through Caddy (which answers 404 there anyway). */
export function isInternalCaller(req: IncomingMessage): boolean {
  const h = req.headers;
  // present at all (even empty) = it came through a proxy
  return isLoopback(req.socket.remoteAddress) && ['x-forwarded-for', 'via', 'forwarded', 'x-real-ip'].every((name) => h[name] === undefined);
}

const TEXT = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;
const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } as const;
const NO_STORE = 'no-store';
const REVALIDATE = 'public, max-age=0, must-revalidate';
/** a Host header the development origin may be built from */
const HOST_RE = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/;

const STATIC_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};

export function createSiteHandler(d: SiteServerDeps): (req: IncomingMessage, res: ServerResponse) => void {
  const write = (res: ServerResponse, req: IncomingMessage, status: number, headers: Record<string, string>, body: Buffer | string) => {
    const buf = typeof body === 'string' ? Buffer.from(body) : body;
    res.writeHead(status, { ...headers, 'Content-Length': String(buf.byteLength) });
    res.end(req.method === 'HEAD' ? undefined : buf);
  };

  /** A cacheable answer: from the LRU, or rendered and stored; 304 when the client has it. */
  const answer = (req: IncomingMessage, res: ServerResponse, key: string, make: () => { status: number; headers: Record<string, string>; body: string }) => {
    let hit = d.html.get(key);
    if (!hit) {
      const r = make();
      const body = Buffer.from(r.body);
      hit = { status: r.status, headers: r.headers, body, etag: weakEtag(body) } satisfies CachedResponse;
      if (r.status === 200) d.html.set(key, hit);
    }
    // any status but 200 is never stored anywhere
    if (hit.status !== 200) return write(res, req, hit.status, { ...hit.headers, 'Cache-Control': NO_STORE }, hit.body);
    if (etagMatches(req.headers['if-none-match'], hit.etag)) {
      res.writeHead(304, { ETag: hit.etag, 'Cache-Control': hit.headers['Cache-Control'] ?? REVALIDATE });
      res.end();
      return;
    }
    write(res, req, hit.status, { ...hit.headers, ETag: hit.etag }, hit.body);
  };

  const base = (snap: Snapshot, origin: string, lang: Lang, path: string) => ({ lang, path, origin, globals: snap.globals, media: snap.media, assets: d.assets.urls });

  const renderPage = (snap: Snapshot, origin: string, page: SitePageView, lang: Lang, path: string, courses?: SiteCatalogAnswer['courses']): RenderResult => {
    const r = renderPlatformPage({ ...base(snap, origin, lang, path), page, courses, preview: false, csp: 'site' });
    for (const s of r.skipped ?? []) if (s.reason === 'error') d.log('error', 'site_section_failed', { page: page.slug, section: s.id, error: String((s.error as Error)?.message ?? s.error) });
    return r;
  };

  const renderView = (snap: Snapshot, origin: string, lang: Lang, path: string, view: SiteView): RenderResult =>
    renderPlatformView({ ...base(snap, origin, lang, path), view, preview: false, csp: 'site' });

  /** The editable 404 page when published, else the built-in one. */
  const notFound = (snap: Snapshot, origin: string, lang: Lang, path: string): RenderResult => {
    const page = snap.system404?.langs.includes(lang) ? snap.system404 : null;
    return page ? renderPage(snap, origin, page, lang, path) : renderView(snap, origin, lang, path, { kind: 'not-found' });
  };

  const serverError = (snap: Snapshot, origin: string, lang: Lang, path: string): RenderResult | null => {
    try {
      const page = snap.system500?.langs.includes(lang) ? snap.system500 : null;
      return page ? renderPage(snap, origin, page, lang, path) : renderView(snap, origin, lang, path, { kind: 'error' });
    } catch {
      return null;
    }
  };

  /** A catalog page while there is no catalog at all (the BFF down since boot, or for 24 h): 503. */
  const noCatalog = (req: IncomingMessage, res: ServerResponse, snap: Snapshot, origin: string, lang: Lang, rawPath: string) => {
    const r = serverError(snap, origin, lang, rawPath);
    return write(res, req, 503, { ...(r?.headers ?? TEXT), 'Cache-Control': NO_STORE, 'Retry-After': '30' }, r?.html ?? 'Service Unavailable');
  };

  /** A catalog page the catalog does not have: the 404 page, never stored (random addresses must not fill the cache). */
  const notInCatalog = (req: IncomingMessage, res: ServerResponse, snap: Snapshot, origin: string, lang: Lang, rawPath: string) => {
    const r = notFound(snap, origin, lang, rawPath);
    return write(res, req, 404, { ...r.headers, 'Cache-Control': NO_STORE }, r.html);
  };

  /** /courses/<slug>: a course of the catalog (404 otherwise), with the CMS page of kind `course` at that address when published. */
  const coursePage = async (req: IncomingMessage, res: ServerResponse, snap: Snapshot, origin: string, lang: Lang, rawPath: string, path: string, slug: string) => {
    const cat = await d.catalog.courses(lang);
    if (!cat) return noCatalog(req, res, snap, origin, lang, rawPath);
    const course = cat.courses.find((c) => c.slug === slug);
    if (!course) return notInCatalog(req, res, snap, origin, lang, rawPath);
    const extra = snap.pagesByPath.get(path);
    const page = extra?.kind === 'course' && extra.langs.includes(lang) ? extra : null;
    return answer(req, res, `${htmlCacheKey(origin, lang, rawPath, {}, [], snap.epoch)}|${cat.at}`, () => {
      const r = renderCoursePage({ ...base(snap, origin, lang, rawPath), course, page, courses: cat.courses, preview: false, csp: 'site' });
      for (const s of r.skipped ?? []) if (s.reason === 'error') d.log('error', 'site_section_failed', { page: path, section: s.id, error: String((s.error as Error)?.message ?? s.error) });
      return { status: r.status, headers: r.headers, body: r.html };
    });
  };

  /** /categories (id null) and /categories/<id>: the catalog's category tree (an id outside it, D1 or hidden: 404). */
  const categoryPage = async (req: IncomingMessage, res: ServerResponse, snap: Snapshot, origin: string, lang: Lang, rawPath: string, id: number | null) => {
    const cat = await d.catalog.courses(lang);
    if (!cat) return noCatalog(req, res, snap, origin, lang, rawPath);
    const category = id === null ? null : cat.categories.find((c) => c.id === id);
    if (category === undefined) return notInCatalog(req, res, snap, origin, lang, rawPath);
    return answer(req, res, `${htmlCacheKey(origin, lang, rawPath, {}, [], snap.epoch)}|${cat.at}`, () => {
      const r = renderCategoryPage({ ...base(snap, origin, lang, rawPath), category, categories: cat.categories, courses: cat.courses, preview: false, csp: 'site' });
      return { status: r.status, headers: r.headers, body: r.html };
    });
  };

  const internal = async (req: IncomingMessage, res: ServerResponse, path: string) => {
    if (!isInternalCaller(req)) return write(res, req, 404, TEXT, 'Not Found');
    const keyOk = isValidSiteKey(req.headers[SITE_KEY_HEADER.toLowerCase()] as string | undefined, d.siteKey);
    if (path === SITE_INTERNAL_PATHS.health) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return write(res, req, 405, { ...TEXT, Allow: 'GET, HEAD' }, 'Method Not Allowed');
      const snap = d.store.snapshot;
      const detail = keyOk
        ? { epoch: snap?.epoch ?? null, loadedAt: snap ? new Date(snap.loadedAt).toISOString() : null, snapshotBytes: snap?.bytes ?? 0, reloads: d.store.reloads, lastError: d.store.lastError,
          html: { entries: d.html.size, bytes: d.html.bytes, hits: d.html.hits, misses: d.html.misses } }
        : {};
      return write(res, req, snap ? 200 : 503, JSON_HEADERS, JSON.stringify({ ok: !!snap, renderer: SITE_RENDERER_VALUE, ...detail }));
    }
    if (path === SITE_INTERNAL_PATHS.purge) {
      if (req.method !== 'POST') return write(res, req, 405, { ...TEXT, Allow: 'POST' }, 'Method Not Allowed');
      if (!keyOk) return write(res, req, 403, TEXT, 'Forbidden');
      const raw = await readBody(req, 1024);
      let body: { scope?: unknown; epoch?: unknown } | null = null;
      try { body = raw === null ? null : JSON.parse(raw); } catch { body = null; }
      const epoch = body?.epoch;
      if (body?.scope !== SITE_SCOPE_PLATFORM || typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) return write(res, req, 400, TEXT, 'Bad Request');
      const before = d.store.snapshot?.epoch;
      const now = await d.store.ensureEpoch(epoch).catch((e: unknown) => {
        d.store.lastError = String((e as Error)?.message ?? e);
        return d.store.snapshot?.epoch ?? -1;
      });
      if (now !== before) d.html.clear();
      return write(res, req, now >= epoch ? 200 : 503, JSON_HEADERS, JSON.stringify({ ok: now >= epoch, epoch: now }));
    }
    return write(res, req, 404, TEXT, 'Not Found');
  };

  const devStatic = (req: IncomingMessage, res: ServerResponse, path: string): boolean => {
    if (!d.devStatic) return false;
    let root: string | null = null;
    let rel = path;
    if (path === '/site.css' || path === '/site.js' || path === '/favicon.ico' || path.startsWith('/media/')) root = d.assets.dir;
    else if (path.startsWith('/files/')) { root = d.devStatic.filesDir; rel = path.slice('/files'.length); }
    if (!root) return false;
    let file: string;
    try { file = resolve(root, `.${decodeURIComponent(rel)}`); } catch { return false; }
    if (!file.startsWith(resolve(root) + sep)) return false;
    try {
      const st = statSync(file);
      if (!st.isFile()) return false;
      res.writeHead(200, { 'Content-Type': STATIC_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': String(st.size), 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).pipe(res);
      return true;
    } catch {
      return false;
    }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader(SITE_RENDERER_HEADER, SITE_RENDERER_VALUE);
    const url = req.url ?? '/';
    const q = url.indexOf('?');
    const rawPath = q < 0 ? url : url.slice(0, q);
    const search = q < 0 ? '' : url.slice(q + 1);

    if (rawPath.startsWith(SITE_INTERNAL_PREFIX)) return internal(req, res, rawPath);
    if (req.method !== 'GET' && req.method !== 'HEAD') return write(res, req, 405, { ...TEXT, Allow: 'GET, HEAD' }, 'Method Not Allowed');
    if (url.length > 2048) return write(res, req, 414, TEXT, 'URI Too Long');
    if (devStatic(req, res, rawPath)) return;

    // production pages name the fixed origin, so any Host spelling is one cache entry; development pages embed the Host
    const hostHeader = String(req.headers.host ?? '').toLowerCase();
    if (!d.origin && !HOST_RE.test(hostHeader)) return write(res, req, 400, TEXT, 'Bad Request');
    const origin = d.origin ?? `http://${hostHeader}`;
    const snap = d.store.snapshot;
    if (!snap) return write(res, req, 503, { ...TEXT, 'Cache-Control': NO_STORE, 'Retry-After': '10' }, 'tadreb.live');

    // a path must be a plain path: no encoded slashes or dots, no empty segments
    if (!/^\/[A-Za-z0-9\-._~%/!$&'()*+,;=:@]*$/.test(rawPath) || /\/\/|%2f|%5c|(^|\/)\.\.?(\/|$)/i.test(rawPath)) {
      const r = notFound(snap, origin, splitLang(rawPath).lang, '/');
      return write(res, req, 404, { ...r.headers, 'Cache-Control': NO_STORE }, r.html);
    }
    if (rawPath.length > 1 && rawPath.endsWith('/')) {
      const location = rawPath.replace(/\/+$/, '') + (search ? `?${search}` : '');
      return write(res, req, 301, { ...TEXT, Location: location || '/', 'Cache-Control': REVALIDATE }, '');
    }

    const k = `${origin}|${snap.epoch}`;
    if (rawPath === '/robots.txt') return answer(req, res, `${k}|robots`, () => ({ status: 200, headers: { ...TEXT, 'Cache-Control': REVALIDATE }, body: robotsTxt(origin) }));
    if (rawPath === '/sitemap.xml') {
      // without the catalog (the BFF down since boot) the sitemap still lists the pages
      const cat = await d.catalog.courses('ar');
      return answer(req, res, `${k}|sitemap|${cat?.at ?? 0}`, () => ({
        status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': REVALIDATE },
        body: sitemapXml(origin, sitemapEntries({ pages: snap.pages, courses: cat?.courses ?? [], categories: cat?.categories ?? [] })),
      }));
    }
    if (rawPath === '/.well-known/security.txt') {
      return answer(req, res, `${k}|security`, () => ({ status: 200, headers: { ...TEXT, 'Cache-Control': REVALIDATE }, body: securityTxt(origin, { email: snap.globals.contact?.email ?? null }) }));
    }

    const { lang, path } = splitLang(rawPath);
    try {
      const course = /^\/courses\/([^/]+)$/.exec(path);
      if (course) return await coursePage(req, res, snap, origin, lang, rawPath, path, course[1]!);
      // digits only, no leading zero: one address per category (anything else under /categories is the 404 below)
      const category = /^\/categories(?:\/([1-9]\d{0,9}))?$/.exec(path);
      if (category) return await categoryPage(req, res, snap, origin, lang, rawPath, category[1] ? Number(category[1]) : null);
      const page = snap.pagesByPath.get(path);
      if (!page || page.kind === 'system_404' || page.kind === 'system_500' || !page.langs.includes(lang)) {
        // never stored per path: random paths must not fill the cache
        const r = notFound(snap, origin, lang, rawPath);
        return write(res, req, 404, { ...r.headers, 'Cache-Control': NO_STORE }, r.html);
      }
      // a page that lists the courses renders anew with each catalog answer (and without them while there is none)
      const cat = page.doc.sections.some((s) => s.type === 'courses') ? await d.catalog.courses(lang) : null;
      return answer(req, res, `${htmlCacheKey(origin, lang, rawPath, {}, [], snap.epoch)}${cat ? `|${cat.at}` : ''}`, () => {
        const r = renderPage(snap, origin, page, lang, rawPath, cat?.courses);
        return { status: r.status, headers: r.headers, body: r.html };
      });
    } catch (e) {
      d.log('error', 'site_render_failed', { path: rawPath, error: String((e as Error)?.message ?? e) });
      const r = serverError(snap, origin, lang, rawPath);
      if (r) return write(res, req, 500, { ...r.headers, 'Cache-Control': NO_STORE }, r.html);
      return write(res, req, 500, { ...TEXT, 'Cache-Control': NO_STORE }, 'Internal Server Error');
    }
  };

  return (req, res) => {
    handle(req, res).catch((e: unknown) => {
      d.log('error', 'site_request_failed', { error: String((e as Error)?.message ?? e) });
      if (!res.headersSent) res.writeHead(500, { ...TEXT, [SITE_RENDERER_HEADER]: SITE_RENDERER_VALUE });
      res.end();
    });
  };
}

/** The request body as text, at most `max` bytes (null when larger). */
function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c: Buffer) => {
      size += c.byteLength;
      if (size > max) over = true;
      else chunks.push(c);
    });
    req.on('end', () => done(over ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => done(null));
  });
}

export const createSiteServer = (deps: SiteServerDeps): Server => createServer(createSiteHandler(deps));
