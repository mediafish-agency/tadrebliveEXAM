// Copied from ECMS Pro packages/shared/src/site/seo.ts (commit 22554e87), unchanged.
/**
 * SEO of the public sites (docs/SAAS-DESIGN.md §1.5): the per-page SEO fields (zod, stored in a page doc / post), the
 * editor's limits, hreflang codes, the allowlisted verification meta tags and the robots rules per host kind.
 */
import { z } from 'zod';

export const SEO_LIMITS = {
  /** the editor's counters and the publish check («عنوان الصفحة لمحركات البحث» ≤ 60, الوصف ≤ 160) */
  titleMax: 60,
  descriptionMax: 160,
  /** hard storage limits (a longer value is refused on save) */
  titleHardMax: 200,
  descriptionHardMax: 400,
} as const;

const seoText = (max: number) => z.object({ ar: z.string().max(max), en: z.string().max(max) });

/** Per-page SEO (`cms_pages.draft.seo`, `cms_posts.seo`). Empty texts fall back to the page title / seo_defaults. */
export const siteSeoSchema = z.object({
  title: seoText(SEO_LIMITS.titleHardMax),
  description: seoText(SEO_LIMITS.descriptionHardMax),
  /** the 1200×630 JPEG OG variant of this media item */
  ogImageMediaId: z.number().int().positive().nullable(),
  noindex: z.boolean(),
});
export type SiteSeo = z.infer<typeof siteSeoSchema>;

export const emptySeo = (): SiteSeo => ({ title: { ar: '', en: '' }, description: { ar: '', en: '' }, ogImageMediaId: null, noindex: false });

/** `<link rel="alternate" hreflang>` codes; x-default is the Arabic page. */
export const HREFLANG = { ar: 'ar-EG', en: 'en', default: 'x-default' } as const;

/** The only `<meta name>` verification tags the SEO defaults may carry (values: [A-Za-z0-9_-], ≤ 100). */
export const VERIFICATION_META_NAMES = ['google-site-verification', 'facebook-domain-verification', 'msvalidate.01'] as const;
export type VerificationMetaName = (typeof VERIFICATION_META_NAMES)[number];
export const VERIFICATION_VALUE_RE = /^[A-Za-z0-9_-]{1,100}$/;

/** `Disallow:` lines of robots.txt (an unpublished center gets `Disallow: /`). */
export const ROBOTS_DISALLOW = {
  platform: ['/admin', '/signup', '/api', '/__preview'],
  center: ['/admin', '/login', '/subscription', '/m/', '/pos', '/kiosk', '/print', '/r/', '/s/', '/portal', '/api', '/__preview'],
} as const;

/** Open Graph image size (a JPEG variant made in the browser). */
export const OG_IMAGE = { width: 1200, height: 630, mime: 'image/jpeg' } as const;

/** `<title>`: «{page} | {site}», or the site name alone on the home page / when the page has no title. */
export function seoTitle(page: string | null | undefined, site: string): string {
  const p = (page ?? '').trim();
  return p && p !== site ? `${p} | ${site}` : site;
}
