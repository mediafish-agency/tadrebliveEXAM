// Copied from ECMS Pro apps/web/src/app/shared/site-editor/publish-check.spec.ts (commit 22554e87), changed: exam's page kinds.
import { describe, expect, it } from 'vitest';
import { emptyPageDoc, newSection, type SitePageDoc, type SiteSection } from '@exam/shared';
import { setAt } from './doc-ops';
import { changeSummary, groupIssues, issuePerLanguage, publishIssues } from './publish-check';

const L = (ar: string, en: string) => ({ ar, en });

function page(...sections: SiteSection[]): SitePageDoc {
  return { ...emptyPageDoc(), sections };
}

const cta = (id: string, href = '/pricing'): SiteSection => {
  const s = newSection('cta-band', id) as SiteSection;
  return { ...s, data: { ...s.data, title: L('ابدأ', 'Start'), primary: { label: L('ابدأ', 'Start'), href } } } as SiteSection;
};

describe('publishIssues', () => {
  it('required fields per offered language, skipping a language the section hides', () => {
    const s = newSection('cta-band', 'cta001') as SiteSection; // title required and empty, the primary label is filled
    expect(publishIssues({ doc: page(s), langs: ['ar', 'en'] }).map((i) => `${i.lang}:${i.path}`)).toEqual(['ar:title', 'en:title']);
    expect(publishIssues({ doc: page(s), langs: ['ar'] }).map((i) => `${i.lang}:${i.path}`)).toEqual(['ar:title']);
    const hiddenEn = { ...s, hidden: { ar: false, en: true } };
    expect(publishIssues({ doc: page(hiddenEn), langs: ['ar', 'en'] }).map((i) => i.lang)).toEqual(['ar']);
  });

  it('the page itself: its title per offered language, English on the core pages, a video\'s poster; hidden sections skipped', () => {
    const page0 = page();
    const issues = (langs: ('ar' | 'en')[], title = L('الأسعار', ''), kind: 'home' | 'standard' = 'home', doc = page0) =>
      publishIssues({ doc, langs, page: { title, kind } }).map((i) => `${i.sectionId ?? 'page'}:${i.lang}:${i.path}`);
    expect(issues(['ar'])).toEqual(['page:en:langs']);
    expect(issues(['ar'], L('الشروط', ''), 'standard')).toEqual([]);
    expect(issues(['ar', 'en'])).toEqual(['page:en:title']);
    const video = { ...newSection('video', 'vid001'), data: { youtubeId: 'dQw4w9WgXcQ', title: L('جولة', 'Tour'), poster: null } } as SiteSection;
    expect(issues(['ar', 'en'], L('أ', 'A'), 'home', page(video))).toEqual(['vid001:null:poster']);
    const hidden = { ...cta('cta009'), data: { ...cta('cta009').data, title: L('', '') }, hidden: { ar: true, en: true } } as SiteSection;
    expect(issues(['ar', 'en'], L('أ', 'A'), 'home', page(hidden))).toEqual([]);
  });

  it('alt text: the use\'s own, else the library\'s; unknown media is left to the server', () => {
    const img = { ...newSection('image', 'img001'), data: { media: { mediaId: 5 }, caption: L('', ''), width: 'content' } } as SiteSection;
    const media = new Map([[5, { alt: L('صورة', '') }]]);
    expect(publishIssues({ doc: page(img), langs: ['ar', 'en'], media })).toEqual([{ sectionId: 'img001', path: 'media', lang: 'en', code: 'alt_missing' }]);
    const own = setAt(img, ['data', 'media', 'alt'], L('', 'A photo'));
    expect(publishIssues({ doc: page(own), langs: ['ar', 'en'], media })).toEqual([]);
    expect(publishIssues({ doc: page(img), langs: ['ar', 'en'], media: new Map() })).toEqual([]);
  });

  it('broken internal links and anchors (only when the page list is known)', () => {
    const pagePaths = new Set(['/', '/pricing']);
    expect(publishIssues({ doc: page(cta('cta001')), langs: ['ar'], pagePaths })).toEqual([]);
    const broken = cta('cta002', '/pricng');
    expect(publishIssues({ doc: page(broken), langs: ['ar'], pagePaths })).toEqual([{ sectionId: 'cta002', path: 'primary.href', lang: null, code: 'link_broken' }]);
    expect(publishIssues({ doc: page(broken), langs: ['ar'], pagePaths: null })).toEqual([]);
    const toAnchor = cta('cta003', '#faq');
    expect(publishIssues({ doc: page(toAnchor), langs: ['ar'], pagePaths }).map((i) => i.code)).toEqual(['link_broken']);
    const faq = { ...newSection('faq', 'faq001'), anchor: 'faq' } as SiteSection;
    expect(publishIssues({ doc: page(toAnchor, faq), langs: ['ar'], pagePaths }).map((i) => i.code)).toEqual([]);
  });

  it('an unsafe link is reported even if it slipped into a draft', () => {
    const bad = cta('cta004', 'javascript:alert(1)');
    expect(publishIssues({ doc: page(bad), langs: ['ar'] }).map((i) => i.code)).toEqual(['link_unsafe']);
  });

  it('SEO lengths per offered language, counted in characters', () => {
    const d = page();
    d.seo = { ...d.seo, title: L('ع'.repeat(61), 'x'.repeat(60)), description: L('ب'.repeat(160), 'y'.repeat(161)) };
    expect(publishIssues({ doc: d, langs: ['ar', 'en'] }).map((i) => `${i.code}:${i.lang}`)).toEqual(['seo_title_long:ar', 'seo_description_long:en']);
    expect(publishIssues({ doc: d, langs: ['ar'] }).map((i) => i.code)).toEqual(['seo_title_long']);
  });
});

describe('changeSummary', () => {
  const a = cta('aaaaaa');
  const b = cta('bbbbbb');
  const c = cta('cccccc');

  it('first publish: everything is new', () => {
    const s = changeSummary(null, page(a, b));
    expect(s.added.map((x) => x.id)).toEqual(['aaaaaa', 'bbbbbb']);
    expect(s.none).toBe(false);
  });

  it('added, removed, changed, reordered, SEO', () => {
    const before = page(a, b, c);
    const changedB = setAt(b, ['data', 'title', 'ar'], 'جديد');
    const after: SitePageDoc = { ...page(c, changedB, cta('dddddd')), seo: { ...before.seo, noindex: true } };
    const s = changeSummary(before, after);
    expect(s.added.map((x) => x.id)).toEqual(['dddddd']);
    expect(s.removed.map((x) => x.id)).toEqual(['aaaaaa']);
    expect(s.changed.map((x) => x.id)).toEqual(['bbbbbb']);
    expect(s.reordered).toBe(true);
    expect(s.seo).toBe(true);
    expect(s.none).toBe(false);
  });

  it('nothing changed', () => {
    const s = changeSummary(page(a, b), page(a, b));
    expect(s).toMatchObject({ added: [], removed: [], changed: [], reordered: false, seo: false, none: true });
  });

  it('a removal alone does not count as a reorder', () => {
    expect(changeSummary(page(a, b, c), page(a, c)).reordered).toBe(false);
  });
});

describe('groupIssues', () => {
  it('one row per field and problem, with the languages it concerns', () => {
    const g = groupIssues([
      { sectionId: 'a', path: 'title', lang: 'ar', code: 'required' },
      { sectionId: 'a', path: 'title', lang: 'en', code: 'required' },
      { sectionId: 'a', path: 'media', lang: 'en', code: 'alt_missing' },
      { sectionId: null, path: 'langs', lang: 'en', code: 'required' },
      { sectionId: 'b', path: 'primary', lang: null, code: 'link_broken' },
    ]);
    expect(g.map((x) => `${x.issue.sectionId}:${x.issue.path}:${x.langs.join('+')}`)).toEqual(['a:title:ar+en', 'a:media:en', 'null:langs:en', 'b:primary:']);
  });

  it('a required image or video id is one value: its row names no language; texts and alt texts keep theirs', () => {
    const doc = {
      sections: [{ id: 'img001', type: 'image', variant: 'default', data: { media: null, caption: { ar: '', en: '' }, items: [{ title: { ar: '', en: '' } }] } }],
      seo: { title: { ar: '', en: '' }, description: { ar: '', en: '' } },
    } as never;
    const issues = [
      { sectionId: 'img001', path: 'media', lang: 'ar', code: 'required' },
      { sectionId: 'img001', path: 'media', lang: 'en', code: 'required' },
      { sectionId: 'img001', path: 'caption', lang: 'en', code: 'required' },
      { sectionId: 'img001', path: 'items.0.title', lang: 'ar', code: 'required' },
      { sectionId: 'img001', path: 'media', lang: 'en', code: 'alt_missing' },
      { sectionId: 'img001', path: 'gone', lang: 'ar', code: 'required' },
    ] as const;
    const g = groupIssues(issues, (i) => issuePerLanguage(doc, i));
    expect(g.map((x) => `${x.issue.path}:${x.issue.code}:${x.langs.join('+')}`)).toEqual([
      'media:required:', 'caption:required:en', 'items.0.title:required:ar', 'media:alt_missing:en', 'gone:required:ar',
    ]);
  });
});
