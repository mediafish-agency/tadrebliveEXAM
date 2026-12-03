// Copied from ECMS Pro apps/web/src/app/features/admin/content/globals.spec.ts (commit 22554e87), changed: no signup_texts.
import { describe, expect, it } from 'vitest';
import type { AnnouncementGlobal, ContactGlobal, NavGlobal } from '@exam/shared';
import { EMPTY_GLOBALS, globalProblems, missingGlobalTexts, normalizeGlobal, requiredGlobalTexts } from './globals';

const L = (ar: string, en: string) => ({ ar, en });

describe('globals: the stored draft laid over the empty shape', () => {
  it('a key never saved opens with every field; unknown keys and wrong kinds are dropped', () => {
    expect(normalizeGlobal('announcement', null)).toEqual(EMPTY_GLOBALS.announcement());
    const n = normalizeGlobal('announcement', { enabled: 'yes', text: { ar: 'نص', en: 5, extra: 1 }, link: null, startsAt: '2026-10-10T07:00:00.000Z', bogus: 1 });
    expect(n).toEqual({ enabled: false, text: L('نص', ''), link: null, startsAt: '2026-10-10T07:00:00.000Z', endsAt: null });
    expect(normalizeGlobal('seo_defaults', { verification: { 'google-site-verification': 'abc', x: 3 } }).verification).toEqual({ 'google-site-verification': 'abc' });
  });
});

describe('globals: what the API refuses on save', () => {
  it('menu links must be safe, one level of children only', () => {
    const nav: NavGlobal = {
      items: [
        { label: L('أ', 'a'), href: 'javascript:alert(1)' },
        { label: L('ب', 'b'), href: '/x', children: [{ label: L('ج', 'c'), href: '//evil.example', children: [{ label: L('د', 'd'), href: '/y' }] } as never] },
      ],
      cta: { label: L('ابدأ', 'Start'), href: 'mailto:a@b.co' },
    } as NavGlobal;
    expect(globalProblems('nav', nav)).toEqual(['items.0.href', 'items.1.children.0.href', 'items.1.children.0.children']);
  });

  it('the announcement ends after it starts; contact numbers and e-mail are checked', () => {
    const a: AnnouncementGlobal = { enabled: true, text: L('', ''), link: null, startsAt: '2026-10-10T07:00:00.000Z', endsAt: '2026-10-10T07:00:00.000Z' };
    expect(globalProblems('announcement', a)).toEqual(['endsAt']);
    const c: ContactGlobal = { phones: ['010 1234 5678', 'call me'], whatsapp: '0100', email: 'not-an-email', address: L('', ''), hours: L('', '') };
    expect(globalProblems('contact', c)).toEqual(['phones.1', 'whatsapp', 'email']);
    expect(globalProblems('social', { ...EMPTY_GLOBALS.social(), facebook: 'http://facebook.com/x', x: 'https://x.com/ecms' })).toEqual(['facebook']);
    expect(globalProblems('seo_defaults', { ...EMPTY_GLOBALS.seo_defaults(), verification: { 'google-site-verification': 'ok_1-2', other: 'x' } })).toEqual(['verification.other']);
  });
});

describe('globals: the texts publish requires in both languages (the API\'s requiredGlobalTexts)', () => {
  it('an announcement that is off requires nothing; on, its text and link label', () => {
    const off = EMPTY_GLOBALS.announcement();
    expect(requiredGlobalTexts('announcement', off)).toEqual([]);
    const on = { ...off, enabled: true, text: L('خبر', ''), link: { href: '/x', label: L('', '') } };
    expect([...missingGlobalTexts('announcement', on)]).toEqual(['text:en', 'link.label:ar', 'link.label:en']);
  });

  it('every consent text', () => {
    expect(missingGlobalTexts('consent_texts', EMPTY_GLOBALS.consent_texts()).size).toBe(20);
  });
});
