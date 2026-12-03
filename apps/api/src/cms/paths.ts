// Copied from ECMS Pro apps/api/src/cms/paths.ts (commit 22554e87), changed: pages only (no posts), exam's reserved paths instead of ECMS's platform route list, and course pages under /courses/.
/**
 * Public paths of CMS pages on exam.tadreb.live (Arabic at `/…`, English at `/en/…`). A page lives at `/<slug>`
 * (`legal/terms` → `/legal/terms`), the home page at `/`, and the system pages (404 / 500) nowhere. A `course` page's slug
 * is `courses/<the course's slug>` (web_course.slug): it adds sections to that course's page, which exists without it. The site server
 * routes with the same rules: the link check of publish and the preview derive paths here.
 */
import { RESERVED_SITE_PATHS, SPA_ROOT_PATHS, matchesAnyPath, type CmsPageKind, type Lang } from '@exam/shared';

/** The Arabic (default) path of a page; null for the system pages, which have no address of their own. */
export function cmsPagePath(kind: CmsPageKind, slug: string): string | null {
  if (kind === 'system_404' || kind === 'system_500') return null;
  return kind === 'home' ? '/' : `/${slug}`;
}

/** The path in `lang` (`/pricing` → `/en/pricing`, `/` → `/en`). */
export function localizedPath(path: string, lang: Lang): string {
  if (lang === 'ar') return path;
  return path === '/' ? '/en' : `/en${path}`;
}

/** Both languages' paths of an Arabic path. */
export const bothLangPaths = (path: string): [string, string] => [path, localizedPath(path, 'en')];

/** `/en/x` → `/x`, `/en` → `/`; other paths unchanged. */
export function stripLangPrefix(path: string): string {
  if (path === '/en') return '/';
  return path.startsWith('/en/') ? path.slice(3) : path;
}

/** A path without its query, fragment and trailing slash ('/' stays '/'). */
export function normalizePath(href: string): string {
  const p = href.replace(/[?#].*$/s, '');
  return p.length > 1 ? p.replace(/\/+$/, '') || '/' : p;
}

/** Whether a page of `kind` may live at `slug`: not where another process or the site server's own routes answer. */
export function isRoutablePageSlug(kind: CmsPageKind, slug: string): boolean {
  // a course page is the only kind under /courses/, one segment deep (the site server routes /courses/<slug> itself)
  if (kind === 'course') return /^courses\/[^/]+$/.test(slug);
  const path = cmsPagePath(kind, slug);
  if (path === null || path === '/') return true;
  return !matchesAnyPath(RESERVED_SITE_PATHS, path) && !matchesAnyPath(SPA_ROOT_PATHS, path);
}
