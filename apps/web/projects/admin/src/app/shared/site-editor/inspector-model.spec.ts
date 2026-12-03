// Copied from ECMS Pro apps/web/src/app/shared/site-editor/inspector-model.spec.ts (commit 22554e87), unchanged.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import {
  PAGE_BLOCK_TYPES, SITE_BLOCKS, SITE_BLOCK_TYPES, blockFieldApplies, missingRequired, newSection, parseSection,
  type BlockDef, type BlockField, type SiteSection,
} from '@exam/shared';
import { getAt, setAt } from './doc-ops';
import {
  BILINGUAL_CONTROLS, blockOf, canAddItem, canRemoveItem, completeness, controlOf, emptyValue, fieldTrail, issueUnder, itemCaption, itemPrerequisite,
  missingByLang, missingUnder, newListItem, parseYoutubeId, sectionIssues, selectValue, variantOf, visibleFields, type InspectorControl,
  LEGAL_VERSION_RE, legalVersionInput,
} from './inspector-model';

const CONTROLS: ReadonlySet<InspectorControl> = new Set([
  'text-l', 'textarea-l', 'markdown-l', 'text', 'link', 'url', 'media', 'icon', 'select', 'toggle', 'number', 'list', 'lines', 'video', 'mock', 'tags',
]);

const blocks = SITE_BLOCK_TYPES.map((type) => [type, SITE_BLOCKS[type] as BlockDef] as const);

/** every list field of a block, with the path of an item inside the defaults (nested lists get one parent item) */
function allFields(fields: readonly BlockField[], prefix = ''): { field: BlockField; key: string }[] {
  return fields.flatMap((f) => [{ field: f, key: prefix + f.key }, ...(f.item && !f.scalar ? allFields(f.item, `${prefix}${f.key}.*.`) : [])]);
}

const valid = (block: BlockDef, data: unknown) => block.schema.safeParse(data).success;

/** A value that makes a required field non-empty in both languages. */
function filled(field: BlockField): unknown {
  switch (controlOf(field)) {
    case 'text-l': case 'textarea-l': case 'markdown-l': return { ar: 'نص', en: 'Text' };
    case 'text': return 'Name';
    case 'link': return { label: { ar: 'رابط', en: 'Link' }, href: '/pricing' };
    case 'url': return 'https://example.com';
    case 'media': return { mediaId: 1 };
    case 'icon': return 'star';
    case 'select': case 'mock': return field.options?.[0]?.value ?? null;
    case 'toggle': return true;
    case 'number': return '12';
    case 'video': return 'dQw4w9WgXcQ';
    case 'tags': return ['standard'];
    case 'lines': return [{ ar: 'سطر', en: 'Line' }];
    case 'list': return Array.from({ length: Math.max(1, field.min ?? 0) }, () => fillItem(field));
  }
}

function fillItem(list: BlockField): unknown {
  const item = newListItem(list) as Record<string, unknown>;
  for (const f of list.item ?? []) if (f.required || controlOf(f) === 'list') item[f.key] = filled(f);
  return item;
}

describe('inspector model — every block of the catalog', () => {
  it.each(blocks)('%s: every field hint maps to a control and its data key exists', (_type, block) => {
    const data = block.defaults() as Record<string, unknown>;
    for (const { field } of allFields(block.fields)) {
      expect(CONTROLS.has(controlOf(field)), `${field.key}: ${field.kind}`).toBe(true);
      if (BILINGUAL_CONTROLS.has(controlOf(field))) expect(field.bilingual, field.key).toBe(true);
      if (field.kind === 'list') expect(field.item?.length, `${field.key} has item fields`).toBeGreaterThan(0);
      if (field.scalar) expect(field.item).toHaveLength(1);
      if (field.kind === 'select' || field.kind === 'mock') expect(field.options?.length, field.key).toBeGreaterThan(0);
    }
    // both ways: no data key without a field (nothing uneditable), no field without its data key
    expect(Object.keys(data).sort()).toEqual(block.fields.map((f) => f.key).sort());
  });

  it.each(blocks)('%s: the defaults are valid and every top-level empty value keeps the block valid', (_type, block) => {
    const data = block.defaults();
    expect(valid(block, data)).toBe(true);
    for (const field of block.fields) {
      const empty = emptyValue(field, (data as Record<string, unknown>)[field.key]);
      expect(valid(block, setAt(data, [field.key], empty)), `${field.key} = ${JSON.stringify(empty)}`).toBe(true);
    }
  });

  it.each(blocks)('%s: a new item of every list keeps the block valid (a required media is asked for first)', (_type, block) => {
    const data = block.defaults() as Record<string, unknown>;
    for (const list of block.fields.filter((f) => f.kind === 'list')) {
      const item = newListItem(list);
      const need = itemPrerequisite(list);
      const withItem = setAt(data, [list.key], [...((data[list.key] as unknown[]) ?? []), need ? { ...(item as object), [need.key]: { mediaId: 3 } } : item]);
      expect(valid(block, withItem), `${list.key}`).toBe(true);
      if (need) expect(valid(block, setAt(data, [list.key], [item])), `${list.key} without its ${need.key}`).toBe(false);
      // nested lists (comparison rows → cells): an item of the inner list inside the new item
      for (const inner of (list.item ?? []).filter((f) => f.kind === 'list')) {
        const row = { ...(item as Record<string, unknown>), [inner.key]: [newListItem(inner)] };
        expect(valid(block, setAt(data, [list.key], [row])), `${list.key}.${inner.key}`).toBe(true);
      }
    }
  });

  it('only the logo strip asks for its media before a new item', () => {
    const lists = blocks.flatMap(([type, b]) => allFields(b.fields).filter(({ field }) => field.kind === 'list').map(({ field, key }) => [type, key, field] as const));
    expect(lists.filter(([, , f]) => itemPrerequisite(f)).map(([t, k]) => `${t}.${k}`)).toEqual(['logo-strip.logos']);
  });

  it.each(blocks)('%s: every select / drawing option is a valid value', (_type, block) => {
    const data = block.defaults() as Record<string, unknown>;
    for (const field of block.fields.filter((f) => f.kind === 'select' || f.kind === 'mock')) {
      for (const o of field.options ?? []) {
        expect(valid(block, setAt(data, [field.key], selectValue(o.value, data[field.key]))), `${field.key} = ${o.value}`).toBe(true);
      }
    }
  });

  it.each(blocks)('%s: each layout shows exactly the fields that apply to it', (_type, block) => {
    for (const v of block.variants) {
      const shown = visibleFields(block.fields, v.value).map((f) => f.key);
      expect(shown).toEqual(block.fields.filter((f) => !f.variants || f.variants.includes(v.value)).map((f) => f.key));
      for (const list of block.fields.filter((f) => f.item)) {
        expect(visibleFields(list.item!, v.value).every((f) => blockFieldApplies(f, v.value))).toBe(true);
      }
    }
  });

  it.each(PAGE_BLOCK_TYPES.map((t) => [t] as const))('%s: filling the required fields of each layout leaves nothing missing in either language', (type) => {
    const block = SITE_BLOCKS[type] as BlockDef;
    for (const v of block.variants) {
      const section = { ...newSection(type, 'abc123'), variant: v.value } as SiteSection;
      let data = section.data as Record<string, unknown>;
      for (const f of visibleFields(block.fields, v.value)) if (f.required || f.kind === 'list') data = setAt(data, [f.key], filled(f));
      const full = { ...section, data } as SiteSection;
      expect(parseSection(full).success, `${type}/${v.value}`).toBe(true);
      expect(missingRequired(full, 'ar'), `${type}/${v.value} ar`).toEqual([]);
      expect(missingRequired(full, 'en'), `${type}/${v.value} en`).toEqual([]);
      expect(sectionIssues(full).size).toBe(0);
    }
  });

  it('variantOf falls back to the block\'s first layout; blockOf refuses unknown types', () => {
    expect(variantOf({ type: 'hero' })).toBe('split');
    expect(variantOf({ type: 'hero', variant: 'centered' })).toBe('centered');
    expect(blockOf('nope')).toBeNull();
    expect(variantOf({ type: 'nope' as never })).toBeNull();
  });
});

describe('inspector model — completeness and errors', () => {
  const hero = (): SiteSection => newSection('hero', 'hero01');

  it('missingByLang + missingUnder give the dots per field and per list', () => {
    const s = newSection('feature-grid', 'grid01') as SiteSection;
    const data = setAt(s.data, ['items'], [newListItem(SITE_BLOCKS['feature-grid'].fields.find((f) => f.key === 'items')!)]);
    const section = { ...s, data } as SiteSection;
    const m = missingByLang(section, ['ar', 'en']);
    expect([...m.ar]).toEqual(['items.0.title']);
    expect(missingUnder(m.ar, 'items')).toBe(true);
    expect(missingUnder(m.ar, 'items.0')).toBe(true);
    expect(missingUnder(m.ar, 'items.0.text')).toBe(false);
    expect(missingUnder(m.ar, 'item')).toBe(false); // a prefix of the key, not a parent path
    expect(completeness(section, ['ar', 'en'], 'en', m.en)).toBe('missing');
    expect(completeness(section, ['ar'], 'en', m.en)).toBe('off');
    expect(completeness({ ...section, hidden: { ar: false, en: true } }, ['ar', 'en'], 'en', m.en)).toBe('off');
  });

  it('a page offered in Arabic only never reports English', () => {
    const m = missingByLang({ ...hero(), data: { ...hero().data } } as SiteSection, ['ar']);
    expect(m.en.size).toBe(0);
  });

  it('sectionIssues maps zod problems to data paths; issueUnder finds them under a list', () => {
    const s = hero();
    const bad = { ...s, data: setAt(s.data, ['badges'], [{ icon: 'NOT VALID', text: { ar: '', en: '' } }]) };
    const issues = sectionIssues(bad);
    expect([...issues.keys()]).toEqual(['badges.0.icon']);
    expect(issueUnder(issues, 'badges')).toBeTruthy();
    expect(issueUnder(issues, 'title')).toBeNull();
    expect(sectionIssues({ id: 'x', type: 'nope', data: {} }).has('')).toBe(true);
  });
});

describe('inspector model — helpers', () => {
  const items = SITE_BLOCKS['feature-grid'].fields.find((f) => f.key === 'items')!;
  const bullets = items.item!.find((f) => f.key === 'bullets')!;

  it('itemCaption shows the first text of an item, in the UI language first', () => {
    expect(itemCaption(items, { icon: 'x', title: { ar: 'الحضور', en: 'Attendance' } }, 'en')).toBe('Attendance');
    expect(itemCaption(items, { icon: 'x', title: { ar: 'الحضور', en: '' } }, 'en')).toBe('الحضور');
    expect(itemCaption(bullets, { ar: 'نقطة', en: '' }, 'ar')).toBe('نقطة');
    expect(itemCaption(items, newListItem(items), 'ar')).toBe('');
  });

  it('list limits follow max / min', () => {
    expect(canAddItem(items, 11)).toBe(true);
    expect(canAddItem(items, 12)).toBe(false);
    const columns = SITE_BLOCKS.comparison.fields.find((f) => f.key === 'columns')!;
    expect(canRemoveItem(columns, 2)).toBe(false);
    expect(canRemoveItem(columns, 3)).toBe(true);
  });

  it('selectValue keeps numbers numbers', () => {
    expect(selectValue('4', 3)).toBe(4);
    expect(selectValue('cards', 'plain')).toBe('cards');
    expect(selectValue('3', 'x')).toBe('3');
  });

  it('parseYoutubeId accepts ids and the usual URLs, nothing else', () => {
    for (const u of ['dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ?t=3', 'youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/embed/dQw4w9WgXcQ', 'https://m.youtube.com/watch?feature=x&v=dQw4w9WgXcQ']) {
      expect(parseYoutubeId(u), u).toBe('dQw4w9WgXcQ');
    }
    for (const u of ['', 'dQw4w9WgXc', 'https://evil.example/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)']) expect(parseYoutubeId(u), u).toBeNull();
  });

  it('fieldTrail names the steps of a path', () => {
    expect(fieldTrail('feature-grid', 'items.2.title', 'ar')).toEqual(['المزايا', '3', 'العنوان']);
    expect(fieldTrail('feature-grid', 'items.0.bullets.1', 'en')).toEqual(['Features', '1', 'Bullets', '2']);
    expect(fieldTrail('cta-band', 'primary.href', 'en')).toEqual(['Primary button', 'href']);
    expect(fieldTrail('nope', 'x.1', 'ar')).toEqual(['x', '2']);
  });

  it('getAt reads nested paths', () => {
    expect(getAt({ items: [{ title: { ar: 'x' } }] }, ['items', 0, 'title', 'ar'])).toBe('x');
    expect(getAt({ items: [] }, ['items', 3, 'title'])).toBeUndefined();
  });
});

describe('legalVersionInput (a legal page\'s version as the owner types it)', () => {
  it('Arabic-Indic digits and the Arabic decimal separator become the ASCII version the API takes', () => {
    expect(legalVersionInput('١٫١')).toEqual({ text: '1.1', value: '1.1', ok: true });
    expect(legalVersionInput(' ۲۰۲۶-10 ')).toEqual({ text: '2026-10', value: '2026-10', ok: true });
    expect(legalVersionInput('v2_b')).toEqual({ text: 'v2_b', value: 'v2_b', ok: true });
  });

  it('empty = no version; anything else the API would refuse stays out of the draft', () => {
    expect(legalVersionInput('  ')).toEqual({ text: '', value: null, ok: true });
    expect(legalVersionInput('الإصدار 2').ok).toBe(false);
    expect(legalVersionInput('1 2').ok).toBe(false);
    expect(legalVersionInput('1'.repeat(21)).ok).toBe(false);
    expect(LEGAL_VERSION_RE.test('1.0')).toBe(true);
  });
});
