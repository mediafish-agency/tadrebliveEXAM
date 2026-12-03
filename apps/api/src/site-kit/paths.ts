// Copied from ECMS Pro apps/api/src/site-kit/paths.ts (commit 22554e87), changed: exam's rule is the API's (cms/paths.ts), no posts.
/**
 * Public path of a CMS page (one rule for the renderer, the sitemap and the API: cms/paths.ts): `/` for the home page,
 * `/<slug>` otherwise, `/en` + that path in English; none for the 404 / 500 pages and a slug on a reserved path.
 */
import type { CmsPageKind, Lang } from '@exam/shared';
import { cmsPagePath, isRoutablePageSlug } from '../cms/paths.js';
import { langPath } from './url.js';

/** The public path of a CMS page in `lang`; null for the system pages and a slug on a reserved path. */
export function sitePagePath(page: { slug: string; kind: CmsPageKind }, lang: Lang): string | null {
  const path = cmsPagePath(page.kind, page.slug);
  if (path === null || (page.kind !== 'home' && !page.slug) || !isRoutablePageSlug(page.kind, page.slug)) return null;
  return langPath(path, lang);
}
