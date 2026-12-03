// Copied from ECMS Pro apps/web/src/app/shared/site-editor/doc-ops.spec.ts (commit 22554e87), unchanged.
import { describe, expect, it } from 'vitest';
import { emptyPageDoc, newSection, type SitePageDoc, type SiteSection } from '@exam/shared';
import {
  copyArabic, duplicateSection, freshSectionId, getAt, insertAt, moveItem, moveSection, pathKey, removeAt, removeSection, sectionCaption, setAt, updateSection,
} from './doc-ops';

const doc = (...ids: string[]): SitePageDoc => ({ ...emptyPageDoc(), sections: ids.map((id) => newSection('rich-text', id) as SiteSection) });
const ids = (d: SitePageDoc) => d.sections.map((s) => s.id);

describe('doc-ops', () => {
  it('setAt copies along the path only and creates missing steps', () => {
    const root = { a: { b: [{ c: 1 }, { c: 2 }] }, keep: { x: 1 } };
    const next = setAt(root, ['a', 'b', 1, 'c'], 9);
    expect(next.a.b[1]!.c).toBe(9);
    expect(root.a.b[1]!.c).toBe(2);
    expect(next.keep).toBe(root.keep);
    expect(next.a.b[0]).toBe(root.a.b[0]);
    expect(setAt({}, ['items', 0, 'title'], 'x')).toEqual({ items: [{ title: 'x' }] });
    expect(getAt(next, ['a', 'b', 1, 'c'])).toBe(9);
    expect(pathKey(['items', 2, 'title'])).toBe('items.2.title');
  });

  it('moveItem / insertAt / removeAt are immutable and clamp', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(list, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(list, 1, 99)).toEqual(['a', 'c', 'd', 'b']);
    expect(moveItem(list, 9, 0)).toEqual(list);
    expect(insertAt(list, 1, 'x')).toEqual(['a', 'x', 'b', 'c', 'd']);
    expect(insertAt(list, 99, 'x')).toEqual(['a', 'b', 'c', 'd', 'x']);
    expect(removeAt(list, 2)).toEqual(['a', 'b', 'd']);
    expect(list).toEqual(['a', 'b', 'c', 'd']);
  });

  it('section operations', () => {
    const d = doc('aaaaaa', 'bbbbbb', 'cccccc');
    expect(ids(moveSection(d, 2, 0))).toEqual(['cccccc', 'aaaaaa', 'bbbbbb']);
    expect(moveSection(d, 1, 1)).toBe(d);
    expect(ids(removeSection(d, 'bbbbbb'))).toEqual(['aaaaaa', 'cccccc']);
    const up = updateSection(d, 'bbbbbb', (s) => ({ ...s, variant: 'wide' }));
    expect(up.sections[1]!.variant).toBe('wide');
    expect(up.sections[0]).toBe(d.sections[0]);
    expect(updateSection(d, 'zzzzzz', (s) => s)).toBe(d);
  });

  it('duplicateSection deep-copies with a new id and no anchor', () => {
    const s = { ...newSection('faq', 'aaaaaa'), anchor: 'faq' } as SiteSection;
    const copy = duplicateSection(s, 'bbbbbb');
    expect(copy.id).toBe('bbbbbb');
    expect(copy.anchor).toBeUndefined();
    expect(copy.data).toEqual(s.data);
    expect(copy.data).not.toBe(s.data);
  });

  it('freshSectionId never reuses an id on the page', () => {
    const d = doc('aaaaaa', 'bbbbbb');
    const seq = ['aaaaaa', 'bbbbbb', 'cccccc'];
    expect(freshSectionId(d, () => seq.shift()!)).toBe('cccccc');
  });

  it('sectionCaption: the title in the language, else the other, else the first item', () => {
    const s = newSection('feature-grid', 'aaaaaa') as SiteSection;
    expect(sectionCaption(s, 'ar')).toBe('');
    const titled = { ...s, data: { ...s.data, title: { ar: 'المزايا', en: '' } } } as SiteSection;
    expect(sectionCaption(titled, 'en')).toBe('المزايا');
    const withItem = { ...s, data: { ...s.data, items: [{ icon: 'x', title: { ar: 'الحضور', en: 'Attendance' } }] } } as SiteSection;
    expect(sectionCaption(withItem, 'en')).toBe('Attendance');
    const long = { ...s, data: { ...s.data, title: { ar: 'ا'.repeat(120), en: '' } } } as SiteSection;
    expect([...sectionCaption(long, 'ar')]).toHaveLength(80);
  });

  it('copyArabic', () => {
    expect(copyArabic({ ar: 'نص', en: 'old' })).toEqual({ ar: 'نص', en: 'نص' });
  });
});
