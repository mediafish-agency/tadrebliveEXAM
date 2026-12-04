// Copied from ECMS Pro apps/api/test/site/seo.spec.ts (commit 22554e87), changed: exam (03 D10): exam's product name, robots and JSON-LD; no themes, plans, blog, help or /signin.
/**
 * The head and the machine-readable parts of the public site (docs/SAAS-DESIGN.md §1.5, §1.6): CSP builder, title /
 * description / canonical / hreflang (only when both languages are offered AND complete), Open Graph with the 1200×630
 * JPEG, verification allowlist, JSON-LD (escaped data blocks; Offers from live prices with VAT), sitemap, robots,
 * security.txt, and the site's own views (404 / 500).
 */
import { describe, expect, it } from 'vitest';
import { newSection } from '@exam/shared';
import { renderPlatformPage, renderPlatformView, renderPreviewDocument, type PlatformViewRenderInput, type SiteView } from '../../src/site-kit/api.js';
import { buildCsp } from '../../src/site-kit/csp.js';
import { jsonLdScript, scriptJson } from '../../src/site-kit/jsonld.js';
import { robotsTxt, securityTxt, sitemapEntries, sitemapXml } from '../../src/site-kit/sitemap.js';
import { GLOBALS, MEDIA, ORIGIN, docOf, draft, l, live, page, showcaseSections } from './fixtures.js';

const SITE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; "
  + "form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests";

const hero = () => showcaseSections().find((s) => s.type === 'hero' && s.variant === 'split')!;
const head = (html: string) => html.slice(0, html.indexOf('</head>'));

function view(v: SiteView, over: Partial<PlatformViewRenderInput> = {}) {
  return renderPlatformView({
    lang: 'ar', path: '/x', origin: ORIGIN, globals: GLOBALS, media: MEDIA, view: v, preview: false, csp: 'site', ...over,
  });
}

describe('CSP (§1.6)', () => {
  it('is exactly the §1.6 policy; frame-src only for a video or map facade; the preview is a sandbox', () => {
    expect(buildCsp('site')).toBe(SITE_CSP);
    expect(buildCsp('site', { video: true })).toBe(SITE_CSP.replace("frame-ancestors 'none'", "frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'"));
    expect(buildCsp('site', { video: true, map: true })).toContain('frame-src https://www.youtube-nocookie.com https://www.google.com;');
    expect(buildCsp('preview')).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
    const r = renderPlatformPage(live(page(docOf([hero()]))));
    expect(r.headers['Content-Security-Policy']).toBe(SITE_CSP);
    // nothing inline to allow: no inline script, no inline handler; scripts are data blocks or the one site.js
    for (const m of r.html.matchAll(/<script\b([^>]*)>/g)) expect(m[1]).toMatch(/type="application\/(ld\+)?json"|src="\/site\.js\?v=[0-9a-f]{8}" defer/);
  });
});

describe('head SEO (§1.5)', () => {
  it('title, description, canonical without the query, OG / Twitter with the 1200×630 JPEG', () => {
    const doc = docOf([hero()]);
    doc.seo.title = l('من نحن', 'About us');
    doc.seo.description = l('كورسات وامتحانات أونلاين.', 'Online courses and exams.');
    doc.seo.ogImageMediaId = 1;
    const r = renderPlatformPage(live(page(doc, { kind: 'about', slug: 'about' }), { path: '/about', query: { x: '1' } }));
    const h = head(r.html);
    expect(h).toContain('<title>من نحن | تدريب لايف</title>');
    expect(h).toContain('<meta name="description" content="كورسات وامتحانات أونلاين.">');
    expect(h).toContain(`<link rel="canonical" href="${ORIGIN}/about">`);
    expect(h).toContain(`<meta property="og:image" content="${ORIGIN}/files/ab/abc-og.jpg"><meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`);
    expect(h).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(h).toContain('<meta property="og:locale" content="ar_EG">');
    expect(h).toContain('<html lang="ar" dir="rtl"');
    expect(r.html).toMatch(/^<!doctype html>\n<html lang="ar" dir="rtl">/);
    // the home page follows the same shared rule (seoTitle: the copy deck counts the suffix too); no part = the site
    const home = docOf([hero()]);
    home.seo.title = l('كورسات وامتحانات أونلاين', 'Online courses and exams');
    expect(renderPlatformPage(live(page(home))).html).toContain('<title>كورسات وامتحانات أونلاين | تدريب لايف</title>');
    expect(renderPlatformPage(live(page(docOf([hero()])))).html).toContain('<title>تدريب لايف</title>');
    expect(renderPlatformPage(live(page(docOf([hero()])), { lang: 'en', path: '/en' })).html).toContain('<title>tadreb.live</title>');
  });

  it('hreflang ar-EG / en / x-default only when both languages are offered and complete', () => {
    const complete = docOf([hero()]);
    const both = head(renderPlatformPage(live(page(complete))).html);
    expect(both).toContain(`<link rel="alternate" hreflang="ar-EG" href="${ORIGIN}/">`);
    expect(both).toContain(`<link rel="alternate" hreflang="en" href="${ORIGIN}/en">`);
    expect(both).toContain(`<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">`);
    expect(renderPlatformPage(live(page(complete))).html).toContain('hreflang="en"'); // the language switch too
    // English not offered
    expect(head(renderPlatformPage(live(page(complete, { langs: ['ar'] }))).html)).not.toContain('hreflang');
    // English offered but incomplete: a text the catalog requires (a badge's) left blank — missingRequired, as publish
    const h = hero() as ReturnType<typeof hero> & { data: { badges: { icon: string; text: { ar: string; en: string } }[] } };
    const half = docOf([{ ...h, data: { ...h.data, badges: [{ icon: 'check', text: l('نتيجة فورية', '') }] } }]);
    const r = renderPlatformPage(live(page(half)));
    expect(head(r.html)).not.toContain('hreflang');
    expect(r.html).not.toContain('href="/en"');
  });

  it('noindex from the page SEO and on the system pages; only the allowlisted verification tags', () => {
    const doc = docOf([hero()]);
    doc.seo.noindex = true;
    const r = renderPlatformPage(live(page(doc)));
    expect(r.headers['X-Robots-Tag']).toBe('noindex');
    expect(r.html).toContain('<meta name="robots" content="noindex">');
    expect(renderPlatformPage(live(page(docOf([hero()]), { kind: 'system_404', slug: '404' }))).html).toContain('<meta name="robots" content="noindex">');
    const h = head(renderPlatformPage(live(page(docOf([hero()])))).html);
    expect(h).toContain('<meta name="google-site-verification" content="abc-123_XYZ">');
    expect(h).not.toContain('evil');
  });
});

describe('JSON-LD (§1.5)', () => {
  it('is an escaped data block no text can close', () => {
    const s = jsonLdScript([{ '@type': 'Thing', name: '</script><script>alert(1)</script>&\u2028' }]).html;
    expect(s.startsWith('<script type="application/ld+json">')).toBe(true);
    expect(s.slice(35, -9)).not.toMatch(new RegExp('[<>&\\u2028]'));
    expect(JSON.parse(scriptJson({ a: '</script>' }))).toEqual({ a: '</script>' });
  });

  it('home: Organization (support contact, safe social links) and WebSite', () => {
    const html = renderPlatformPage(live(page(docOf([hero()])))).html;
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as { '@graph': Record<string, unknown>[] };
    expect(ld['@graph'].map((x) => x['@type'])).toEqual(['Organization', 'WebSite']);
    const org = ld['@graph'][0] as { sameAs: string[]; contactPoint: { email: string } };
    expect(org.sameAs).toEqual(['https://facebook.com/tadreb.live']); // the javascript: one is dropped
    expect(org.contactPoint.email).toBe('support@tadreb.live');
    expect(renderPlatformPage(live(page(docOf([hero()]), { kind: 'about', slug: 'about' }), { path: '/about' })).html).not.toContain('"Organization"');
  });

  it('FAQPage from a faq block', () => {
    const faq = newSection('faq', 'faq001');
    faq.data.items = [{ q: l('سؤال؟', 'Question?'), a: l('**جواب** مع [رابط](/x).', 'An answer.') }];
    const html = renderPlatformPage(live(page(docOf([hero(), faq])))).html;
    expect(html).toContain('{"@type":"Question","name":"سؤال؟","acceptedAnswer":{"@type":"Answer","text":"جواب مع رابط."}}');
  });
});

describe('sitemap, robots, security.txt', () => {
  it('lists indexable pages per language, with xhtml alternates only for complete pairs', () => {
    const home = page(docOf([hero()]));
    const arOnly = page(docOf([hero()]), { id: 2, slug: 'about', kind: 'about', langs: ['ar'] });
    const hidden = page({ ...docOf([hero()]), seo: { ...docOf([hero()]).seo, noindex: true } }, { id: 3, slug: 'p/secret', kind: 'landing' });
    const system = page(docOf([hero()]), { id: 4, slug: '404', kind: 'system_404' });
    const entries = sitemapEntries({ pages: [home, arOnly, hidden, system] });
    const xml = sitemapXml(ORIGIN, entries);
    expect(xml).toContain(`<url><loc>${ORIGIN}/</loc><lastmod>2026-10-08T12:00:00.000Z</lastmod><xhtml:link rel="alternate" hreflang="ar-EG" href="${ORIGIN}/"/>`);
    expect(xml).toContain(`<loc>${ORIGIN}/en</loc>`);
    expect(xml).toContain(`<url><loc>${ORIGIN}/about</loc><lastmod>2026-10-08T12:00:00.000Z</lastmod></url>`);
    expect(xml).not.toContain('/en/about');
    expect(xml).not.toContain('secret');
    expect(xml).not.toContain('404');
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it('lists the category pages in both languages, none for an empty tree (S6)', () => {
    const xml = sitemapXml(ORIGIN, sitemapEntries({ pages: [], categories: [{ id: 1 }, { id: 12 }] }));
    for (const p of ['/categories', '/en/categories', '/categories/1', '/en/categories/12']) expect(xml).toContain(`<loc>${ORIGIN}${p}</loc>`);
    expect(xml).toContain(`<xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/en/categories/12"/>`);
    expect(sitemapEntries({ pages: [], categories: [] })).toEqual([]);
  });

  it('robots: disallows the student SPA, the API and the preview', () => {
    expect(robotsTxt(ORIGIN)).toBe(`User-agent: *\nDisallow: /learn/\nDisallow: /api/\nDisallow: /__preview/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
  });

  it('security.txt: a contact and an Expires under a year ahead', () => {
    const txt = securityTxt(ORIGIN, { email: 'security@tadreb.live' }, new Date('2026-10-09T00:00:00Z'));
    expect(txt).toContain('Contact: mailto:security@tadreb.live');
    expect(txt).toContain('Expires: 2027-09-01T00:00:00.000Z');
    expect(securityTxt(ORIGIN, { email: 'bad email' })).toContain(`Contact: ${ORIGIN}/contact`);
  });
});

describe('rendering allocates no ICU formatter', () => {
  it('builds no Intl object per render (each holds native memory only a GC frees: hundreds of MB under load)', () => {
    const real = Intl.DateTimeFormat;
    let built = 0;
    const counting = new Proxy(real, { construct(target, args) { built++; return Reflect.construct(target, args); }, apply(target, self, args) { built++; return Reflect.apply(target, self, args); } });
    (Intl as { DateTimeFormat: unknown }).DateTimeFormat = counting;
    try {
      for (const lang of ['ar', 'en'] as const) {
        renderPlatformPage(live(page(docOf(showcaseSections())), { lang }));
        view({ kind: 'not-found' }, { lang, path: '/x' });
        view({ kind: 'error' }, { lang, path: '/x' });
      }
    } finally {
      (Intl as { DateTimeFormat: unknown }).DateTimeFormat = real;
    }
    expect(built).toBe(0);
  });
});

describe('the site’s own views', () => {
  it('the built-in 404 and 500 answer their status, noindex, no hreflang', () => {
    const nf = view({ kind: 'not-found' }, { path: '/nope' });
    expect(nf.status).toBe(404);
    expect(nf.headers['X-Robots-Tag']).toBe('noindex');
    expect(head(nf.html)).not.toContain('hreflang');
    expect(view({ kind: 'error' }, { path: '/x' }).status).toBe(500);
  });

  it('the page carries its config as one JSON data block for site.js; no tracking, no consent banner', () => {
    const html = renderPlatformPage(live(page(docOf([hero()])))).html;
    const cfg = JSON.parse(/<script type="application\/json" id="ecms-site">([^<]*)<\/script>/.exec(html)![1]!);
    expect(cfg).toEqual({ v: 1, lang: 'ar', hostKind: 'platform', pageType: 'home', consent: { version: 1 }, collect: false, rumSample: 0 });
    expect(html).not.toContain('id="ecms-site-api"');
    expect(html).not.toContain('data-consent-banner');
    expect(html).toContain('<link rel="preload" href="/media/rubik-arabic-wght-normal-X.woff2" as="font" type="font/woff2" crossorigin>');
    expect(html).toContain('<link rel="stylesheet" href="/site.css?v=12345678">');
    expect(html).toContain('<a class="skip-link" href="#main">');
    // the preview says so to site.js
    const p = renderPreviewDocument(draft(page(docOf([hero()])))).html;
    expect(JSON.parse(/<script type="application\/json" id="ecms-site">([^<]*)<\/script>/.exec(p)![1]!)).toMatchObject({ collect: false, rumSample: 0, preview: true });
  });
});
