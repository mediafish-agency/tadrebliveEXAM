// Copied from ECMS Pro apps/web/src/app/shared/site-editor/doc-ops.ts (commit 22554e87), unchanged.
/**
 * Pure, immutable operations on a page document (`{sections, seo}`, @exam/shared site/blocks.ts) used by the editor
 * state: paths into section data, list moves, section insert / duplicate / remove. Every function returns new objects
 * along the changed path and shares the rest, so signals see a new value and untouched sections keep their identity.
 */
import { newSectionId, type L, type Lang, type SitePageDoc, type SiteSection } from '@exam/shared';

/** A path into section data: keys and list indexes ('items', 2, 'title'). */
export type FieldPath = readonly (string | number)[];

/** The dotted form ('items.2.title'): missingRequired paths, CmsPublishIssue.path and TID.cms.field(path) use it. */
export const pathKey = (path: FieldPath): string => path.join('.');

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The value at `path` (undefined when a step is missing). */
export function getAt(root: unknown, path: FieldPath): unknown {
  let cur: unknown = root;
  for (const step of path) {
    if (Array.isArray(cur) && typeof step === 'number') cur = cur[step];
    else if (isRecord(cur) && typeof step === 'string') cur = cur[step];
    else return undefined;
  }
  return cur;
}

/** A copy of `root` with `value` at `path` (objects / arrays copied along the path, created when missing). */
export function setAt<T>(root: T, path: FieldPath, value: unknown): T {
  if (!path.length) return value as T;
  const [step, ...rest] = path;
  if (typeof step === 'number') {
    const list = Array.isArray(root) ? [...root] : [];
    list[step] = setAt(list[step], rest, value);
    return list as T;
  }
  const obj: Record<string, unknown> = isRecord(root) ? { ...root } : {};
  obj[step as string] = setAt(obj[step as string], rest, value);
  return obj as T;
}

/** `list` with the element at `from` moved to `to` (indexes clamped). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const target = Math.max(0, Math.min(out.length - 1, to));
  const [item] = out.splice(from, 1);
  out.splice(target, 0, item as T);
  return out;
}

export function insertAt<T>(list: readonly T[], index: number, item: T): T[] {
  const out = [...list];
  out.splice(Math.max(0, Math.min(out.length, index)), 0, item);
  return out;
}

export function removeAt<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

/* ------------------------------------------------------------------ sections */

export const sectionIndex = (doc: SitePageDoc, id: string): number => doc.sections.findIndex((s) => s.id === id);

export function insertSection(doc: SitePageDoc, section: SiteSection, index = doc.sections.length): SitePageDoc {
  return { ...doc, sections: insertAt(doc.sections, index, section) };
}

export function moveSection(doc: SitePageDoc, from: number, to: number): SitePageDoc {
  return from === to ? doc : { ...doc, sections: moveItem(doc.sections, from, to) };
}

export function removeSection(doc: SitePageDoc, id: string): SitePageDoc {
  return { ...doc, sections: doc.sections.filter((s) => s.id !== id) };
}

/** `doc` with the section `id` replaced by `fn(section)` (unchanged when there is no such section). */
export function updateSection(doc: SitePageDoc, id: string, fn: (s: SiteSection) => SiteSection): SitePageDoc {
  const i = sectionIndex(doc, id);
  if (i < 0) return doc;
  const sections = [...doc.sections];
  sections[i] = fn(sections[i]!);
  return { ...doc, sections };
}

/** A deep copy with a new id and no anchor (an anchor must stay unique on the page). */
export function duplicateSection(section: SiteSection, id: string = newSectionId()): SiteSection {
  const copy = structuredClone(section) as SiteSection;
  copy.id = id;
  delete copy.anchor;
  return copy;
}

/** A section id not used on the page yet. */
export function freshSectionId(doc: SitePageDoc, make: () => string = newSectionId): string {
  const used = new Set(doc.sections.map((s) => s.id));
  let id = make();
  while (used.has(id)) id = make();
  return id;
}

const textOf = (v: unknown, lang: Lang): string => (isRecord(v) && typeof v[lang] === 'string' ? (v[lang] as string).trim() : '');

/**
 * A short caption for the outline row: the section's own title (or text, label, question…) in `lang`, falling back to
 * the other language, then to the first list item's title; '' when the section has no text yet.
 */
export function sectionCaption(section: SiteSection, lang: Lang): string {
  const data = section.data as Record<string, unknown>;
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  for (const key of ['title', 'text', 'body', 'caption']) {
    const v = data[key];
    const t = textOf(v, lang) || textOf(v, other);
    if (t) return t.length > 80 ? `${t.slice(0, 79)}…` : t;
  }
  for (const key of ['items', 'tabs', 'logos']) {
    const list = data[key];
    if (Array.isArray(list) && list.length) {
      const first = list[0] as Record<string, unknown>;
      const t = textOf(first['title'], lang) || textOf(first['label'], lang) || textOf(first['q'], lang) || textOf(first['quote'], lang);
      if (t) return t.length > 80 ? `${t.slice(0, 79)}…` : t;
    }
  }
  return '';
}

/** «نسخ من العربية»: the Arabic text into the English side. */
export const copyArabic = (v: L): L => ({ ar: v.ar, en: v.ar });
