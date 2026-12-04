// Copied from ECMS Pro apps/api/src/site-kit/types.ts (commit 22554e87), changed: no settings, plans or posts (exam: the product name is site-kit's own); SiteCourseView (exam's course pages); SiteCategoryView (its category pages).
/**
 * The data site-kit renders, as the callers load it (ecms-site: the published rows; the API's preview: the drafts).
 * The seam (api.ts) re-exports these under the same names; everything here is plain data, never a DB row object.
 */
import type {
  AnnouncementGlobal, CmsMediaDto, CmsPageKind, ConsentTextsGlobal, ContactGlobal, FooterGlobal, L, Lang, NavGlobal,
  SeoDefaultsGlobal, SitePageDoc, SocialGlobal,
} from '@exam/shared';

/** A CMS page as the renderer needs it: the `cms_pages` row with the doc of its published version (the preview: its draft). */
export interface SitePageView {
  id: number;
  slug: string;
  kind: CmsPageKind;
  title: L;
  /** the languages the page is offered in ('ar' always): hreflang alternates and the language switch */
  langs: Lang[];
  /**
   * `{sections, seo}`, validated by the caller with sitePageDocSchema (parsePageDoc); the renderer still re-checks each
   * section (parseSection) and leaves out one that fails, so a bad row can never break a page
   */
  doc: SitePageDoc;
  /** legal pages: the version shown (recorded with consents) */
  legalVersion: string | null;
  /** ISO timestamp of the published version (sitemap lastmod); null in the preview */
  publishedAt: string | null;
}

/** The `cms_globals` a page shows: the published values (the preview passes the drafts it previews); null = never published. */
export interface SiteGlobalsView {
  nav: NavGlobal | null;
  footer: FooterGlobal | null;
  seoDefaults: SeoDefaultsGlobal | null;
  announcement: AnnouncementGlobal | null;
  consentTexts: ConsentTextsGlobal | null;
  contact: ContactGlobal | null;
  social: SocialGlobal | null;
}

/**
 * A chosen, published course as the BFF's public catalog gives it (GET /api/catalog, CatalogService.publicCatalog), in
 * one language: the admin's texts (the title falls back to Odoo's name) and the lowest price line ("from").
 */
export interface SiteCourseView {
  slug: string;
  title: string;
  summary: string;
  category: string;
  /** its category in the tree (S6), the course page's eyebrow links it; null / absent (an older BFF): none */
  category_id?: number | null;
  from: { amount: number; currency_code: string } | null;
}

/**
 * A category of the public tree (S6, CatalogService.publicCatalog): only those on the way down to a shown course (D1),
 * in Moodle's order; `parent` 0 = top level; `courses` = its direct courses by slug, in Moodle's order.
 */
export interface SiteCategoryView {
  id: number;
  parent: number;
  name: string;
  /** plain text */
  description: string;
  courses: string[];
}

/** A media row a page references (block images, OG image, logos): variants, size and alt text. */
export type SiteMediaView = Pick<CmsMediaDto, 'id' | 'mime' | 'width' | 'height' | 'variants' | 'ogVariant' | 'alt' | 'focal'>;

/** The site bundle's URLs: ecms-site hashes the files at boot (`/site.css?v=<sha8>`). */
export interface SiteAssetUrls {
  css: string;
  js: string;
  /** the Rubik woff2 subset each language's page preloads (`/media/rubik-arabic-…woff2`), when known */
  fonts?: Partial<Record<Lang, string>>;
}
