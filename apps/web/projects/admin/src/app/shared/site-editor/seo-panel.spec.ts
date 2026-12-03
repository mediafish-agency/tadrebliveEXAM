// Copied from ECMS Pro apps/web/src/app/shared/site-editor/seo-panel.spec.ts (commit 22554e87), unchanged.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { clip, crumbs, documentTitle } from './seo-panel';

describe('the SEO panel\'s Google preview', () => {
  it('shows the <title> the site renders: the own part, then the template or «{page} | {site}»', () => {
    // site-kit seo.ts documentTitle: the SEO title wins over the page title, and still gets the site name
    expect(documentTitle('الحضور بالبطاقة', 'الحضور', 'ECMS Pro', null, false)).toBe('الحضور بالبطاقة | ECMS Pro');
    expect(documentTitle('', 'الأسعار', 'ECMS Pro', '{{page}} | {{site}}', false)).toBe('الأسعار | ECMS Pro');
    expect(documentTitle('', 'Pricing', 'ECMS Pro', '{{page}} — {{site}} ({{page}})', false)).toBe('Pricing — ECMS Pro (Pricing)');
    // a template without {{page}} is ignored
    expect(documentTitle('', 'Pricing', 'ECMS Pro', 'ECMS', false)).toBe('Pricing | ECMS Pro');
  });

  it('the home page without an SEO title is the site name alone; with one it is templated like any page', () => {
    expect(documentTitle('', 'الصفحة الرئيسية', 'ECMS Pro', '{{page}} | {{site}}', true)).toBe('ECMS Pro');
    expect(documentTitle('نظام المراكز التعليمية', 'الصفحة الرئيسية', 'ECMS Pro', null, true)).toBe('نظام المراكز التعليمية | ECMS Pro');
    // a page titled like the site is not repeated
    expect(documentTitle('', 'ECMS Pro', 'ECMS Pro', null, false)).toBe('ECMS Pro');
  });

  it('clips like a search result and shows the breadcrumb', () => {
    expect(clip('أبجد هوز', 5)).toBe('أبجد…');
    expect(clip('short', 60)).toBe('short');
    expect(crumbs('https://ecms.tadreb.live/', '/en/pricing')).toBe('ecms.tadreb.live › en › pricing');
  });
});
