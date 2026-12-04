// Copied from ECMS Pro apps/api/test/site/server.spec.ts (commit 22554e87), changed: exam (03 D10): one host, CMS pages only (no blog, help, /signin, redirects, center hosts or limits); exam's env and site key; the course pages; the category pages (S6).
/**
 * The site server's HTTP handler (src/site/server.ts) over an in-memory snapshot source: GET / HEAD only,
 * `X-ECMS-Renderer` on every answer, real statuses, trailing slashes, the HTML LRU key rules (the query never grows it),
 * weak ETags and 304s, the purge guard (loopback, no proxy headers, the HKDF site key) — and the pieces behind it: the
 * snapshot builder, the caches, the read-only DB session and the env.
 */
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Lang } from '@exam/shared';
import { isValidSiteKey, siteKeyFrom } from '../../src/cms/site-key.js';
import { renderCategoryPage, renderPlatformPage } from '../../src/site-kit/api.js';
import { fontUrl, type WebAssets } from '../../src/site/assets.js';
import { HtmlCache, etagMatches, weakEtag } from '../../src/site/cache.js';
import type { SiteCatalogAnswer } from '../../src/site/catalog.js';
import { SITE_QUERY_TIMEOUT_MS, SITE_SESSION_OPTIONS, siteUrlConfig } from '../../src/site/db.js';
import { SITE_ENV_KEYS, parseSiteEnv } from '../../src/site/env.js';
import { createSiteServer, isInternalCaller } from '../../src/site/server.js';
import { SiteStore, buildSnapshot, type SiteData, type SiteSource } from '../../src/site/store.js';
import { newSection } from '@exam/shared';
import { docOf, l, showcaseSections } from './fixtures.js';

const ORIGIN = 'https://exam.tadreb.live';
const SECRET = 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA='; // bytes 1…32
const KEY = siteKeyFrom(SECRET);

/* ------------------------------------------------------------------ the in-memory database */

const hero = showcaseSections().find((s) => s.type === 'hero' && s.variant === 'split')!;

function data(epoch: number): SiteData {
  const row = (id: number, slug: string, kind: string, sections: unknown[], langs = ['ar', 'en']) =>
    ({ id, slug, kind, title: l(slug, slug), langs, legalVersion: null, doc: docOf(sections), publishedAt: new Date('2026-10-08T10:00:00Z') });
  return {
    epoch,
    pages: [
      row(1, 'home', 'home', [hero, { ...newSection('courses', 'courses01'), data: { title: l('الكورسات', 'Courses'), subtitle: l('', '') } }]), row(2, 'contact', 'contact', [hero]), row(3, 'p/spring', 'landing', [hero]), row(4, 'about', 'about', [hero], ['ar']),
      row(5, '404', 'system_404', [hero]), { ...row(6, 'broken', 'standard', [hero]), doc: { sections: 'nope', seo: 7 } },
      row(7, 'courses/physics-1', 'course', [hero]),
    ],
    globals: [{ key: 'nav', published: { items: [{ label: l('من نحن', 'About us'), href: '/about' }], cta: null } }],
    media: [],
  };
}

class MemorySource implements SiteSource {
  epochNow = 1;
  loads = 0;
  async epoch() { return this.epochNow; }
  async load() { this.loads++; return data(this.epochNow); }
}

/**
 * The BFF's catalog as exam-site sees it (src/site/catalog.ts): two chosen courses, one without a price yet; and their
 * category tree (S6): 1 «العلوم &» (no course of its own) > 2 «فيزياء 12» (physics-1), and 3 «كيمياء» (chem).
 */
const catalog = {
  down: false,
  at: 1,
  /** false: an Odoo without S6 (no tree) */
  tree: true,
  async courses(lang: Lang): Promise<SiteCatalogAnswer | null> {
    const c = (slug: string, from: { amount: number; currency_code: string } | null, category_id: number | null) =>
      ({ slug, title: lang === 'ar' ? `فيزياء ${slug}` : `Physics ${slug}`, summary: `ملخص ${this.at}`, category: 'Science', category_id: this.tree ? category_id : null, from });
    const categories = [
      { id: 1, parent: 0, name: lang === 'ar' ? 'العلوم &' : 'Science &', description: lang === 'ar' ? 'كل المواد العلمية' : 'Every science subject', courses: [] },
      { id: 2, parent: 1, name: lang === 'ar' ? 'فيزياء 12' : 'Physics 12', description: '', courses: ['physics-1'] },
      { id: 3, parent: 0, name: lang === 'ar' ? 'كيمياء' : 'Chemistry', description: '', courses: ['chem'] },
    ];
    return this.down ? null : { at: this.at, courses: [c('physics-1', { amount: 1500, currency_code: 'EGP' }, 2), c('chem', null, null)], categories: this.tree ? categories : [] };
  },
};

/* ------------------------------------------------------------------ the server */

const source = new MemorySource();
const store = new SiteStore(source);
const html = new HtmlCache(8 * 1024 * 1024);
const logs: { level: string; msg: string }[] = [];
const assets: WebAssets = { urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, dir: null };
const server = createSiteServer({ store, html, catalog, assets, siteKey: KEY, origin: ORIGIN, devStatic: null, log: (level, msg) => logs.push({ level, msg }) });
let port = 0;

interface Res { status: number; headers: IncomingHttpHeaders; body: string }
function call(path: string, o: { method?: string; host?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Res> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { Host: o.host ?? 'exam.tadreb.live', ...o.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', fail);
    req.end(o.body);
  });
}

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('the site server before the first snapshot', () => {
  it('answers 503 (with the renderer header) until the database was read', async () => {
    const r = await call('/');
    expect(r.status).toBe(503);
    expect(r.headers['x-ecms-renderer']).toBe('site');
    expect(r.headers['retry-after']).toBe('10');
    expect((await call('/__site/health')).status).toBe(503);
    await store.reload();
  });
});

describe('the site server routes', () => {
  it('renders the published pages with the full header set; the origin is PUBLIC_ORIGIN whatever the Host', async () => {
    const r = await call('/', { host: 'evil.example' });
    expect(r.status).toBe(200);
    expect(r.headers['x-ecms-renderer']).toBe('site');
    expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(r.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    expect(r.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toContain("script-src 'self';");
    expect(r.headers['etag']).toMatch(/^W\/"[A-Za-z0-9_-]{27}"$/);
    expect(r.body).toContain(`<link rel="canonical" href="${ORIGIN}/">`);
    expect(r.body).not.toContain('evil.example');
    expect(r.body).toContain('<link rel="stylesheet" href="/site.css?v=11111111">');
    expect((await call('/en')).body).toContain('<html lang="en" dir="ltr">');
    expect((await call('/contact')).status).toBe(200);
    expect((await call('/en/p/spring')).status).toBe(200);
  });

  it('HEAD answers the headers without a body; anything but GET / HEAD is 405', async () => {
    const get = await call('/contact');
    const head = await call('/contact', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.body).toBe('');
    expect(head.headers['content-length']).toBe(get.headers['content-length']);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const r = await call('/', { method, body: method === 'POST' ? 'x=1' : undefined });
      expect(r.status, method).toBe(405);
      expect(r.headers['allow']).toBe('GET, HEAD');
      expect(r.headers['x-ecms-renderer']).toBe('site');
    }
  });

  it('real 404s (editable page when published), never a cached one; not offered in a language = 404', async () => {
    const r = await call('/no-such-page');
    expect(r.status).toBe(404);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-robots-tag']).toBe('noindex');
    expect(r.body).toContain('data-section-id'); // the published system_404 page (its hero)
    expect((await call('/en/about')).status).toBe(404); // about is Arabic only
    expect((await call('/about')).status).toBe(200);
    expect((await call('/404')).status).toBe(404); // a system page has no address of its own
    const before = html.size;
    for (let i = 0; i < 20; i++) await call(`/random-${i}`);
    expect(html.size).toBe(before);
  });

  it('normalizes trailing slashes with a 301 that keeps the query; refuses odd paths', async () => {
    const r = await call('/contact/?utm_source=x');
    expect(r.status).toBe(301);
    expect(r.headers['location']).toBe('/contact?utm_source=x');
    expect((await call('/en/')).headers['location']).toBe('/en');
    for (const p of ['//evil.com', '/a//b', '/%2e%2e/x', '/x%2fy', '/./contact', '/a\\b']) {
      const x = await call(p);
      expect(x.status, p).toBe(404);
      expect(x.headers['location'], p).toBeUndefined();
    }
    expect((await call(`/${'a'.repeat(2100)}`)).status).toBe(414);
  });

  it('robots.txt, sitemap.xml and security.txt', async () => {
    const robots = await call('/robots.txt');
    expect(robots.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(robots.body).toBe(`User-agent: *\nDisallow: /learn/\nDisallow: /api/\nDisallow: /__preview/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
    const sm = await call('/sitemap.xml');
    expect(sm.headers['content-type']).toBe('application/xml; charset=utf-8');
    expect(sm.body).toContain(`<loc>${ORIGIN}/contact</loc>`);
    expect(sm.body).not.toContain('/404');
    // every chosen course, in both languages; the CMS course page is not an entry of its own
    expect(sm.body).toContain(`<loc>${ORIGIN}/courses/physics-1</loc><xhtml:link`);
    expect(sm.body).toContain(`<loc>${ORIGIN}/en/courses/chem</loc>`);
    expect(sm.body.split(`<loc>${ORIGIN}/courses/physics-1</loc>`)).toHaveLength(2);
    // the category pages (S6): the root and each category of the tree, both languages
    for (const p of ['/categories', '/categories/1', '/en/categories/2', '/en/categories/3']) expect(sm.body).toContain(`<loc>${ORIGIN}${p}</loc>`);
    expect((await call('/.well-known/security.txt')).body).toContain(`Contact: ${ORIGIN}/contact`);
  });

  it('a page that fails as a whole answers the 500 page, and the failure is logged', async () => {
    const page = store.snapshot!.pagesByPath.get('/broken')!;
    expect(page.doc.sections).toEqual([]); // an unreadable stored document renders empty, never throws
    (page as { doc: unknown }).doc = null;
    const r = await call('/broken');
    expect(r.status).toBe(500);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-robots-tag']).toBe('noindex');
    expect(logs.some((x) => x.msg === 'site_render_failed')).toBe(true);
  });
});

describe('course pages /courses/<slug>', () => {
  it('a chosen course: its header (the only h1: title, "from" price, sign in to subscribe), JSON-LD Course + Offer, the CMS page\'s sections under it', async () => {
    const r = await call('/courses/physics-1');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    expect(r.body).toContain(`<link rel="canonical" href="${ORIGIN}/courses/physics-1">`);
    expect(r.body.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(r.body).toContain('<h1 id="page-title">فيزياء physics-<bdi dir="ltr">1</bdi></h1>');
    expect(r.body).toContain('ملخص <bdi dir="ltr">1</bdi>');
    expect(r.body).toContain('class="course-price">يبدأ من');
    expect(r.body).toContain('href="/learn/login"');
    expect(r.body).toContain('data-section-id'); // the CMS course page's hero, under the header
    expect(r.body).toContain('"@type":"Course"');
    expect(r.body).toContain('"offers":{"@type":"Offer","category":"Subscription","price":"1500.00","priceCurrency":"EGP"');
    const en = await call('/en/courses/physics-1');
    expect(en.body).toMatch(/<html lang="en" dir="ltr"[\s\S]*<h1 id="page-title">Physics physics-<bdi dir="ltr">1<\/bdi><\/h1>[\s\S]*class="course-price">From /);
    expect(en.body).toContain('href="/learn/login"');
  });

  it('a page with a courses block lists the chosen courses as cards', async () => {
    const home = await call('/');
    expect(home.status).toBe(200);
    expect(home.body.match(/class="group card course-card"/g)).toHaveLength(2);
    expect(home.body).toContain('<a href="/courses/physics-1">');
    expect((await call('/en')).body).toContain('<a href="/en/courses/physics-1">');
  });

  it('without a CMS page or a price: the header alone, no Offer', async () => {
    const r = await call('/courses/chem');
    expect(r.status).toBe(200);
    expect(r.body).not.toContain('data-section-id');
    expect(r.body).toContain('تظهر الأسعار بعد تسجيل الدخول');
    expect(r.body).toContain('"@type":"Course"');
    expect(r.body).not.toContain('"Offer"');
  });

  it('a course that is not chosen (or published) is a 404, never cached', async () => {
    for (const p of ['/courses/nope', '/en/courses/nope', '/courses/physics-1/x', '/courses']) {
      const r = await call(p);
      expect(r.status, p).toBe(404);
      expect(r.headers['cache-control'], p).toBe('no-store');
    }
  });

  it('a new catalog answer renders anew; without any catalog the page is a 503, the sitemap still lists the pages', async () => {
    catalog.at = 2;
    expect((await call('/courses/physics-1')).body).toContain('ملخص <bdi dir="ltr">2</bdi>');
    expect((await call('/')).body).toContain('ملخص <bdi dir="ltr">2</bdi>'); // the home page's cards too
    catalog.down = true;
    try {
      const r = await call('/courses/physics-1');
      expect(r.status).toBe(503);
      expect(r.headers['retry-after']).toBe('30');
      expect(r.headers['cache-control']).toBe('no-store');
      const home = await call('/');
      expect(home.status).toBe(200); // the courses block is left out, the page stays
      expect(home.body).not.toContain('course-card');
      await store.reload(); // the 500 test above broke a page of the snapshot
      const sm = await call('/sitemap.xml');
      expect(sm.status).toBe(200);
      expect(sm.body).toContain(`<loc>${ORIGIN}/contact</loc>`);
      expect(sm.body).not.toContain('/courses/');
    } finally {
      catalog.down = false;
    }
  });
});

describe('category pages /categories[/<id>] (S6)', () => {
  const h1 = (body: string) => /<h1 id="page-title">([\s\S]*?)<\/h1>/.exec(body)?.[1];

  it('/categories: the top-level tiles (h2 under the page\'s h1), linked in each language, both languages offered', async () => {
    const r = await call('/categories');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    expect(r.body.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(h1(r.body)).toBe('تصنيفات الكورسات');
    expect(r.body).toContain('<h2><span class="ico" aria-hidden="true">');
    expect(r.body).toContain('<a href="/categories/1">العلوم &amp;</a></h2>');
    expect(r.body).toContain('<a href="/categories/3">كيمياء</a></h2><p><span class="tag">عدد الكورسات: <bdi dir="ltr">1</bdi></span></p>');
    expect(r.body).not.toContain('href="/categories/2"'); // not a top-level category
    expect(r.body).not.toContain('course-price'); // no course cards while there are tiles
    expect(r.body).toContain(`<link rel="canonical" href="${ORIGIN}/categories">`);
    expect(r.body).toContain(`<link rel="alternate" hreflang="en" href="${ORIGIN}/en/categories">`);
    const en = await call('/en/categories');
    expect(en.status).toBe(200);
    expect(en.body).toContain('<html lang="en" dir="ltr">');
    expect(h1(en.body)).toBe('Course categories');
    expect(en.body).toContain('<a href="/en/categories/1">Science &amp;</a>');
  });

  it('/categories/<id>: the crumbs up to the root, its name and description, its subcategories, then its own courses', async () => {
    const one = await call('/categories/1');
    expect(one.status).toBe(200);
    expect(one.body).toContain('<nav class="crumbs" aria-label="مسار التنقل"><ol><li><a href="/categories">تصنيفات الكورسات</a></li></ol></nav>');
    expect(h1(one.body)).toBe('العلوم &amp;'); // escaped once
    expect(one.body).toContain('<p>كل المواد العلمية</p>');
    expect(one.body).toContain('<h3><span class="ico" aria-hidden="true">');
    expect(one.body).toContain('<a href="/categories/2">فيزياء <bdi dir="ltr">12</bdi></a></h3><p><span class="tag">عدد الكورسات: <bdi dir="ltr">1</bdi></span></p>');
    expect(one.body).not.toContain('course-price'); // no course of its own
    const two = await call('/categories/2');
    expect(two.body).toContain('<ol><li><a href="/categories">تصنيفات الكورسات</a></li><li><a href="/categories/1">العلوم &amp;</a></li></ol>');
    expect(h1(two.body)).toBe('فيزياء <bdi dir="ltr">12</bdi>');
    expect(two.body).toContain('<h3><a href="/courses/physics-1">');
    expect(two.body).not.toContain('course-cat'); // the title already names the category
    expect(two.body.match(/class="group card course-card"/g)).toHaveLength(1);
    expect((await call('/en/categories/2')).body).toContain('<li><a href="/en/categories/1">Science &amp;</a></li>');
  });

  it('an id outside the tree, or not a plain id, is a 404, never cached', async () => {
    const before = html.size;
    for (const p of ['/categories/99', '/en/categories/99', '/categories/abc', '/categories/05', '/categories/0', '/categories/2/x']) {
      const r = await call(p);
      expect(r.status, p).toBe(404);
      expect(r.headers['cache-control'], p).toBe('no-store');
    }
    expect(html.size).toBe(before);
  });

  it('follows the catalog: a new answer renders anew, none at all is a 503; HEAD, 304 and the trailing slash as any page', async () => {
    const a = await call('/categories/2');
    const at = catalog.at;
    catalog.at = 3;
    try {
      expect((await call('/categories/2')).body).toContain('ملخص <bdi dir="ltr">3</bdi>');
      catalog.down = true;
      const r = await call('/categories');
      expect(r.status).toBe(503);
      expect(r.headers['retry-after']).toBe('30');
      expect(r.headers['cache-control']).toBe('no-store');
    } finally {
      catalog.down = false;
      catalog.at = at;
    }
    expect((await call('/categories/2', { headers: { 'If-None-Match': a.headers['etag']! } })).status).toBe(304);
    const head = await call('/categories', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.body).toBe('');
    const slash = await call('/categories/');
    expect(slash.status).toBe(301);
    expect(slash.headers['location']).toBe('/categories');
  });

  it('without a tree (an Odoo without S6) the root lists every course; with no course at all, the empty text', async () => {
    const at = catalog.at;
    catalog.tree = false;
    catalog.at = 4;
    try {
      const r = await call('/categories');
      expect(r.status).toBe(200);
      expect(r.body.match(/class="group card course-card"/g)).toHaveLength(2);
      expect(r.body).not.toContain('section-empty');
      expect((await call('/categories/1')).status).toBe(404);
      expect((await call('/courses/physics-1')).body).toContain('<p class="hero-eyebrow">Science</p>');
    } finally {
      catalog.tree = true;
      catalog.at = at;
    }
    const empty = renderCategoryPage({ lang: 'ar', path: '/categories', origin: ORIGIN, globals: store.snapshot!.globals, media: new Map(), courses: [], categories: [], category: null, preview: false, csp: 'site' });
    expect(empty.html).toContain('<p class="section-empty">لا توجد كورسات حاليًا.</p>');
  });

  it('a course page links its category from the eyebrow; a course outside the tree keeps the plain text', async () => {
    expect((await call('/courses/physics-1')).body).toContain('<p class="hero-eyebrow"><a href="/categories/2">Science</a></p>');
    expect((await call('/en/courses/physics-1')).body).toContain('<p class="hero-eyebrow"><a href="/en/categories/2">Science</a></p>');
    expect((await call('/courses/chem')).body).toContain('<p class="hero-eyebrow">Science</p>');
  });
});

describe('the HTML cache', () => {
  it('ignores the query: one entry, one ETag, 304 on revalidation', async () => {
    html.clear();
    const a = await call('/contact');
    const sizeAfterFirst = html.size;
    const queries = ['utm_source=fb&utm_campaign=x', 'fbclid=abc', 'gclid=1', 'zzz=1', ...Array.from({ length: 40 }, (_, i) => `r${i}=${Math.random()}`)];
    for (const q of queries) {
      const r = await call(`/contact?${q}`);
      expect(r.headers['etag'], q).toBe(a.headers['etag']);
    }
    expect(html.size).toBe(sizeAfterFirst);
    const revalidate = await call('/contact?utm_source=x', { headers: { 'If-None-Match': a.headers['etag']! } });
    expect(revalidate.status).toBe(304);
    expect(revalidate.body).toBe('');
    expect(revalidate.headers['x-ecms-renderer']).toBe('site');
    expect((await call('/contact', { headers: { 'If-None-Match': 'W/"other"' } })).status).toBe(200);
  });
});

describe('the purge endpoint /__site/*', () => {
  const purge = (body: unknown, headers: Record<string, string> = {}) =>
    call('/__site/purge', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ECMS-Site-Key': KEY, ...headers }, body: JSON.stringify(body) });

  it('refuses a missing or wrong key, and anything that came through a proxy', async () => {
    expect((await purge({ scope: 'platform', epoch: 1 }, { 'X-ECMS-Site-Key': '' })).status).toBe(403);
    expect((await purge({ scope: 'platform', epoch: 1 }, { 'X-ECMS-Site-Key': `${KEY}x` })).status).toBe(403);
    expect((await purge({ scope: 'platform', epoch: 1 }, { 'X-ECMS-Site-Key': siteKeyFrom(Buffer.alloc(32, 7).toString('base64')) })).status).toBe(403);
    for (const h of [{ 'X-Forwarded-For': '127.0.0.1' }, { 'X-Forwarded-For': '' }, { Via: '1.1 caddy' }, { Forwarded: 'for=127.0.0.1' }, { 'X-Real-IP': '127.0.0.1' }, { 'X-Real-IP': '' }] as Record<string, string>[]) {
      const r = await purge({ scope: 'platform', epoch: 1 }, h);
      expect(r.status, JSON.stringify(h)).toBe(404);
      expect(r.headers['x-ecms-renderer']).toBe('site');
    }
    expect((await call('/__site/purge', { headers: { 'X-ECMS-Site-Key': KEY } })).status).toBe(405);
    expect((await call('/__site/nope')).status).toBe(404);
    expect((await purge({ scope: 'platform', epoch: -1 })).status).toBe(400);
    expect((await purge({ scope: 't:12', epoch: 1 })).status).toBe(400);
    expect((await call('/__site/purge', { method: 'POST', headers: { 'X-ECMS-Site-Key': KEY }, body: 'x'.repeat(5000) })).status).toBe(400);
  });

  it('with the key: re-reads until the epoch is reached, then evicts the HTML', async () => {
    await call('/');
    expect(html.size).toBeGreaterThan(0);
    const loads = source.loads;
    source.epochNow = 2;
    const r = await purge({ scope: 'platform', epoch: 2 });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ ok: true, epoch: 2 });
    expect(source.loads).toBe(loads + 1);
    expect(html.size).toBe(0);
    // already there: nothing re-read
    expect((await purge({ scope: 'platform', epoch: 1 })).status).toBe(200);
    expect(source.loads).toBe(loads + 1);
    // an epoch the DB never reaches: 503 after a bounded wait (the 15 s poll still applies)
    expect((await purge({ scope: 'platform', epoch: 99 })).status).toBe(503);
  });

  it('health answers details only with the key', async () => {
    const plain = JSON.parse((await call('/__site/health')).body);
    expect(plain).toEqual({ ok: true, renderer: 'site' });
    const full = JSON.parse((await call('/__site/health', { headers: { 'X-ECMS-Site-Key': KEY } })).body);
    expect(full.epoch).toBe(2);
    expect(full.html).toBeDefined();
  });

  it('without a site key (EXAM_SECRET_KEY unset) the purge is refused', async () => {
    const keyless = createSiteServer({ store, html, catalog, assets, siteKey: null, origin: ORIGIN, log: () => undefined });
    await new Promise<void>((r) => keyless.listen(0, '127.0.0.1', () => r()));
    const at = port;
    port = (keyless.address() as AddressInfo).port;
    try {
      expect((await purge({ scope: 'platform', epoch: 1 })).status).toBe(403);
    } finally {
      port = at;
      await new Promise<void>((r) => keyless.close(() => r()));
    }
  });
});

describe('the development origin', () => {
  it('comes from a well-formed Host header only', async () => {
    const dev = createSiteServer({ store, html: new HtmlCache(1024 * 1024), catalog, assets, siteKey: null, origin: null, log: () => undefined });
    await new Promise<void>((r) => dev.listen(0, '127.0.0.1', () => r()));
    const at = port;
    port = (dev.address() as AddressInfo).port;
    try {
      expect((await call('/', { host: 'localhost:3101' })).body).toContain('<link rel="canonical" href="http://localhost:3101/">');
      expect((await call('/', { host: 'a"b' })).status).toBe(400);
    } finally {
      port = at;
      await new Promise<void>((r) => dev.close(() => r()));
    }
  });
});

describe('pieces behind the server', () => {
  it('the DB session is read-only and no statement waits long (server and client side)', () => {
    expect(SITE_SESSION_OPTIONS).toContain('default_transaction_read_only=on');
    expect(SITE_SESSION_OPTIONS).toMatch(/statement_timeout=\d+/);
    expect(SITE_SESSION_OPTIONS).toMatch(/lock_timeout=\d+/);
    expect(SITE_QUERY_TIMEOUT_MS).toBeGreaterThan(5000);
    expect(SITE_QUERY_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it('an `options` in the database URL is merged with the session settings, never replaces them', () => {
    const plain = siteUrlConfig('postgres://exam_site:pw%2Fx@db.example:5432/exam?sslmode=require');
    expect(plain).toEqual({ connectionString: 'postgres://exam_site:pw%2Fx@db.example:5432/exam?sslmode=require', options: SITE_SESSION_OPTIONS });
    const merged = siteUrlConfig('postgres://exam:pw@db.example:5432/exam?options=-c%20statement_timeout%3D9000&sslmode=require');
    expect(merged.connectionString).toBe('postgres://exam:pw@db.example:5432/exam?sslmode=require');
    // the URL's settings first, ours last: ours win (statement_timeout=5000 after the URL's 9000)
    expect(merged.options).toBe(`-c statement_timeout=9000 ${SITE_SESSION_OPTIONS}`);
  });

  it('site key: the BFF\'s HKDF derivation (empty salt, info exam:site-key), compared in constant time', () => {
    expect(KEY).toBe('jM1IoYc7W-2dotFQPGnuoMdgksn9f5_mQT5Ym1y4Wfk');
    expect(siteKeyFrom(Buffer.alloc(32, 7).toString('base64'))).toBe('BmTy0-TACtjZBEx4JFzFRzSSnxyHlW-DNH6cy1nAESM');
    expect(isValidSiteKey(KEY, KEY)).toBe(true);
    expect(isValidSiteKey(KEY.slice(1), KEY)).toBe(false);
    expect(isValidSiteKey(undefined, KEY)).toBe(false);
    expect(isValidSiteKey(KEY, null)).toBe(false);
  });

  it('internal callers: loopback without proxy headers', () => {
    const req = (addr: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress: addr }, headers }) as never;
    expect(isInternalCaller(req('127.0.0.1'))).toBe(true);
    expect(isInternalCaller(req('::ffff:127.0.0.1'))).toBe(true);
    expect(isInternalCaller(req('::1'))).toBe(true);
    expect(isInternalCaller(req('10.0.0.5'))).toBe(false);
    expect(isInternalCaller(req('127.0.0.1', { via: '1.1 caddy' }))).toBe(false);
  });

  it('snapshot: drops unknown kinds and bad media rows', () => {
    const d = data(3);
    d.pages.push({ ...d.pages[0]!, id: 99, kind: 'pricing' });
    d.media.push({ id: 5, mime: 'image/svg+xml', width: 1, height: 1, variants: [], ogVariant: null, alt: null, focal: null });
    const s = buildSnapshot(d);
    expect(s.pages.map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(s.media.size).toBe(0);
    expect(s.system404?.slug).toBe('404');
    expect([...s.pagesByPath.keys()].sort()).toEqual(['/', '/about', '/broken', '/contact', '/courses/physics-1', '/p/spring']);
  });

  it('snapshot: a published global of the wrong shape is reshaped, never a failure of every page', () => {
    const d = data(3);
    d.globals = [
      { key: 'nav', published: { items: 'oops', cta: { label: 7, href: '/x' } } },
      { key: 'footer', published: { columns: [{ title: null, links: { a: 1 } }, 'x'], legalLine: 3 } },
      { key: 'consent_texts', published: { version: 'two', title: 5 } },
      { key: 'announcement', published: { enabled: true, text: null, link: 'x', startsAt: 5 } },
      { key: 'contact', published: { phones: 'x', email: 9 } },
      { key: 'social', published: ['https://x.com'] },
      { key: 'seo_defaults', published: { titleTemplate: [], verification: 'x', ogImageMediaId: '1' } },
    ];
    const s = buildSnapshot(d);
    expect(s.globals.nav).toEqual({ items: [], cta: null });
    expect(s.globals.footer?.columns).toEqual([{ title: { ar: '', en: '' }, links: [] }]);
    expect(s.globals.consentTexts?.version).toBe(1);
    expect(s.globals.social).toBeNull();
    expect(s.globals.seoDefaults?.verification).toEqual({});
    const home = s.pagesByPath.get('/')!;
    for (const lang of ['ar', 'en'] as const) {
      const r = renderPlatformPage({ lang, path: lang === 'ar' ? '/' : '/en', origin: ORIGIN, page: home, globals: s.globals, media: s.media, preview: false, csp: 'site' });
      expect(r.status).toBe(200);
    }
  });

  it('caches: weak ETags, the byte bound of the HTML LRU', () => {
    const tag = weakEtag(Buffer.from('x'));
    expect(etagMatches(tag, tag)).toBe(true);
    expect(etagMatches(`"a", ${tag.slice(2)}`, tag)).toBe(true);
    expect(etagMatches('*', tag)).toBe(true);
    expect(etagMatches(undefined, tag)).toBe(false);
    const h = new HtmlCache(10_000);
    for (let i = 0; i < 50; i++) h.set(`k${i}`, { status: 200, headers: {}, body: Buffer.alloc(1000), etag: 'W/"x"' });
    expect(h.bytes).toBeLessThanOrEqual(10_000);
  });

  it('reads the preloaded font subsets from site.css', () => {
    const css = '@font-face{src:url("./media/rubik-arabic-wght-normal-3Z32PKGB.woff2") format("woff2")}@font-face{src:url(./media/rubik-latin-wght-normal-POJXRJOT.woff2)}';
    expect(fontUrl(css, 'arabic')).toBe('/media/rubik-arabic-wght-normal-3Z32PKGB.woff2');
    expect(fontUrl(css, 'latin')).toBe('/media/rubik-latin-wght-normal-POJXRJOT.woff2');
    expect(fontUrl('', 'latin')).toBeNull();
  });

  it('env: needs no Odoo or Moodle key; defaults the port and cache; https in production; a bad secret refused', () => {
    const e = parseSiteEnv({ DATABASE_URL: 'postgres://x@db/exam' });
    expect(e).toMatchObject({ SITE_PORT: 3101, PORT: 3100, BIND: '127.0.0.1', SITE_CACHE_MB: 64 });
    expect([e.EXAM_SECRET_KEY, e.SITE_DATABASE_URL]).toEqual([undefined, undefined]);
    expect(parseSiteEnv({ DATABASE_URL: 'postgres://x@db/exam', SITE_DATABASE_URL: '', EXAM_SECRET_KEY: '' }).EXAM_SECRET_KEY).toBeUndefined();
    expect(() => parseSiteEnv({ DATABASE_URL: 'postgres://x@db/exam', EXAM_SECRET_KEY: 'c2hvcnQ=' })).toThrow();
    expect(() => parseSiteEnv({ DATABASE_URL: 'postgres://x@db/exam', SITE_DATABASE_URL: 'mysql://x' })).toThrow();
    expect(() => parseSiteEnv({ DATABASE_URL: 'postgres://x@db/exam', NODE_ENV: 'production', PUBLIC_ORIGIN: 'http://exam.tadreb.live' })).toThrow();
    expect(SITE_ENV_KEYS).toContain('SITE_CACHE_MB');
  });
});
