// Copied from ECMS Pro apps/api/test/site/html.spec.ts (commit 22554e87), changed: exam's paths (the SPA at /learn); no /signin.
/**
 * site-kit's HTML builder (src/site-kit/html.ts) and the small pure helpers every block relies on: the escaper and
 * SafeHtml, the link sanitizer (url.ts), numbers left to right (num.ts) and public paths (paths.ts).
 */
import { describe, expect, it } from 'vitest';
import { attrs, esc, html, isSafeHtml, join, toHtml, trusted } from '../../src/site-kit/html.js';
import { currencyLabel, formatNumber, money, num, numText } from '../../src/site-kit/num.js';
import { sitePagePath } from '../../src/site-kit/paths.js';
import { isSitePagePath, langPath, linkRel, localizeHref, safeHref, splitLang, whatsAppUrl } from '../../src/site-kit/url.js';

describe('html`` and SafeHtml', () => {
  it('escapes every interpolated string, in text and in quoted attributes', () => {
    const v = `<script>alert("x")</script>&'`;
    expect(esc(v)).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;');
    expect(html`<p title="${v}">${v}</p>`.html).toBe(`<p title="${esc(v)}">${esc(v)}</p>`);
  });

  it('keeps SafeHtml as is, renders nothing for null / undefined / false, joins arrays', () => {
    const inner = html`<b>${'<i>'}</b>`;
    expect(html`<p>${inner}</p>`.html).toBe('<p><b>&lt;i&gt;</b></p>');
    expect(html`${null}${undefined}${false}|${0}|${NaN}`.html).toBe('|0|');
    expect(html`<ul>${['<a>', html`<li>x</li>`]}</ul>`.html).toBe('<ul>&lt;a&gt;<li>x</li></ul>');
    expect(join(['a', html`<br>`, '', null], html`,`).html).toBe('a,<br>');
  });

  it('never accepts a plain object or a look-alike as markup', () => {
    const fake = { html: '<script>x</script>' } as unknown as string;
    expect(html`${fake}`.html).toBe('');
    expect(isSafeHtml({ html: '<b>' })).toBe(false);
    expect(isSafeHtml(trusted('<b>'))).toBe(true);
  });

  it('refuses to be coerced to a string (no accidental unescaped concatenation)', () => {
    const s = html`<b>x</b>`;
    expect(() => `${s as unknown as string}`).toThrow(/coerced/);
    expect(() => '<p>' + (s as unknown as string)).toThrow(/coerced/);
    expect(toHtml(s)).toBe('<b>x</b>');
  });

  it('attrs(): escapes values, drops empty ones and names that are not plain attribute names', () => {
    expect(attrs({ href: '/a?b=1&c="2"', hidden: true, title: null, disabled: false, 'onclick="x"': 'y', 'data-x': 3 }).html)
      .toBe(' href="/a?b=1&amp;c=&quot;2&quot;" hidden data-x="3"');
  });
});

describe('links (url.ts)', () => {
  it('accepts same-site paths, anchors, https, mailto, tel and wa.me only', () => {
    for (const ok of ['/', '/pricing', '/blog/x?y=1#z', '#faq', 'https://tadreb.live', 'mailto:a@b.co', 'tel:+201000000000', 'https://wa.me/201000000000']) expect(safeHref(ok)).toBe(ok);
    for (const bad of [
      'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<b>', 'vbscript:x', 'http://evil.com',
      '//evil.com', '/\\evil.com', '\\\\evil.com', '', 'ftp://x', 'https://', null, undefined,
    ]) expect(safeHref(bad as string)).toBeNull();
  });

  it('localizes same-site pages for the English site, never the SPA, API or files', () => {
    expect(localizeHref('/pricing', 'en')).toBe('/en/pricing');
    expect(localizeHref('/', 'en')).toBe('/en');
    expect(localizeHref('/#faq', 'en')).toBe('/en#faq');
    expect(localizeHref('/about?x=1', 'en')).toBe('/en/about?x=1');
    expect(localizeHref('/pricing', 'ar')).toBe('/pricing');
    for (const p of ['/learn', '/learn/login', '/files/a.webp', '/media/f.woff2', '/api/x', '/en/pricing']) expect(localizeHref(p, 'en')).toBe(p);
    expect(localizeHref('javascript:alert(1)', 'en')).toBeNull();
    expect(isSitePagePath('//evil.com')).toBe(false);
  });

  it('external links never get the opener; WhatsApp opens in a new tab', () => {
    expect(linkRel('https://tadreb.live')).toEqual({ rel: 'noopener', target: null });
    expect(linkRel('https://wa.me/2010')).toEqual({ rel: 'noopener', target: '_blank' });
    expect(linkRel('/pricing')).toEqual({ rel: null, target: null });
  });

  it('builds the sales WhatsApp link from digits only', () => {
    expect(whatsAppUrl('201000000000', 'السلام عليكم')).toBe(`https://wa.me/201000000000?text=${encodeURIComponent('السلام عليكم')}`);
    for (const bad of [null, '', '+201000000000', '2010', 'abc', '20100000000012345']) expect(whatsAppUrl(bad)).toBeNull();
  });

  it('splits the language prefix', () => {
    expect(splitLang('/en')).toEqual({ lang: 'en', path: '/' });
    expect(splitLang('/en/pricing')).toEqual({ lang: 'en', path: '/pricing' });
    expect(splitLang('/english')).toEqual({ lang: 'ar', path: '/english' });
    expect(langPath('/blog?page=2', 'en')).toBe('/en/blog?page=2');
  });
});

describe('public paths (paths.ts)', () => {
  it('maps CMS pages to their public path; system pages and reserved first segments have none', () => {
    expect(sitePagePath({ slug: 'home', kind: 'home' }, 'ar')).toBe('/');
    expect(sitePagePath({ slug: 'home', kind: 'home' }, 'en')).toBe('/en');
    expect(sitePagePath({ slug: 'about', kind: 'about' }, 'en')).toBe('/en/about');
    expect(sitePagePath({ slug: 'p/spring', kind: 'landing' }, 'ar')).toBe('/p/spring');
    expect(sitePagePath({ slug: '404', kind: 'system_404' }, 'ar')).toBeNull();
    for (const slug of ['learn', 'learn/x', 'courses/x', 'files/x', 'media/x', 'api', 'en', 'en/x']) expect(sitePagePath({ slug, kind: 'standard' }, 'ar')).toBeNull();
  });
});

describe('numbers left to right (num.ts)', () => {
  it('formats with Western digits and thousands separators', () => {
    expect(formatNumber(1140)).toBe('1,140');
    expect(formatNumber(950.5)).toBe('950.50');
    expect(formatNumber(-1234567)).toBe('-1,234,567');
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(NaN)).toBe('');
  });

  it('wraps a number in one <bdi dir="ltr"> isolate; money keeps its currency inside it', () => {
    expect(num(14).html).toBe('<bdi dir="ltr">14</bdi>');
    expect(num('14%').html).toBe('<bdi dir="ltr">14%</bdi>');
    expect(money(1140, 'ar').html).toBe('<bdi dir="ltr">1,140 ج.م</bdi>');
    expect(money(1140, 'en').html).toBe('<bdi dir="ltr">EGP 1,140</bdi>');
    expect(money(1140, 'ar', { small: true }).html).toBe('<bdi dir="ltr">1,140<small>ج.م</small></bdi>');
    expect(currencyLabel('en')).toBe('EGP');
  });

  it('isolates every number inside running text and escapes the rest', () => {
    expect(numText('تجربة 14 يومًا بنسبة 14% من 4:00 إلى 10/10/2026').html)
      .toBe('تجربة <bdi dir="ltr">14</bdi> يومًا بنسبة <bdi dir="ltr">14%</bdi> من <bdi dir="ltr">4:00</bdi> إلى <bdi dir="ltr">10/10/2026</bdi>');
    expect(numText('ST00142 and A4 stay, 1,140 moves').html).toBe('ST00142 and A4 stay, <bdi dir="ltr">1,140</bdi> moves');
    expect(numText('<b>3</b>').html).toBe('&lt;b&gt;<bdi dir="ltr">3</bdi>&lt;/b&gt;');
  });
});
