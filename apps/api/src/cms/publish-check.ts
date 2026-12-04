// Copied from ECMS Pro apps/api/src/cms/publish-check.ts (commit 22554e87), changed: no posts; exam's fixed routes, SPA paths and bilingual kinds.
/**
 * Publish validation (docs/SAAS-DESIGN.md §5.3 «نشر»): what must be true before content goes live, as CmsPublishIssue[]
 * (the editor lists them; publish answers 422 cms_publish_invalid with `details.issues`). Saving a draft only checks
 * the schema; these are the completeness and integrity rules on top:
 *  - every required field is filled in each language the page is offered in, unless the section is hidden in that
 *    language (missingRequired of the block catalog) — so English is required on the marketing pages, which must be
 *    offered in both languages (BILINGUAL_PAGE_KINDS);
 *  - every image has alt text in each shown language (the use's own alt, or the library's), and still exists;
 *  - internal links resolve: a live page, a course on the site, an SPA route, an uploaded file, or an anchor of the
 *    page itself; external links were checked by the schema (isSafeHref);
 *  - Markdown (rich text, FAQ answers) links pass isSafeHref and its images are uploaded files that exist;
 *  - SEO title ≤ 60 and description ≤ 160 characters;
 *  - a video facade has its self-hosted poster (img-src 'self': the renderer cannot show YouTube's).
 * Pure: the caller loads what links and media resolve against (LinkContext).
 */
import {
  CMS_LIMITS, SITE_BLOCKS, SPA_ROOT_PATHS, isAllowedImageSrc, isSafeHref, isSiteBlockType, matchesAnyPath, missingRequired,
  type BlockDef, type BlockField, type CmsGlobalKey, type CmsPageKind, type CmsPublishIssue, type L, type Lang, type SitePageDoc, type SiteSection, type SiteSeo,
} from '@exam/shared';
import { relFromPublicPath } from '../media/storage.js';
import { requiredGlobalTexts } from './globals-schema.js';
import { markdownRefs } from './markdown.js';
import { normalizePath, stripLangPrefix } from './paths.js';

export interface MediaInfo {
  id: number;
  sha256: string;
  alt: L;
}

export interface LinkContext {
  /** Arabic paths that are live (pages, course pages) */
  paths: ReadonlySet<string>;
  /** media items that exist (not deleted), by id */
  media: ReadonlyMap<number, MediaInfo>;
}

/**
 * Routes the site server serves from other data than CMS pages (always there). /categories/<id> is not: its ids live
 * in Odoo, so a link to one cannot be checked here (S6).
 */
const FIXED_SITE_PATHS = new Set(['/robots.txt', '/sitemap.xml', '/categories']);

const issue = (sectionId: string | null, path: string, lang: Lang | null, code: CmsPublishIssue['code']): CmsPublishIssue => ({ sectionId, path, lang, code });
const blank = (s: string | undefined | null): boolean => !s || !s.trim();

/** Whether an uploaded-file path (`/files/p/…`) names a media item that exists. */
function fileExists(path: string, ctx: LinkContext): boolean {
  const rel = relFromPublicPath(path);
  if (!rel) return false;
  const sha = rel.slice(5, 69);
  for (const m of ctx.media.values()) if (m.sha256 === sha) return true;
  return false;
}

/**
 * Whether an internal link (`/…`, `#…`) resolves; external ones are not checked here (true). `anchors` = the anchors
 * of the page the link is on (undefined: an anchor is not checked, e.g. in the site-wide navigation).
 */
export function internalLinkOk(href: string, ctx: LinkContext, anchors?: ReadonlySet<string>): boolean {
  if (href.startsWith('#')) return !anchors || anchors.has(href.slice(1));
  if (!href.startsWith('/')) return true;
  const path = stripLangPrefix(normalizePath(href));
  if (path.startsWith('/files/')) return fileExists(path, ctx);
  return ctx.paths.has(path) || FIXED_SITE_PATHS.has(path) || matchesAnyPath(SPA_ROOT_PATHS, path);
}

/** Visit every value of a JSON tree with its dotted path. */
function walk(value: unknown, path: string, visit: (v: unknown, path: string, key: string) => void, key = ''): void {
  visit(value, path, key);
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, path ? `${path}.${i}` : String(i), visit, String(i)));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k, visit, k);
  }
}

/** The Markdown values of a section (fields of kind 'markdown', also inside lists) with their paths. */
function markdownFields(section: SiteSection): { path: string; value: L }[] {
  if (!isSiteBlockType(section.type)) return [];
  const out: { path: string; value: L }[] = [];
  const visit = (fields: readonly BlockField[], data: Record<string, unknown> | undefined, prefix: string) => {
    for (const f of fields) {
      const v = data?.[f.key];
      if (f.kind === 'markdown' && v && typeof v === 'object') out.push({ path: prefix + f.key, value: v as L });
      if (f.kind === 'list' && f.item && !f.scalar && Array.isArray(v)) v.forEach((item, i) => visit(f.item!, item as Record<string, unknown>, `${prefix}${f.key}.${i}.`));
    }
  };
  visit((SITE_BLOCKS[section.type] as BlockDef).fields, section.data as Record<string, unknown>, '');
  return out;
}

/** Problems of one Markdown text in `lang`. */
export function markdownIssues(md: string, lang: Lang, ctx: LinkContext, sectionId: string | null, path: string, anchors?: ReadonlySet<string>): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  for (const ref of markdownRefs(md)) {
    if (ref.kind === 'image') {
      if (!isAllowedImageSrc(ref.target)) out.push(issue(sectionId, path, lang, 'link_unsafe'));
      else if (!fileExists(ref.target, ctx)) out.push(issue(sectionId, path, lang, 'link_broken'));
    } else if (!isSafeHref(ref.target)) out.push(issue(sectionId, path, lang, 'link_unsafe'));
    else if (!internalLinkOk(ref.target, ctx, anchors)) out.push(issue(sectionId, path, lang, 'link_broken'));
  }
  return out;
}

/** SEO lengths per offered language, and the OG image. */
export function seoIssues(seo: SiteSeo, langs: readonly Lang[], ctx: LinkContext, path = 'seo'): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  for (const lang of langs) {
    if (seo.title[lang].length > CMS_LIMITS.seoTitleMax) out.push(issue(null, `${path}.title`, lang, 'seo_title_long'));
    if (seo.description[lang].length > CMS_LIMITS.seoDescriptionMax) out.push(issue(null, `${path}.description`, lang, 'seo_description_long'));
  }
  if (seo.ogImageMediaId !== null && !ctx.media.has(seo.ogImageMediaId)) out.push(issue(null, `${path}.ogImageMediaId`, null, 'link_broken'));
  return out;
}

/** Media references of a JSON value (objects with a numeric `mediaId`): existence, and alt text per shown language. */
function mediaIssues(data: unknown, sectionId: string | null, shown: readonly Lang[], ctx: LinkContext): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  walk(data, '', (v, path) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return;
    const ref = v as { mediaId?: unknown; alt?: Partial<L> };
    if (typeof ref.mediaId !== 'number') return;
    const media = ctx.media.get(ref.mediaId);
    if (!media) {
      out.push(issue(sectionId, path, null, 'link_broken'));
      return;
    }
    for (const lang of shown) if (blank(ref.alt?.[lang]) && blank(media.alt[lang])) out.push(issue(sectionId, path, lang, 'alt_missing'));
  });
  return out;
}

/** Links of a JSON value (every string under a key `href`). */
function linkIssues(data: unknown, sectionId: string | null, ctx: LinkContext, anchors?: ReadonlySet<string>): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  walk(data, '', (v, path, key) => {
    if (key !== 'href' || typeof v !== 'string') return;
    const at = path.slice(0, -'.href'.length) || 'href';
    if (!isSafeHref(v)) out.push(issue(sectionId, at, null, 'link_unsafe'));
    else if (!internalLinkOk(v, ctx, anchors)) out.push(issue(sectionId, at, null, 'link_broken'));
  });
  return out;
}

/**
 * The site's core pages (and the error pages every `/en/…` URL can hit): always offered in English as well (Arabic at
 * `/…`, English at `/en/…`). Landing and standard pages may be Arabic only.
 */
export const BILINGUAL_PAGE_KINDS: readonly CmsPageKind[] = ['home', 'contact', 'about', 'system_404', 'system_500'];

/** Every problem that keeps a page document from going live. */
export function pageIssues(doc: SitePageDoc, page: { title: L; langs: readonly Lang[]; kind?: CmsPageKind }, ctx: LinkContext): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  if (page.kind && BILINGUAL_PAGE_KINDS.includes(page.kind) && !page.langs.includes('en')) out.push(issue(null, 'langs', 'en', 'required'));
  for (const lang of page.langs) if (blank(page.title[lang])) out.push(issue(null, 'title', lang, 'required'));
  const anchors = new Set(doc.sections.map((s) => s.anchor).filter((a): a is string => !!a));
  for (const section of doc.sections) {
    const shown = page.langs.filter((l) => !section.hidden?.[l]);
    if (!shown.length) continue; // hidden everywhere: never rendered
    for (const lang of shown) for (const path of missingRequired(section, lang)) out.push(issue(section.id, path, lang, 'required'));
    if (section.type === 'video') {
      const v = section.data as { youtubeId: string | null; poster: unknown };
      if (v.youtubeId && !v.poster) out.push(issue(section.id, 'poster', null, 'required'));
    }
    out.push(...mediaIssues(section.data, section.id, shown, ctx), ...linkIssues(section.data, section.id, ctx, anchors));
    for (const md of markdownFields(section)) {
      for (const lang of shown) out.push(...markdownIssues(md.value[lang] ?? '', lang, ctx, section.id, md.path, anchors));
    }
  }
  out.push(...seoIssues(doc.seo, page.langs, ctx));
  return dedupe(out);
}

/** Problems of a global's value before it goes live (the site is offered in Arabic and English). */
export function globalIssues(key: CmsGlobalKey, value: unknown, ctx: LinkContext): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  for (const path of requiredGlobalTexts(key, value)) {
    const v = path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), value) as Partial<L> | undefined;
    for (const lang of ['ar', 'en'] as const) if (blank(v?.[lang])) out.push(issue(null, path, lang, 'required'));
  }
  out.push(...linkIssues(value, null, ctx));
  if (key === 'seo_defaults') {
    const og = (value as { ogImageMediaId: number | null }).ogImageMediaId;
    if (og !== null && !ctx.media.has(og)) out.push(issue(null, 'ogImageMediaId', null, 'link_broken'));
  }
  return dedupe(out);
}

function dedupe(list: CmsPublishIssue[]): CmsPublishIssue[] {
  const seen = new Set<string>();
  return list.filter((i) => {
    const k = `${i.sectionId}|${i.path}|${i.lang}|${i.code}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
