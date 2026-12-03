// Copied from ECMS Pro apps/api/test/site/site-kit-api.spec.ts (commit 22554e87), changed: exam's inputs (no plans or settings) and views (404 / 500 only).
/**
 * The site-kit seam (src/site-kit/api.ts): what the site server and the draft preview rely on — statuses, the headers of
 * each CSP mode, escaping, the document language, section ids in the DOM, and hidden / invalid sections.
 */
import { describe, expect, it } from 'vitest';
import { CMS_PAGE_KINDS, RUM_LIMITS, SITE_CONFIG_SCRIPT_ID, emptyPageDoc, newSection, parsePageDoc, type SitePageDoc } from '@exam/shared';
import {
  SITE_PAGE_TYPES, isSitePageType, renderPlatformPage, renderPlatformView, renderPreviewDocument, type PlatformRenderInput, type PreviewRenderInput,
  type SiteGlobalsView, type SitePageView, type SiteView,
} from '../../src/site-kit/api.js';

const GLOBALS: SiteGlobalsView = { nav: null, footer: null, seoDefaults: null, announcement: null, consentTexts: null, contact: null, social: null };

function page(doc: SitePageDoc, over: Partial<SitePageView> = {}): SitePageView {
  return { id: 1, slug: 'home', kind: 'home', title: { ar: 'الرئيسية', en: 'Home' }, langs: ['ar', 'en'], doc, legalVersion: null, publishedAt: null, ...over };
}

function base(p: SitePageView) {
  return {
    lang: 'ar' as const, path: '/', origin: 'https://exam.tadreb.live', page: p, globals: GLOBALS, media: new Map(),
  };
}
const live = (p: SitePageView, over: Partial<PlatformRenderInput> = {}): PlatformRenderInput => ({ ...base(p), preview: false, csp: 'site', ...over });
const draft = (p: SitePageView, over: Partial<PreviewRenderInput> = {}): PreviewRenderInput => ({ ...base(p), preview: true, csp: 'preview', ...over });

/** A doc as the CMS stores it: parsed with the shared schema (defaults filled). */
function doc(): SitePageDoc {
  const hero = newSection('hero', 'hero01');
  hero.data.title = { ar: 'ذاكر وامتحن أونلاين', en: 'Study and take exams online' };
  const faq = newSection('faq', 'faq001');
  faq.hidden = { ar: false, en: true };
  const r = parsePageDoc({ ...emptyPageDoc(), sections: [hero, faq] });
  if (!r.success) throw new Error(r.error.message);
  return r.data;
}

describe('site-kit seam', () => {
  it('renders a live page: 200, the site CSP, cacheable, the document language', () => {
    const r = renderPlatformPage(live(page(doc())));
    expect(r.status).toBe(200);
    expect(r.headers['Content-Type']).toBe('text/html; charset=utf-8');
    expect(r.headers['Content-Security-Policy']).toContain("script-src 'self'");
    expect(r.headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    expect(r.headers['Content-Security-Policy']).not.toContain('nonce-');
    expect(r.headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(r.headers['Cache-Control']).toContain('must-revalidate');
    expect(r.headers['X-Robots-Tag']).toBeUndefined();
    expect(r.html).toMatch(/^<!doctype html>/i);
    expect(r.html).toMatch(/<html lang="ar" dir="rtl"/);
    expect(r.html).toContain('data-section-id="hero01"');
    expect(r.html).toContain('data-section-id="faq001"');
    const en = renderPlatformPage(live(page(doc()), { lang: 'en', path: '/en' }));
    expect(en.html).toMatch(/<html lang="en" dir="ltr"/);
    expect(en.html).not.toContain('data-section-id="faq001"'); // hidden in English
  });

  it('answers the system pages with their status, and noindex when the page asks for it', () => {
    expect(renderPlatformPage(live(page(doc(), { kind: 'system_404' }))).status).toBe(404);
    expect(renderPlatformPage(live(page(doc(), { kind: 'system_500' }))).status).toBe(500);
    const d = doc();
    d.seo.noindex = true;
    expect(renderPlatformPage(live(page(d))).headers['X-Robots-Tag']).toBe('noindex');
  });

  it('renders a preview: sandboxed, framed by the editor only, never indexed or cached, no Referer', () => {
    const r = renderPreviewDocument(draft(page(doc(), { kind: 'system_404' })));
    expect(r.status).toBe(200);
    expect(r.headers['Content-Security-Policy']).toContain('sandbox allow-scripts allow-popups');
    expect(r.headers['Content-Security-Policy']).toContain("frame-ancestors 'self'");
    expect(r.headers['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(r.headers['X-Robots-Tag']).toBe('noindex');
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(r.headers['Referrer-Policy']).toBe('no-referrer');
    expect(r.html).toContain('<meta name="robots" content="noindex">');
  });

  it('escapes every value', () => {
    const d = doc();
    d.seo.title.ar = '</title><script>alert(1)</script>';
    // without a hero the page title is the h1 (with one, the hero's title is)
    d.sections = d.sections.filter((s) => s.type !== 'hero');
    const r = renderPreviewDocument(draft(page(d, { title: { ar: '<img src=x onerror=alert(1)>', en: '' } })));
    expect(r.html).not.toContain('<script>alert');
    expect(r.html).not.toContain('<img');
    // numbers in visible text are left-to-right isolates (num.ts), so the «1» sits in a <bdi>
    expect(r.html).toContain('&lt;img src=x onerror=alert(<bdi dir="ltr">1</bdi>)&gt;');
    expect(r.html).toContain('&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('never lets a bad section break the page: left out live, listed in the preview', () => {
    const d = doc();
    // a row that slipped past validation (e.g. written before a schema change)
    d.sections.push({ id: 'bad001', type: 'hero', data: { title: 'not bilingual' } } as unknown as SitePageDoc['sections'][number]);
    expect(renderPlatformPage(live(page(d))).html).not.toContain('bad001');
    const r = renderPreviewDocument(draft(page(d)));
    expect(r.status).toBe(200);
    expect(r.html).toContain('data-section-id="bad001"');
  });

  it('names every page with one of the closed page types (the RUM intake accepts only these)', () => {
    expect(new Set(SITE_PAGE_TYPES).size).toBe(SITE_PAGE_TYPES.length);
    for (const t of SITE_PAGE_TYPES) expect(t).toMatch(RUM_LIMITS.pageTypeRe);
    expect(isSitePageType('about')).toBe(true);
    for (const bad of ['Pricing', 'x', '', null, 1, '__proto__', 'toString']) expect(isSitePageType(bad)).toBe(false);
    const typeOf = (html: string) => JSON.parse(new RegExp(`<script type="application/json" id="${SITE_CONFIG_SCRIPT_ID}">(.*?)</script>`).exec(html)![1]!).pageType as unknown;
    const seen = new Set<unknown>();
    for (const kind of CMS_PAGE_KINDS) seen.add(typeOf(renderPlatformPage(live(page(doc(), { kind }))).html));
    const views: SiteView[] = [{ kind: 'not-found' }, { kind: 'error' }];
    const { page: _p, ...rest } = live(page(doc()));
    for (const view of views) seen.add(typeOf(renderPlatformView({ ...rest, view }).html));
    for (const t of seen) expect(isSitePageType(t)).toBe(true);
    expect(seen.size).toBe(8); // 8 page kinds (the built-in 404 / 500 share the system pages' types)
  });
});
