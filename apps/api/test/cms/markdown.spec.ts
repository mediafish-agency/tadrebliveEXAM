// Copied from ECMS Pro apps/api/test/cms/markdown.spec.ts (commit 22554e87), unchanged.
/**
 * Markdown link / image extraction for the publish check (cms/markdown.ts), with an XSS-style corpus: every way a
 * Markdown text can produce an href or a src must be found, so isSafeHref / isAllowedImageSrc see it; code is text.
 */
import { describe, expect, it } from 'vitest';
import { isAllowedImageSrc, isSafeHref } from '@exam/shared';
import { markdownRefs } from '../../src/cms/markdown.js';

const targets = (md: string) => markdownRefs(md).map((r) => `${r.kind}:${r.target}`);
const unsafe = (md: string) => markdownRefs(md).filter((r) => (r.kind === 'image' ? !isAllowedImageSrc(r.target) : !isSafeHref(r.target)));

describe('markdownRefs', () => {
  it('finds inline links and images, with titles, angle brackets, nested brackets and balanced parentheses', () => {
    expect(targets('[الأسعار](/pricing) و![شعار](/files/p/ab/x-640.webp "الشعار")')).toEqual(['link:/pricing', 'image:/files/p/ab/x-640.webp']);
    expect(targets('[a [b] c](<https://example.com/a b>)')).toEqual(['link:https://example.com/a b']);
    expect(targets('[wiki](https://en.wikipedia.org/wiki/Cairo_(city))')).toEqual(['link:https://en.wikipedia.org/wiki/Cairo_(city)']);
    expect(targets('[![شارة](/files/p/ab/b-640.webp)](/demo)')).toEqual(['image:/files/p/ab/b-640.webp', 'link:/demo']);
  });

  it('finds reference definitions (an image reference makes its definition an image), autolinks and bare URLs', () => {
    expect(targets('[دليل][g]\n\n[g]: /help/start')).toEqual(['link:/help/start']);
    expect(targets('![صورة][pic]\n\n[pic]: https://evil.example/x.png')).toEqual(['image:https://evil.example/x.png']);
    expect(targets('![pic]\n\n[pic]: <javascript:alert(1)>')).toEqual(['image:javascript:alert(1)']);
    expect(targets('<https://wa.me/201000000000> <info@tadreb.live>')).toEqual(['link:https://wa.me/201000000000', 'link:mailto:info@tadreb.live']);
    expect(targets('زوروا http://example.com/a, أو www.example.com.')).toEqual(['link:http://example.com/a', 'link:http://www.example.com']);
  });

  it('ignores code spans and fenced code (rendered as text)', () => {
    expect(targets('`[x](javascript:alert(1))` and\n\n```md\n[y](javascript:alert(2))\n```\n\n~~~\n![z](/etc/passwd)\n~~~\n[ok](/pricing)')).toEqual(['link:/pricing']);
  });

  it('XSS corpus: every hostile target is found and refused', () => {
    const corpus = [
      '[x](javascript:alert(1))',
      '[x](JaVaScRiPt:alert(1))',
      '[x](  javascript:alert(1)  )',
      '[x](<javascript:alert(1)>)',
      '[x](javascript&#58;alert(1))',
      '[x](java\\script:alert(1))',
      '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
      '[x](vbscript:msgbox(1))',
      '[x](//evil.example/path)',
      '[x](http://evil.example)',
      '[x](file:///etc/passwd)',
      '[x]: javascript:alert(1)\n\n[y][x]',
      '<javascript:alert(1)>',
      '<data:text/html,alert(1)>',
      '![x](https://evil.example/track.png)',
      '![x](/files/../../etc/passwd)',
      '![x](/files/p/ab/x.png?track=1)',
      '![x](data:image/svg+xml;base64,PHN2Zy8+)',
      '![x](javascript:alert(1))',
      'http://evil.example/bare',
      'see //evil.example/bare for more',
      'ftp://evil.example/file',
    ];
    for (const md of corpus) expect(unsafe(md).length, md).toBeGreaterThan(0);
  });

  it('accepts what the sites may render', () => {
    const md = [
      '## عنوان', '[الأسعار](/pricing) [قسم](#faq) [https](https://tadreb.live/x?y=1#z) [بريد](mailto:info@tadreb.live) [هاتف](tel:+201000000000)',
      '[واتساب](https://wa.me/201000000000)', '![صورة](/files/p/ab/abc-640.webp)', '<https://example.com>', 'https://example.com/plain',
    ].join('\n\n');
    expect(unsafe(md)).toEqual([]);
  });
});
