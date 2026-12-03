// Copied from ECMS Pro apps/web/src/app/features/admin/content/content-meta.ts (commit 22554e87), changed: exam: no blog, help, redirects, legal, signup texts or consent screens (the consent banner comes with tracking, M6); every page lives at /<slug>, a course page at /courses/<the course slug>.
/** Pure data of the content screens (menu order, the footer's social profiles, the kinds a new page may have), kept apart from the components so specs read them without Angular. */
import type { CmsPageKind, SocialGlobal } from '@exam/shared';

export interface ContentNavItem {
  key: string;
  icon: string;
}

/** The content screens in menu order (/content/…). */
export const CONTENT_NAV: readonly ContentNavItem[] = [
  { key: 'pages', icon: 'file-text' },
  { key: 'media', icon: 'images' },
  { key: 'navigation', icon: 'menu' },
  { key: 'announcement', icon: 'megaphone' },
  { key: 'seo', icon: 'search' },
  { key: 'system-pages', icon: 'file-warning' },
];

/** The social profiles in the footer, with their icons (Lucide has no brand marks: neutral icons + the name). */
export const SOCIAL_KEYS: readonly { key: keyof SocialGlobal; icon: string; example: string }[] = [
  { key: 'facebook', icon: 'thumbs-up', example: 'https://www.facebook.com/…' },
  { key: 'instagram', icon: 'camera', example: 'https://www.instagram.com/…' },
  { key: 'youtube', icon: 'circle-play', example: 'https://www.youtube.com/@…' },
  { key: 'linkedin', icon: 'briefcase-business', example: 'https://www.linkedin.com/company/…' },
  { key: 'tiktok', icon: 'music', example: 'https://www.tiktok.com/@…' },
  { key: 'x', icon: 'at-sign', example: 'https://x.com/…' },
];

/* ------------------------------------------------------------------ SEO defaults: the title template */

/** A template keeps `{{page}}` (else every page would get the same title). */
export const titleTemplateOk = (t: string): boolean => !t.trim() || t.includes('{{page}}');

/** The placeholders the site fills in the SEO title template the owner writes. */
export const CONTENT_TOKENS = ['page', 'site'] as const;

/**
 * The cms texts write those placeholders as `[page]`, `[site]`: Transloco would take `{{page}}` for its own param
 * (and a param whose value holds `{{page}}` is interpolated again and again: its transpiler re-scans what it
 * replaced), so the tokens are put in after translating.
 */
export const withTemplateTokens = (text: string): string =>
  text.replace(new RegExp(`\\[(${CONTENT_TOKENS.join('|')})\\]`, 'g'), (_, k: string) => `{{${k}}}`);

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
  // sections under a chosen course's page: the rest of the address is the course's (the Courses screen)
  { kind: 'course', prefix: 'courses/' },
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
