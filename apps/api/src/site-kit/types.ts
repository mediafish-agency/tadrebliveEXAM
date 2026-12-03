// Copied from ECMS Pro apps/api/src/site-kit/types.ts (commit 22554e87), changed: no settings, plans or posts (exam: the product name is site-kit's own); SiteCourseView (exam's course pages).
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

/** A media row a page references (block images, OG image, logos): variants, size and alt text. */
/**
 * A chosen, published course as the BFF's public catalog gives it (GET /api/catalog, CatalogService.publicCourses), in
 * one language: the admin's texts (the title falls back to Odoo's name) and the lowest price line ("from").
 */
export interface SiteCourseView {
  slug: string;
  title: string;
  summary: string;
  category: string;
  from: { amount: number; currency_code: string } | null;
}

export type SiteMediaView = Pick<CmsMediaDto, 'id' | 'mime' | 'width' | 'height' | 'variants' | 'ogVariant' | 'alt' | 'focal'>;

/** The site bundle's URLs: ecms-site hashes the files at boot (`/site.css?v=<sha8>`). */
export interface SiteAssetUrls {
  css: string;
  js: string;
  /** the Rubik woff2 subset each language's page preloads (`/media/rubik-arabic-…woff2`), when known */
  fonts?: Partial<Record<Lang, string>>;
}
