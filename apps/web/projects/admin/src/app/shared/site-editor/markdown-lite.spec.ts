// Copied from ECMS Pro apps/web/src/app/shared/site-editor/markdown-lite.spec.ts (commit 22554e87), unchanged.
import { describe, expect, it } from 'vitest';
import { MD_INLINE_MAX, parseInline, parseMarkdownLite, type MdBlock } from './markdown-lite';

const text = (t: string) => ({ t: 'text', text: t });

describe('parseMarkdownLite — what the toolbar writes', () => {
  it('headings (a body heading is at least an h2), paragraphs joined across lines, rules', () => {
    expect(parseMarkdownLite('# أ\n## ب\n### ج\n#### د\n\nسطر أول\nسطر ثانٍ\n\n---')).toEqual([
      { t: 'h', level: 2, children: [text('أ')] },
      { t: 'h', level: 2, children: [text('ب')] },
      { t: 'h', level: 3, children: [text('ج')] },
      { t: 'h', level: 4, children: [text('د')] },
      { t: 'p', children: [text('سطر أول سطر ثانٍ')] },
      { t: 'hr' },
    ]);
  });

  it('bullet and numbered lists (with continuation lines), quotes and callouts', () => {
    const blocks = parseMarkdownLite('- أول\n  تكملة\n- ثانٍ\n\n3. ثالث\n4. رابع\n\n> اقتباس\n\n> [!tip]\n> نصيحة **مهمة**');
    expect(blocks[0]).toEqual({ t: 'ul', items: [[text('أول تكملة')], [text('ثانٍ')]] });
    expect(blocks[1]).toEqual({ t: 'ol', start: 3, items: [[text('ثالث')], [text('رابع')]] });
    expect(blocks[2]).toEqual({ t: 'quote', callout: null, blocks: [{ t: 'p', children: [text('اقتباس')] }] });
    expect(blocks[3]).toEqual({ t: 'quote', callout: 'tip', blocks: [{ t: 'p', children: [text('نصيحة '), { t: 'strong', children: [text('مهمة')] }] }] });
  });

  it('fenced code keeps its text as text', () => {
    expect(parseMarkdownLite('```\n<b>x</b>\n**y**\n```\nبعد')).toEqual([{ t: 'code', text: '<b>x</b>\n**y**' }, { t: 'p', children: [text('بعد')] }]);
  });
});

describe('parseInline', () => {
  it('bold, italics, code and escapes', () => {
    expect(parseInline('**عريض** و *مائل* و _مائل_ و `code` و \\*نجمة\\*')).toEqual([
      { t: 'strong', children: [text('عريض')] }, text(' و '), { t: 'em', children: [text('مائل')] }, text(' و '), { t: 'em', children: [text('مائل')] },
      text(' و '), { t: 'code', text: 'code' }, text(' و *نجمة*'),
    ]);
  });

  it('links keep only safe targets; images only uploaded files', () => {
    expect(parseInline('[الأسعار](/pricing) [واتساب](https://wa.me/201000000000)')).toEqual([
      { t: 'link', href: '/pricing', children: [text('الأسعار')] }, text(' '), { t: 'link', href: 'https://wa.me/201000000000', children: [text('واتساب')] },
    ]);
    // never a link: an unsafe target is plain text
    expect(parseInline('[اضغط](javascript:alert(1))').some((n) => n.t === 'link')).toBe(false);
    expect(parseInline('[اضغط](javascript:void)')).toEqual([text('اضغط')]);
    expect(parseInline('[قديم](http://x.com)')).toEqual([text('قديم')]);
    expect(parseInline('![صورة](/files/p/ab/x-1280.webp)')).toEqual([{ t: 'img', src: '/files/p/ab/x-1280.webp', alt: 'صورة' }]);
    expect(parseInline('![خارجية](https://evil.example/x.png)')).toEqual([text('خارجية')]);
  });

  it('bare https links become links (linkify); raw HTML stays text', () => {
    expect(parseInline('زر https://ecms.tadreb.live/pricing.')).toEqual([
      text('زر '), { t: 'link', href: 'https://ecms.tadreb.live/pricing', children: [text('https://ecms.tadreb.live/pricing')] }, text('.'),
    ]);
    expect(parseInline('<img src=x onerror=alert(1)>')).toEqual([text('<img src=x onerror=alert(1)>')]);
  });

  it('a very long paragraph is plain text (bounded work)', () => {
    const long = '*'.repeat(MD_INLINE_MAX + 1);
    expect(parseInline(long)).toEqual([text(long)]);
    const t0 = Date.now();
    const blocks: MdBlock[] = parseMarkdownLite(`${'**a '.repeat(1200)}\n\n${'[x]('.repeat(1200)}\n\n${'`'.repeat(4000)}`);
    expect(blocks).toHaveLength(3);
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});
