// Copied from ECMS Pro apps/api/test/site/richtext.spec.ts (commit 22554e87), changed: exam's blocks.
/**
 * Rich text of the public sites (src/site-kit/richtext.ts): Markdown with html:false semantics, links only through the
 * shared allowlist, images only from /files/, headings below the page's h1, numbers left to right — and an XSS corpus.
 */
import { describe, expect, it } from 'vitest';
import { plainText } from '../../src/site-kit/jsonld.js';
import { markdown, renderMarkdown } from '../../src/site-kit/richtext.js';

const md = (src: string, lang: 'ar' | 'en' = 'ar') => markdown(src, lang).html;

const RICH_TAGS = new Set(['p', 'a', 'img', 'h2', 'h3', 'h4', 'strong', 'em', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote', 'aside', 'hr', 'br', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'bdi']);
const RICH_ATTRS = new Set(['class', 'id', 'href', 'src', 'alt', 'width', 'height', 'loading', 'decoding', 'rel', 'target', 'dir', 'start', 'scope', 'role', 'tabindex']);

/**
 * Every REAL tag of `out` (escaped text is just text) is an allowlisted element with allowlisted attributes, and every
 * href / src is a same-site path, an anchor or https (rich text never emits anything else).
 */
export function assertInert(out: string, tags: ReadonlySet<string> = RICH_TAGS, names: ReadonlySet<string> = RICH_ATTRS): void {
  for (const m of out.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>/g)) {
    expect(tags.has(m[1]!.toLowerCase()), `tag <${m[1]}>`).toBe(true);
    for (const a of m[2]!.matchAll(/\s+([^\s=>]+)(?:="([^"]*)")?/g)) {
      const name = a[1]!.toLowerCase();
      expect(names.has(name) || name.startsWith('data-') || name.startsWith('aria-'), `attribute ${name} on <${m[1]}>`).toBe(true);
      if (name === 'href' || name === 'src') expect(a[2], `${name}="${a[2]}"`).toMatch(/^(\/(?!\/)|#|https:\/\/|mailto:|tel:)/);
    }
  }
  // nothing that looks like a tag survives unescaped (a "<" is always the start of an allowlisted tag)
  expect(out.replace(/<\/?[a-zA-Z][^>]*>/g, '')).not.toMatch(/[<>"]/);
}

export const XSS_CORPUS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '"><svg onload=alert(1)>',
  "'><iframe src=javascript:alert(1)>",
  '[click](javascript:alert(1))',
  '[click](JAVASCRIPT:alert(1))',
  '[click]( javascript:alert(1) )',
  '[click](java&#115;cript:alert(1))',
  '[click](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
  '[click](//evil.com)',
  '[click](http://evil.com)',
  '[x](https://ok.example "title" onmouseover=alert(1))',
  '![x](javascript:alert(1))',
  '![x](https://evil.com/a.png)',
  '![x" onerror="alert(1)](/files/a.png)',
  '<a href="javascript:alert(1)">x</a>',
  '<https://evil.com" onclick="alert(1)>',
  '<javascript:alert(1)>',
  '`<script>alert(1)</script>`',
  '```\n<script>alert(1)</script>\n```',
  '> <script>alert(1)</script>',
  '| <b onclick=x> | b |\n|---|---|\n| <i> | x |',
  '**<img src=x onerror=alert(1)>**',
  '[<img src=x onerror=alert(1)>](/pricing)',
  '<<script>script>alert(1)<</script>/script>',
  ' <script> ',
];

describe('rich text', () => {
  it('renders the supported Markdown subset', () => {
    const r = renderMarkdown('# عنوان\n\n## أولًا\n\nفقرة فيها **غامق** و*مائل* و`كود`.\n\n### فرعي\n\n- أ\n- ب\n\n1. واحد\n2. اثنان\n\n> اقتباس\n\n---\n\n| أ | ب |\n|---|---|\n| 1 | 2 |', { lang: 'ar', idPrefix: 'p-' });
    const out = r.html.html;
    expect(out).toContain('<h2 id="p-h-1">عنوان</h2>'); // the body's top heading is an h2: the page owns the h1
    expect(out).toContain('<h3 id="p-h-2">أولًا</h3>');
    expect(out).toContain('<h4>فرعي</h4>');
    expect(out).toContain('<strong>غامق</strong>');
    expect(out).toContain('<em>مائل</em>');
    expect(out).toContain('<code>كود</code>');
    expect(out).toContain('<ul><li>أ</li><li>ب</li></ul>');
    expect(out).toContain('<ol><li>واحد</li><li>اثنان</li></ol>');
    expect(out).toContain('<blockquote><p>اقتباس</p></blockquote>');
    expect(out).toContain('<hr>');
    expect(out).toContain('<th scope="col">أ</th>');
    expect(out).toContain('<div class="table-wrap" role="region" tabindex="0" aria-label="جدول: أ، ب"><table>'); // scrollable by keyboard
    expect(out).toContain('<td><bdi dir="ltr">1</bdi></td>');
    expect(r.headings.map((h) => [h.level, h.text])).toEqual([[2, 'عنوان'], [3, 'أولًا']]);
    // a body that starts lower never skips a level after the h1
    expect(md('### أولًا\n\n#### فرعي')).toBe('<h2 id="h-1">أولًا</h2><h3 id="h-2">فرعي</h3>');
  });

  it('links: same-site localized, external with noopener, refused targets as plain text', () => {
    expect(md('[الأسعار](/pricing)', 'en')).toContain('<a class="link" href="/en/pricing">');
    expect(md('[tadreb](https://tadreb.live)')).toContain('<a class="link" href="https://tadreb.live" rel="noopener">tadreb</a>');
    expect(md('اقرأ https://tadreb.live/x.')).toContain('href="https://tadreb.live/x"');
    // linkify without fuzzy links (markdown-it fuzzyLink: false): no bare hosts, no http:, no protocol-relative
    for (const bare of ['www.example.com', 'example.com', 'http://example.com', '//example.com']) expect(md(`اقرأ ${bare}`)).not.toContain('<a');
    expect(md('[x](javascript:alert(1))')).toBe('<p>x</p>');
    expect(md('[x](http://evil.com)')).toBe('<p>x</p>');
    expect(md('http://evil.com')).not.toContain('<a');
  });

  it('images only from uploaded files, with their size when known', () => {
    const r = renderMarkdown('![الشاشة](/files/ab/a.webp)', { lang: 'ar', imageSize: () => ({ width: 640, height: 360 }) });
    expect(r.html.html).toContain('<img src="/files/ab/a.webp" alt="الشاشة" width="640" height="360" loading="lazy" decoding="async">');
    expect(md('![x](https://evil.com/a.png)')).toBe('<p>x</p>');
  });

  it('callouts from [!info] / [!tip] / [!warning] quotes', () => {
    expect(md('> [!warning]\n> انتبه')).toBe('<aside class="callout callout-warning"><p>انتبه</p></aside>');
  });

  it('turns every entry of the XSS corpus into inert text', () => {
    for (const src of XSS_CORPUS) {
      for (const lang of ['ar', 'en'] as const) {
        const out = md(src, lang);
        assertInert(out);
        expect(out).not.toContain('<script');
      }
    }
    expect(md('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(<bdi dir="ltr">1</bdi>)&lt;/script&gt;</p>');
  });

  it('survives hostile structure (deep nesting, long input) without throwing', () => {
    expect(() => md('> '.repeat(500) + 'x')).not.toThrow();
    expect(() => md('- '.repeat(300) + 'x')).not.toThrow();
    expect(() => md('['.repeat(5000) + '](x)')).not.toThrow();
    expect(() => md('*'.repeat(5000))).not.toThrow();
  });

  it('renders a hostile 100 000-character body (the post cap) in linear time, without exhausting the stack', () => {
    // each of these took seconds to tens of seconds when an opener re-scanned the rest of the text (or overflowed the
    // stack): the API's preview renders drafts on its own event loop, ecms-site on its only one
    const N = 100_000;
    const hostile = {
      openers: '*a '.repeat(N / 3), underscores: '_a '.repeat(N / 3), strong: '**a '.repeat(N / 4), brackets: '['.repeat(N), images: '!['.repeat(N / 2),
      lines: 'a\n'.repeat(N / 2), lazyQuote: `> a\n${'b\n'.repeat(N / 2 - 4)}`, lazyList: `- a\n${'b\n'.repeat(N / 2 - 4)}`,
      nestedLinks: `${'['.repeat(N / 5)}a${'](/x)'.repeat(N / 5)}`.slice(0, N), nestedEmphasis: `${'*a '.repeat(N / 6)}${'b*'.repeat(N / 4)}`.slice(0, N),
      heading: `# ${'['.repeat(N - 2)}`,
    };
    for (const [name, src] of Object.entries(hostile)) {
      const t0 = performance.now();
      expect(() => renderMarkdown(src, { lang: 'ar' }), name).not.toThrow();
      expect(performance.now() - t0, name).toBeLessThan(2000);
    }
    // the JSON-LD text of a post without an excerpt reads its body
    const t1 = performance.now();
    expect(plainText(hostile.images).length).toBeLessThanOrEqual(4000);
    expect(performance.now() - t1).toBeLessThan(500);
    // nesting deeper than the cap is text, still escaped
    const deep = md(`${'['.repeat(40)}<b>${'](/x)'.repeat(40)}`);
    assertInert(deep);
    expect(deep).toContain('&lt;b&gt;');
  });
});
