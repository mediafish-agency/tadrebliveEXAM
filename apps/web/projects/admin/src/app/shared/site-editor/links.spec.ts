// Copied from ECMS Pro apps/web/src/app/shared/site-editor/links.spec.ts (commit 22554e87), changed: exam's built-in paths.
import { describe, expect, it } from 'vitest';
import { englishPath, isBrokenLink, linkTargetKind, normalizeHref, pagePublicPath, pathOf, stripLang, whatsappHref } from './links';

const pages = new Set(['/', '/pricing', '/features/attendance', '/legal/terms']);
const anchors = new Set(['faq', 'pricing']);

describe('links', () => {
  it('pagePublicPath', () => {
    expect(pagePublicPath({ kind: 'home', slug: 'home' })).toBe('/');
    expect(pagePublicPath({ kind: 'pricing', slug: 'pricing' })).toBe('/pricing');
    expect(pagePublicPath({ kind: 'legal', slug: 'legal/terms' })).toBe('/legal/terms');
    expect(pagePublicPath({ kind: 'system_404', slug: 'not-found' })).toBeNull();
    expect(englishPath('/')).toBe('/en');
    expect(englishPath('/pricing')).toBe('/en/pricing');
  });

  it('linkTargetKind', () => {
    expect(linkTargetKind('#faq', pages)).toBe('anchor');
    expect(linkTargetKind('/pricing', pages)).toBe('page');
    expect(linkTargetKind('/en/pricing?x=1#a', pages)).toBe('page');
    expect(linkTargetKind('/learn/login', pages)).toBe('url');
    expect(linkTargetKind('https://wa.me/201000000000', pages)).toBe('url');
  });

  it('isBrokenLink: unknown pages and anchors; built-in routes and external links are fine', () => {
    expect(isBrokenLink('/pricing', pages, anchors)).toBe(false);
    expect(isBrokenLink('/pricing/', pages, anchors)).toBe(false);
    expect(isBrokenLink('/en/features/attendance#x', pages, anchors)).toBe(false);
    expect(isBrokenLink('/prcing', pages, anchors)).toBe(true);
    expect(isBrokenLink('/en/nothing', pages, anchors)).toBe(true);
    expect(isBrokenLink('#faq', pages, anchors)).toBe(false);
    expect(isBrokenLink('#missing', pages, anchors)).toBe(true);
    for (const ok of ['/learn', '/learn/login?next=1', '/robots.txt', '/sitemap.xml', '/files/p/ab/x.webp', '/courses/physics-1', '/en/courses/physics-1', '/categories', '/en/categories']) {
      expect(isBrokenLink(ok, pages, anchors), ok).toBe(false);
    }
    // a category's id lives in Odoo: the API refuses the link at publish, so it is marked here too (S6)
    expect(isBrokenLink('/categories/5', pages, anchors)).toBe(true);
    expect(isBrokenLink('/learner', pages, anchors)).toBe(true);
    expect(isBrokenLink('/admin', pages, anchors)).toBe(true);
    expect(isBrokenLink('https://example.com/x', pages, anchors)).toBe(false);
    expect(isBrokenLink('mailto:a@b.co', pages, anchors)).toBe(false);
  });

  it('pathOf / stripLang', () => {
    expect(pathOf('/a/b?x=1#y')).toBe('/a/b');
    expect(pathOf('?x')).toBe('/');
    expect(stripLang('/en')).toBe('/');
    expect(stripLang('/en/x')).toBe('/x');
    expect(stripLang('/english')).toBe('/english');
  });

  it('normalizeHref adds https:// to a bare host, keeps safe links, leaves the rest for the check to refuse', () => {
    expect(normalizeHref(' example.com/x ')).toBe('https://example.com/x');
    expect(normalizeHref('wa.me/201000000000')).toBe('https://wa.me/201000000000');
    expect(normalizeHref('/pricing')).toBe('/pricing');
    expect(normalizeHref('tel:+201000000000')).toBe('tel:+201000000000');
    expect(normalizeHref('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(whatsappHref('+20 100 000 0000')).toBe('https://wa.me/201000000000');
  });
});
