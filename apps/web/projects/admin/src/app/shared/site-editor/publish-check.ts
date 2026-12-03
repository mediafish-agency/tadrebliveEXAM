// Copied from ECMS Pro apps/web/src/app/shared/site-editor/publish-check.ts (commit 22554e87), changed: exam's page kinds.
/**
 * The «نشر» dialog's own checks (docs/SAAS-DESIGN.md §5.3): the same rules the API applies on publish (it stays the
 * authority and answers 422 with CmsPublishIssue[]), run in the browser first so the dialog lists every problem
 * before anything is sent:
 *  - required fields in every offered language, unless the section is hidden in it (English is required on the
 *    marketing pages because they offer it);
 *  - alt text on every image (the use's own alt, else the library's);
 *  - no broken internal link (a page path that does not exist, an anchor no section carries) and no unsafe link;
 *  - SEO title ≤ 60 and description ≤ 160 characters per offered language;
 *  - the page's title in every offered language, English offered on the marketing site's core pages, and a poster for
 *    every video section (the save captures it from YouTube; a video whose capture failed needs an image).
 * Plus the change summary: what the publish changes compared with what is live.
 */
import {
  CMS_LIMITS, isSafeHref, missingRequired, type CmsMediaDto, type CmsPageKind, type CmsPublishIssue, type L, type Lang, type SitePageDoc, type SiteSection,
} from '@exam/shared';
import { getAt, pathKey } from './doc-ops';
import { isBrokenLink } from './links';

export interface PublishCheckInput {
  doc: SitePageDoc;
  /** the languages the page is offered in */
  langs: readonly Lang[];
  /** the library rows the editor knows (unknown ids are left to the server's check) */
  media?: ReadonlyMap<number, Pick<CmsMediaDto, 'alt'>>;
  /** the public paths of the CMS pages; null = unknown (links are not checked) */
  pagePaths?: ReadonlySet<string> | null;
  /** the page itself (its title per offered language; its kind for the English rule) */
  page?: { title: L; kind: CmsPageKind };
}

/**
 * The site's core pages (and the error pages every `/en/…` URL can hit) are always offered in English too (apps/api
 * cms/publish-check.ts BILINGUAL_PAGE_KINDS); landing and standard pages may be Arabic only.
 */
export const BILINGUAL_PAGE_KINDS: ReadonlySet<CmsPageKind> = new Set(['home', 'contact', 'about', 'system_404', 'system_500']);

type Visit = (path: (string | number)[], value: unknown, parent: Record<string, unknown> | null, key: string | number | null) => void;

function walk(value: unknown, path: (string | number)[], visit: Visit, parent: Record<string, unknown> | null = null, key: string | number | null = null): void {
  visit(path, value, parent, key);
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, [...path, i], visit, null, i));
  else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const k of Object.keys(obj)) walk(obj[k], [...path, k], visit, obj, k);
  }
}

const blank = (v: unknown, lang: Lang): boolean => !v || typeof v !== 'object' || !String((v as L)[lang] ?? '').trim();

/** Every problem publish would refuse, in page order (section issues first, then SEO). */
export function publishIssues(input: PublishCheckInput): CmsPublishIssue[] {
  const { doc, langs, media, pagePaths, page } = input;
  const out: CmsPublishIssue[] = [];
  if (page) {
    if (BILINGUAL_PAGE_KINDS.has(page.kind) && !langs.includes('en')) out.push({ sectionId: null, path: 'langs', lang: 'en', code: 'required' });
    for (const lang of langs) if (blank(page.title, lang)) out.push({ sectionId: null, path: 'title', lang, code: 'required' });
  }
  const anchors = new Set(doc.sections.map((s) => s.anchor).filter((a): a is string => !!a));
  for (const section of doc.sections) {
    // hidden in every offered language: never rendered, nothing to check
    if (langs.every((l) => section.hidden?.[l])) continue;
    if (section.type === 'video') {
      const v = section.data as { youtubeId: string | null; poster: unknown };
      if (v.youtubeId && !v.poster) out.push({ sectionId: section.id, path: 'poster', lang: null, code: 'required' });
    }
    for (const lang of langs) {
      for (const path of missingRequired(section, lang)) out.push({ sectionId: section.id, path, lang, code: 'required' });
    }
    walk(section.data, [], (path, value, parent, key) => {
      // an uploaded image: {mediaId, alt?}
      if (value && typeof value === 'object' && !Array.isArray(value) && typeof (value as { mediaId?: unknown }).mediaId === 'number') {
        const ref = value as { mediaId: number; alt?: L };
        const row = media?.get(ref.mediaId);
        if (row) {
          for (const lang of langs) {
            if (section.hidden?.[lang]) continue;
            if (blank(ref.alt, lang) && blank(row.alt, lang)) out.push({ sectionId: section.id, path: pathKey(path), lang, code: 'alt_missing' });
          }
        }
      }
      // a link target: `href` of a link object or of a logo
      if (key === 'href' && parent && typeof value === 'string' && value) {
        const p = pathKey(path);
        if (!isSafeHref(value)) out.push({ sectionId: section.id, path: p, lang: null, code: 'link_unsafe' });
        else if (pagePaths && isBrokenLink(value, pagePaths, anchors)) out.push({ sectionId: section.id, path: p, lang: null, code: 'link_broken' });
      }
    });
  }
  for (const lang of langs) {
    if ([...doc.seo.title[lang]].length > CMS_LIMITS.seoTitleMax) out.push({ sectionId: null, path: 'seo.title', lang, code: 'seo_title_long' });
    if ([...doc.seo.description[lang]].length > CMS_LIMITS.seoDescriptionMax) out.push({ sectionId: null, path: 'seo.description', lang, code: 'seo_description_long' });
  }
  return out;
}

/* ------------------------------------------------------------------ change summary */

export interface ChangeSummary {
  /** sections that are new on the page */
  added: SiteSection[];
  /** sections that are no longer on the page */
  removed: SiteSection[];
  /** sections whose content, layout, design or visibility changed */
  changed: SiteSection[];
  /** the order of the remaining sections changed */
  reordered: boolean;
  seo: boolean;
  /** nothing at all differs */
  none: boolean;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What publishing `after` changes compared with `before` (null = never published: every section is new). */
export function changeSummary(before: SitePageDoc | null, after: SitePageDoc): ChangeSummary {
  const prev = new Map((before?.sections ?? []).map((s) => [s.id, s]));
  const next = new Map(after.sections.map((s) => [s.id, s]));
  const added = after.sections.filter((s) => !prev.has(s.id));
  const removed = (before?.sections ?? []).filter((s) => !next.has(s.id));
  const changed = after.sections.filter((s) => prev.has(s.id) && !same(prev.get(s.id), s));
  const order = (doc: SitePageDoc | null, keep: Map<string, unknown>) => (doc?.sections ?? []).map((s) => s.id).filter((id) => keep.has(id));
  const reordered = !same(order(before, next), order(after, prev));
  const seo = !!before && !same(before.seo, after.seo);
  return { added, removed, changed, reordered, seo, none: !added.length && !removed.length && !changed.length && !reordered && !seo && !!before };
}

/**
 * Issues of the same field and problem merged, with the languages they concern (in order of first appearance).
 * `perLanguage(issue)` = false for a field that is one value for every language (an image, a video, a category): the
 * API reports a required one once per offered language, but the dialog must not ask for it «بالعربية والإنجليزية».
 */
export function groupIssues(
  issues: readonly CmsPublishIssue[], perLanguage: (issue: CmsPublishIssue) => boolean = () => true,
): { issue: CmsPublishIssue; langs: ('ar' | 'en')[] }[] {
  const out = new Map<string, { issue: CmsPublishIssue; langs: ('ar' | 'en')[] }>();
  for (const i of issues) {
    const key = `${i.sectionId ?? ''}|${i.path}|${i.code}`;
    const g = out.get(key) ?? { issue: i, langs: [] };
    if (i.lang && !g.langs.includes(i.lang) && perLanguage(i)) g.langs.push(i.lang);
    out.set(key, g);
  }
  return [...out.values()];
}

const isText = (v: unknown): boolean => !!v && typeof v === 'object' && typeof (v as L).ar === 'string' && typeof (v as L).en === 'string';

/**
 * Whether an issue of this page names languages: a missing value that is not a bilingual text (an image, a YouTube
 * id, a list) is one value for both languages; every other problem (alt text, SEO lengths, the page title…) is per
 * language. A path the document does not hold keeps its languages.
 */
export function issuePerLanguage(doc: SitePageDoc, issue: CmsPublishIssue): boolean {
  if (issue.code !== 'required' || !issue.sectionId) return true;
  const section = doc.sections.find((s) => s.id === issue.sectionId);
  const path = issue.path.split('.').map((seg) => (/^\d+$/.test(seg) ? Number(seg) : seg));
  const value = section ? getAt(section.data, path) : undefined;
  return value === undefined || isText(value);
}
