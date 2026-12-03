// Copied from ECMS Pro apps/api/test/site/blocks.spec.ts (commit 22554e87), changed: exam's catalog (no mock drawings, pricing, lead form or signup modes; no CMS seed yet).
/**
 * Every page block of the catalog renders (src/site-kit/blocks/*.ts) — from its defaults and from the showcase
 * content, in every layout, Arabic and English, live and in the preview — never throws, keeps its section id in the DOM,
 * and escapes whatever an editor typed. Plus the page-level rules of DESIGN §9: one h1, the bands, the data blocks.
 */
import { describe, expect, it } from 'vitest';
import { PAGE_BLOCK_TYPES, emptyPageDoc, newSection, parsePageDoc, type SitePageDoc, type SiteSection } from '@exam/shared';
import { renderPlatformPage, renderPreviewDocument } from '../../src/site-kit/api.js';
import { RENDERED_BLOCK_TYPES } from '../../src/site-kit/blocks/index.js';
import { docOf, draft, l, live, page, showcaseDocs, showcaseSections } from './fixtures.js';
import { XSS_CORPUS, assertInert } from './richtext.spec.js';
import { ICONS } from '../../src/site-kit/icons.js';

/** The `<main>` of a rendered document. */
const mainOf = (html: string) => html.slice(html.indexOf('<main id="main">'), html.indexOf('</main>'));

/** Every element tag the site markup may contain, and the attribute names site-kit writes. */
const SITE_TAGS = new Set([
  'main', 'section', 'div', 'span', 'p', 'a', 'b', 'i', 'em', 'strong', 'small', 'code', 'pre', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'figure',
  'figcaption', 'img', 'svg', 'use', 'path', 'rect', 'circle', 'polygon', 'polyline', 'line', 'g', 'bdi', 'input', 'label', 'details', 'summary', 'form', 'button',
  'select', 'option', 'textarea', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'aside', 'hr', 'br', 'nav', 'article', 'header', 'time', 'noscript', 'ellipse', 'defs', 'symbol',
]);
const SITE_ATTRS = new Set([
  'class', 'id', 'href', 'src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding', 'fetchpriority', 'rel', 'target', 'dir', 'lang', 'start', 'scope',
  'role', 'style', 'type', 'name', 'value', 'checked', 'for', 'open', 'hidden', 'method', 'action', 'novalidate', 'required', 'maxlength', 'minlength', 'placeholder',
  'autocomplete', 'inputmode', 'tabindex', 'rows', 'disabled', 'viewbox', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'x', 'y',
  'cx', 'cy', 'r', 'rx', 'ry', 'points', 'x1', 'x2', 'y1', 'y2', 'focusable', 'datetime', 'pattern', 'enterkeyhint', 'spellcheck', 'autocapitalize', 'xmlns',
  'transform', 'opacity', 'shape-rendering', 'preserveaspectratio', 'fill-rule', 'clip-rule',
]);

/** The tags and attribute names of site-kit's own drawings (icons): trusted static markup. */
function drawingVocabulary(): void {
  const strings: string[] = [];
  const walk = (v: unknown) => { if (typeof v === 'string') strings.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(ICONS);
  for (const src of strings) {
    for (const m of src.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>/g)) {
      SITE_TAGS.add(m[1]!.toLowerCase());
      for (const a of m[2]!.matchAll(/\s+([^\s=>]+)(?:="[^"]*")?/g)) SITE_ATTRS.add(a[1]!.toLowerCase());
    }
  }
  for (const bad of ['script', 'iframe', 'object', 'embed', 'style', 'link', 'meta', 'base']) expect(SITE_TAGS.has(bad), bad).toBe(false);
  for (const name of SITE_ATTRS) expect(name.startsWith('on'), name).toBe(false);
}
drawingVocabulary();

describe('blocks', () => {
  it('has a renderer for every page block of the catalog', () => {
    expect([...RENDERED_BLOCK_TYPES].sort()).toEqual([...PAGE_BLOCK_TYPES].sort());
  });

  it('renders every block from its defaults (a new, empty section) without throwing', () => {
    for (const type of PAGE_BLOCK_TYPES) {
      const s = newSection(type, `def${type.replace(/-/g, '')}`.slice(0, 24));
      for (const lang of ['ar', 'en'] as const) {
        const r = renderPlatformPage(live(page(docOf([s])), { lang, path: lang === 'ar' ? '/' : '/en' }));
        expect(r.skipped?.filter((x) => x.reason === 'error'), type).toEqual([]);
        expect(r.status).toBe(200);
        // the preview always answers the section's id (click-to-select), even when it has nothing to show yet
        expect(renderPreviewDocument(draft(page(docOf([s])), { lang })).html, type).toContain(`data-section-id="${s.id}"`);
      }
    }
  });

  it('renders the showcase (every block × layout × picture) in both languages, live and in the preview', () => {
    const docs = showcaseDocs();
    expect(docs.reduce((n, d) => n + d.sections.length, 0)).toBeGreaterThan(25);
    for (const [lang, doc] of docs.flatMap((d) => (['ar', 'en'] as const).map((lg) => [lg, d] as const))) {
      const r = renderPlatformPage(live(page(doc), { lang, path: lang === 'ar' ? '/' : '/en' }));
      expect(r.skipped ?? [], lang).toEqual([]);
      for (const s of doc.sections) expect(r.html, s.id).toContain(`data-section-id="${s.id}"`);
      const main = mainOf(r.html);
      expect(main.match(/<h1[\s>]/g)?.length, 'one h1').toBe(1);
      assertInert(main, SITE_TAGS, SITE_ATTRS);
      expect(main).not.toContain('undefined');
      expect(main).not.toContain('[object');
      expect(main).not.toContain('{{');
      const p = renderPreviewDocument(draft(page(doc), { lang }));
      expect(p.status).toBe(200);
      expect(p.skipped ?? []).toEqual([]);
    }
  });

  it('courses: a card per chosen course linking to its page, with the "from" price; left out live without courses, a note in the preview', () => {
    const s = newSection('courses', 'courses01');
    const ar = renderPlatformPage(live(page(docOf([s]))));
    expect(ar.html.match(/class="group card course-card"/g)).toHaveLength(2);
    expect(ar.html).toContain('<h3><a href="/courses/physics-3">فيزياء الصف الثالث</a></h3>');
    expect(ar.html).toContain('class="course-price">يبدأ من');
    expect(ar.html).toContain('تظهر الأسعار بعد تسجيل الدخول'); // the course without a price line
    expect(ar.html).not.toContain('<p></p>'); // no subtitle: no empty lead
    expect(renderPlatformPage(live(page(docOf([s])), { lang: 'en', path: '/en' })).html).toContain('<h3><a href="/en/courses/physics-3">');
    const untitled = { ...s, data: { ...s.data, title: l('', '') } };
    expect(renderPlatformPage(live(page(docOf([untitled])))).html).toContain('<h2><a href="/courses/physics-3">'); // no level skipped

    const none = renderPlatformPage(live(page(docOf([s])), { courses: [] }));
    expect(none.html).not.toContain('data-section-id="courses01"');
    expect(none.skipped ?? []).toEqual([]);
    const note = renderPreviewDocument(draft(page(docOf([s])), { courses: [] })).html;
    expect(note).toContain('data-section-id="courses01"');
    expect(note).toContain('لا توجد كورسات منشورة بعد');

    // the section left out does not break the white / paper alternation of the others
    const grid = (id: string) => newSection('feature-grid', id);
    const r = renderPlatformPage(live(page(docOf([grid('gridone1'), s, grid('gridtwo2')])), { courses: [] })).html;
    const bandOf = (id: string) => new RegExp(`class="band band-(\\w+)[^"]*" data-section-id="${id}"`).exec(r)?.[1];
    expect(bandOf('gridone1')).toBeDefined();
    expect(bandOf('gridtwo2')).not.toBe(bandOf('gridone1'));
  });

  it('a section the catalog no longer accepts, or one hidden in the language, is left out live and flagged in the preview', () => {
    const doc = showcaseDocs()[0]!;
    const hidden = { ...doc.sections[1]!, hidden: { ar: true, en: false } } as SiteSection;
    const bad = { id: 'bad001', type: 'faq', data: { title: 'not bilingual' } } as unknown as SiteSection;
    const d = { ...doc, sections: [doc.sections[0]!, hidden, bad] };
    const r = renderPlatformPage(live(page(d)));
    expect(r.html).not.toContain(`data-section-id="${hidden.id}"`);
    expect(r.html).not.toContain('bad001');
    expect(r.skipped?.map((x) => x.reason).sort()).toEqual(['hidden', 'invalid']);
    const p = renderPreviewDocument(draft(page(d)));
    expect(p.html).toContain(`data-section-id="${hidden.id}"`);
    expect(p.html).toContain('data-section-id="bad001"');
    expect(p.html).toContain('section-flag');
  });

  it('escapes the XSS corpus typed into every text of every block', () => {
    const corpus = XSS_CORPUS.filter((x) => x.length <= 40);
    const poison = (v: unknown, i: { n: number }): unknown => {
      if (Array.isArray(v)) return v.map((x) => poison(x, i));
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (typeof o['ar'] === 'string' && typeof o['en'] === 'string' && Object.keys(o).length === 2) {
          const text = corpus[i.n++ % corpus.length]!;
          return { ar: text, en: text };
        }
        return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, poison(x, i)]));
      }
      return v;
    };
    // a payload longer than a field's cap is replaced by a short one (the section must stay valid to be rendered)
    const SHORT = `<i>"'&`;
    const fit = (sections: unknown[]): SitePageDoc => {
      const r = parsePageDoc({ ...emptyPageDoc(), sections });
      if (r.success) return r.data;
      const copy = structuredClone(sections) as Record<string, unknown>[];
      for (const issue of r.error.issues) {
        if (issue.code !== 'too_big' || issue.path[0] !== 'sections') continue;
        let o: Record<string, unknown> = { sections: copy };
        for (const k of issue.path.slice(0, -1)) o = o[k as string] as Record<string, unknown>;
        o[issue.path[issue.path.length - 1] as string] = SHORT;
      }
      return docOf(copy);
    };
    const all = showcaseSections().map((s) => ({ ...s, data: poison(s.data, { n: 0 }) }));
    const docs = [fit(all)];
    for (const [lang, doc] of docs.flatMap((d) => (['ar', 'en'] as const).map((lg) => [lg, d] as const))) {
      const r = renderPlatformPage(live(page(doc, { title: l(corpus[0]!, corpus[1]!) }), { lang }));
      expect(r.skipped ?? []).toEqual([]);
      const main = mainOf(r.html);
      assertInert(main, SITE_TAGS, SITE_ATTRS);
      expect(main).not.toContain('<script');
      expect(r.html.slice(0, r.html.indexOf('<body'))).not.toMatch(/<script>|onerror=alert/);
    }
  });

  it('gives the page one h1: the first hero, else a page hero with the page title', () => {
    const faq = showcaseSections().find((s) => s.type === 'faq')!;
    const r = renderPlatformPage(live(page(docOf([faq]), { kind: 'standard', slug: 'about', title: l('من نحن', 'About us') }), { path: '/about' }));
    expect(r.html.match(/<h1[\s>]/g)?.length).toBe(1);
    expect(r.html).toContain('<h1 id="page-title">من نحن</h1>');
    const twoHeroes = showcaseSections().filter((s) => s.type === 'hero');
    expect(renderPlatformPage(live(page(docOf(twoHeroes)))).html.match(/<h1[\s>]/g)?.length).toBe(1);
  });

  it('alternates white and paper bands, and closes the hero with the trust bar on its paper', () => {
    const pick = (id: string) => showcaseSections().find((s) => s.id === id)!;
    const doc = docOf([pick('herosplit'), pick('statsfacts'), pick('featurerowspairs'), pick('featurebentodefault'), pick('producttourtabs'), pick('stepsrow'), pick('ctabandcontrast')]);
    const html = renderPlatformPage(live(page(doc))).html;
    const band = (id: string) => new RegExp(`<section[^>]*class="([^"]*)"[^>]*data-section-id="${id}"`).exec(html)?.[1] ?? '';
    expect(band('statsfacts')).toContain('trust');
    expect(band('featurerowspairs')).toContain('band-white');
    expect(band('featurebentodefault')).toContain('band-paper');
    expect(band('producttourtabs')).toContain('band-ink');
    expect(band('stepsrow')).toContain('band-white');
    expect(band('ctabandcontrast')).toContain('cta-band');
  });

  it('adds frame-src only on a page with a video facade, and FAQPage JSON-LD from the faq', () => {
    const video = showcaseSections().find((s) => s.type === 'video')!;
    const faq = showcaseSections().find((s) => s.type === 'faq' && s.variant === 'accordion')!;
    const withVideo = renderPlatformPage(live(page(docOf([video]))));
    expect(withVideo.headers['Content-Security-Policy']).toContain('frame-src https://www.youtube-nocookie.com;');
    expect(withVideo.html).toContain('data-youtube="dQw4w9WgXcQ"');
    expect(withVideo.html).not.toMatch(/<iframe/); // the frame loads on click only
    const withFaq = renderPlatformPage(live(page(docOf([faq]))));
    expect(withFaq.headers['Content-Security-Policy']).not.toContain('frame-src');
    expect(withFaq.html).toContain('"@type":"FAQPage"');
  });
});
