// Copied from ECMS Pro apps/web/src/app/features/admin/content/content-meta.ts (commit 22554e87), changed: exam: the pages and media screens only (the globals screens come later); every page lives at /<slug>.
/** Pure data of the content screens (menu order, the kinds a new page may have), kept apart from the components so specs read them without Angular. */
import type { CmsPageKind } from '@exam/shared';

export interface ContentNavItem {
  key: string;
  icon: string;
}

/** The content screens in menu order (/content/…). */
export const CONTENT_NAV: readonly ContentNavItem[] = [
  { key: 'pages', icon: 'file-text' },
  { key: 'media', icon: 'images' },
];

/* ------------------------------------------------------------------ page addresses on the public site */

/**
 * Kinds a new page may have. Every page lives at `/<slug>` (apps/api cms/paths.ts cmsPagePath; the API refuses an
 * address the site cannot route with cms_slug_invalid), except the home page: it exists once and lives at `/`, so its
 * slug is only the name the API requires (`slug`). exam has no seed: the home page is created here too.
 */
export const NEW_PAGE_KINDS: readonly { kind: CmsPageKind; prefix: string; slug?: string }[] = [
  { kind: 'standard', prefix: '' },
  { kind: 'landing', prefix: '' },
  { kind: 'about', prefix: '' },
  { kind: 'contact', prefix: '' },
  { kind: 'home', prefix: '', slug: 'home' },
];

/**
 * The address rule of a page (SiteEditorApi.pageAddress): the home page and the error pages keep theirs; the others
 * choose a slug.
 */
export function platformPageAddress(kind: CmsPageKind): { fixed: true } | { fixed: false; prefix: string } {
  const p = NEW_PAGE_KINDS.find((k) => k.kind === kind);
  return p && !p.slug ? { fixed: false, prefix: p.prefix } : { fixed: true };
}
