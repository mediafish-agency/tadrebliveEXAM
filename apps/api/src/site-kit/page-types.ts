// Copied from ECMS Pro apps/api/src/site-kit/page-types.ts (commit 22554e87), changed: exam's page kinds.
/**
 * The page types the public site reports (docs/SAAS-DESIGN.md §1.6 RUM): the closed list is @ecms/shared
 * `SITE_PAGE_TYPES` (site/dto.ts; A1's RUM intake checks it with `isSitePageType()`), re-exported here and by the seam
 * (api.ts). This file maps the CMS page kinds onto it.
 */
import type { CmsPageKind, SitePageType } from '@exam/shared';

export { SITE_PAGE_TYPES, isSitePageType, type SitePageType } from '@exam/shared';

/** The page type of a CMS page kind. */
export const PAGE_KIND_TYPES: Readonly<Record<CmsPageKind, SitePageType>> = {
  home: 'home', about: 'about', contact: 'contact', landing: 'landing', standard: 'page', course: 'course', system_404: 'not-found', system_500: 'error',
};
