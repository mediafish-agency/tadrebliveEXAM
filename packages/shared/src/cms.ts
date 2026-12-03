// Copied from ECMS Pro packages/shared/src/cms.ts (commit 22554e87), changed: exam page kinds (03 D10), no signup_texts global.
/**
 * The platform CMS (docs/SAAS-DESIGN.md §1.4, §2.1, §5.3): marketing pages, globals, blog / help posts, redirects and
 * media, edited in /admin/content and rendered by ecms-site. Shared contracts only (p1-0): A2 (apps/api/src/cms/**,
 * core/media/**, site-preview/**) implements the API, W2 (shared/site-editor/**, features/admin/content/**) the editor.
 *
 * Drafts and publishing:
 *  - every save sends the draft revision it started from as `If-Match: "<rev>"` (cmsRevTag); a stale save is 409
 *    `cms_stale_draft` (another editor saved in between); a success answers the new `draftRev`;
 *  - publish inserts an immutable version (the last CMS_LIMITS.versionsKept are kept), moves `published_version_id` and
 *    bumps the `site_state` epoch of the scope in one runInPlatformTx(); ecms-site is purged after the commit;
 *  - a restore copies a version into the draft (it is not published until «نشر»).
 * Page sections are the block catalog of site/blocks.ts (zod-validated on save and publish).
 */
import type { L } from './i18n.js';
import type { SitePageDoc, SiteSection } from './site/blocks.js';
import { isSafeHref } from './site/richtext.js';
import type { SiteSeo } from './site/seo.js';

/* ------------------------------------------------------------------ pages */

/** exam.tadreb.live's page kinds (03 D10). */
export const CMS_PAGE_KINDS = ['home', 'about', 'contact', 'landing', 'standard', 'course', 'system_404', 'system_500'] as const;
export type CmsPageKind = (typeof CMS_PAGE_KINDS)[number];

/** `cms_pages.status` / `cms_posts.status`. */
export const CMS_PAGE_STATUSES = ['draft', 'published', 'scheduled', 'archived'] as const;
export type CmsPageStatus = (typeof CMS_PAGE_STATUSES)[number];

/**
 * The editor's status chip: «مسودة» (never published), «منشورة», «تعديلات غير منشورة» (the draft changed since the
 * published version), «مجدولة».
 */
export const CMS_PUBLISH_STATES = ['draft', 'published', 'changed', 'scheduled'] as const;
export type CmsPublishState = (typeof CMS_PUBLISH_STATES)[number];

/** `cms_pages.slug` / `cms_posts.slug`: lowercase words joined by '-', optional '/' segments (e.g. 'legal/terms'). */
export const CMS_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

export const CMS_LIMITS = {
  /** sections per page (zod) */
  maxSections: 40,
  /** UTF-8 bytes of a page draft / version document (zod and the DB CHECK) */
  maxDocBytes: 256 * 1024,
  /** published versions kept per page */
  versionsKept: 30,
  slugMax: 120,
  /** SEO title / description (editor counters; publish validation) */
  seoTitleMax: 60,
  seoDescriptionMax: 160,
  /** Markdown body of a post, per language */
  postBodyMax: 100_000,
  /** autosave debounce of the editor (ms) */
  autosaveMs: 800,
} as const;

/** `cms_pages.nav`: where the page appears in the header / footer navigation. */
export interface CmsPageNav {
  header: boolean;
  footer: boolean;
  order: number;
}

/** A page draft or a published version: `{ sections, seo }` (site/blocks.ts SitePageDoc). */
export type CmsPageDoc = SitePageDoc;
export type CmsSection = SiteSection;

/** A page as the editor loads it (GET API.platform.cms.pageDraft). */
export interface CmsPageDto {
  id: number;
  slug: string;
  kind: CmsPageKind;
  title: L;
  nav: CmsPageNav;
  /** languages the page is offered in ('ar' always) */
  langs: ('ar' | 'en')[];
  draft: CmsPageDoc;
  draftRev: number;
  /** ISO timestamp */
  draftUpdatedAt: string;
  draftUpdatedBy: number | null;
  publishedVersionId: number | null;
  publishedVersionNo: number | null;
  /** ISO timestamp of a scheduled publish */
  publishAt: string | null;
  /** legal pages: the version shown and recorded with consents (e.g. '2026-10') */
  legalVersion: string | null;
  status: CmsPageStatus;
  publishState: CmsPublishState;
}

/**
 * GET API.platform.cms.pages (`cms:edit`): the /admin/content/pages list (pages have no engine model: the editor owns
 * them). Ordered by kind (home first), then slug; archived pages only with `?archived=1`.
 */
export interface CmsPageListItem {
  id: number;
  slug: string;
  kind: CmsPageKind;
  title: L;
  status: CmsPageStatus;
  publishState: CmsPublishState;
  /** ISO timestamps */
  publishedAt: string | null;
  publishAt: string | null;
  draftUpdatedAt: string;
  langs: ('ar' | 'en')[];
  nav: CmsPageNav;
}

/** PUT API.platform.cms.pageDraft (header If-Match: cmsRevTag(draftRev)). */
export interface CmsSavePageDraftRequest {
  draft: CmsPageDoc;
  title?: L;
  nav?: CmsPageNav;
  langs?: ('ar' | 'en')[];
  /** a slug change creates a 301 cms_redirects row automatically on publish */
  slug?: string;
  legalVersion?: string | null;
}

export interface CmsSaveDraftResponse {
  draftRev: number;
  draftUpdatedAt: string;
}

/** POST API.platform.cms.pages */
export interface CmsCreatePageRequest {
  slug: string;
  kind: CmsPageKind;
  title: L;
}

/** POST API.platform.cms.pagePublish: now (publishAt null) or scheduled. */
export interface CmsPublishRequest {
  note?: string | null;
  /** ISO timestamp in the future = «جدولة النشر» */
  publishAt?: string | null;
  /** the draft revision being published (If-Match semantics in the body) */
  draftRev: number;
}

export interface CmsPublishResponse {
  versionId: number | null;
  versionNo: number | null;
  /** ISO timestamp; null when scheduled */
  publishedAt: string | null;
  publishAt: string | null;
  /** the new site_state epoch (null when scheduled) */
  epoch: number | null;
}

/** One problem found by publish validation (English missing, alt text, broken internal link, SEO lengths…). */
export interface CmsPublishIssue {
  /** section id, or null for page-level (SEO) issues */
  sectionId: string | null;
  /** dotted field path inside the section, e.g. 'items.2.title' */
  path: string;
  lang: 'ar' | 'en' | null;
  code: 'required' | 'too_long' | 'alt_missing' | 'link_broken' | 'link_unsafe' | 'seo_title_long' | 'seo_description_long';
}

export interface CmsVersionDto {
  id: number;
  versionNo: number;
  publishedAt: string;
  publishedBy: number | null;
  publishedByName: string | null;
  note: string | null;
}

/* ------------------------------------------------------------------ globals */

/** `cms_globals.key`: site-wide content with its own draft / publish. */
export const CMS_GLOBAL_KEYS = ['nav', 'footer', 'seo_defaults', 'announcement', 'consent_texts', 'contact', 'social'] as const;
export type CmsGlobalKey = (typeof CMS_GLOBAL_KEYS)[number];

export interface CmsGlobalDto<T = unknown> {
  key: CmsGlobalKey;
  draft: T;
  draftRev: number;
  published: T | null;
  publishedAt: string | null;
  publishedBy: number | null;
}

/** `consent_texts`: the cookie banner (site.js). Three equal buttons: «قبول الكل», «رفض الكل», «تخصيص». */
export interface ConsentTextsGlobal {
  /** bumping it asks every visitor again */
  version: number;
  title: L;
  body: L;
  acceptAll: L;
  rejectAll: L;
  customize: L;
  save: L;
  necessary: L;
  analytics: L;
  marketing: L;
  /** the footer link «إعدادات ملفات تعريف الارتباط» */
  settingsLink: L;
}

/** `announcement`: the global bar above the header. */
export interface AnnouncementGlobal {
  enabled: boolean;
  text: L;
  link: { label: L; href: string } | null;
  /** ISO timestamps; null = open-ended */
  startsAt: string | null;
  endsAt: string | null;
}

/** `contact` / `social`: public contact data (footer, contact page, JSON-LD). */
export interface ContactGlobal {
  phones: string[];
  whatsapp: string | null;
  email: string | null;
  address: L;
  hours: L;
}
export interface SocialGlobal {
  facebook: string | null;
  instagram: string | null;
  youtube: string | null;
  linkedin: string | null;
  tiktok: string | null;
  x: string | null;
}

/** `nav` / `footer`: menus of links (pages by id or allowlisted URLs). */
export interface CmsNavLink {
  label: L;
  href: string;
  /** a CMS page by id, when the link is to a page (kept in sync with slug changes) */
  pageId?: number | null;
  children?: CmsNavLink[];
}
export interface NavGlobal {
  items: CmsNavLink[];
  /** the header's primary CTA (marketing imperative, e.g. «ابدأ تجربتك المجانية») */
  cta: { label: L; href: string } | null;
}
export interface FooterGlobal {
  columns: { title: L; links: CmsNavLink[] }[];
  legalLine: L;
  poweredBy: boolean;
}

/** `seo_defaults`: site-wide SEO + the allowlisted verification meta tags. */
export interface SeoDefaultsGlobal {
  /**
   * `<title>` of every page but the home page: `{{page}}` = the page's own title, `{{site}}` = the product name
   * (e.g. «{{page}} | {{site}}»). A template without `{{page}}` (or empty) is ignored and seoTitle() applies; a page
   * without a title of its own shows the site name alone.
   */
  titleTemplate: L;
  description: L;
  ogImageMediaId: number | null;
  /** only google-site-verification, facebook-domain-verification, msvalidate.01 (site/seo.ts VERIFICATION_META_NAMES) */
  verification: Record<string, string>;
}

/* ------------------------------------------------------------------ posts (blog / help) */

export const CMS_POST_KINDS = ['blog', 'help'] as const;
export type CmsPostKind = (typeof CMS_POST_KINDS)[number];

export interface CmsPostDto {
  id: number;
  kind: CmsPostKind;
  slug: string;
  categoryId: number | null;
  title: L;
  excerpt: L;
  /** Markdown draft (markdown-it, html:false; site/richtext.ts) */
  bodyMd: L;
  /** what is live */
  bodyPublished: L | null;
  coverMediaId: number | null;
  authorName: L | null;
  tags: string[];
  seo: SiteSeo;
  langs: ('ar' | 'en')[];
  status: CmsPageStatus;
  draftRev: number;
  publishAt: string | null;
  publishedAt: string | null;
  featured: boolean;
}

/** PUT API.platform.cms.postDraft (If-Match); GET of the same path answers the CmsPostDto the editor loads. */
export type CmsSavePostDraftRequest = Partial<Pick<CmsPostDto, 'slug' | 'categoryId' | 'title' | 'excerpt' | 'bodyMd' | 'coverMediaId' | 'authorName' | 'tags' | 'seo' | 'langs' | 'featured'>>;

export interface CmsCategoryDto {
  id: number;
  kind: CmsPostKind;
  slug: string;
  name: L;
  description: L;
  icon: string | null;
  sort: number;
  active: boolean;
}

/* ------------------------------------------------------------------ redirects */

export const CMS_REDIRECT_CODES = [301, 302] as const;
export type CmsRedirectCode = (typeof CMS_REDIRECT_CODES)[number];

/** `cms_redirects` (no hit counter: ecms-site is read-only). `auto` = created by a slug change. */
export interface CmsRedirectDto {
  fromPath: string;
  toPath: string;
  code: CmsRedirectCode;
  auto: boolean;
}

/** `cms_redirects.from_path` / `to_path` column limits (registry maxLen). */
export const CMS_REDIRECT_LIMITS = { fromMax: 300, toMax: 500 } as const;

/**
 * `from_path` as stored and looked up (A2's cms-redirect hook and ecms-site use the same function): a same-site path
 * without its query or fragment and without a trailing slash ('/old/' → '/old', '/' stays '/'); null when it is not a
 * plain same-site path (protocol-relative '//x', a scheme, spaces, backslashes, control characters, too long).
 */
export function cmsRedirectFrom(path: string): string | null {
  const p = path.trim().replace(/[?#].*$/s, '');
  if (!p.startsWith('/') || p.startsWith('//') || /[\u0000-\u001f\u007f\s\\]/.test(p)) return null;
  const out = p.length > 1 ? p.replace(/\/+$/, '') || '/' : p;
  return out.length <= CMS_REDIRECT_LIMITS.fromMax ? out : null;
}

/** A redirect target ecms-site may send as `Location`: a same-site path or an https URL that isSafeHref accepts. */
export const isSafeRedirectTo = (to: string): boolean =>
  to.length <= CMS_REDIRECT_LIMITS.toMax && isSafeHref(to) && (to.startsWith('/') || to.startsWith('https://'));

/** Codes a redirect may have (the column is a smallint; the engine field is an int 301–302). */
export const isCmsRedirectCode = (c: unknown): c is CmsRedirectCode => (CMS_REDIRECT_CODES as readonly unknown[]).includes(c);

/* ------------------------------------------------------------------ media */

/** Uploads are PNG / JPEG / WebP only (no SVG); stored content-addressed under /files/p/<aa>/<sha256>-<w>.<ext>. */
export const CMS_MEDIA_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type CmsMediaMime = (typeof CMS_MEDIA_MIMES)[number];

export const CMS_MEDIA_SOURCES = ['upload', 'youtube_poster'] as const;
export type CmsMediaSource = (typeof CMS_MEDIA_SOURCES)[number];

export const MEDIA_LIMITS = {
  /** the browser resizes to at most this edge before upload */
  maxEdgePx: 2560,
  /** WebP variants the browser makes */
  variantWidths: [640, 1280, 1920] as const,
  /** the Open Graph JPEG crop (WhatsApp / Facebook) */
  og: { width: 1200, height: 630 },
  /** bytes per variant (checked by magic bytes and dimensions on the server) */
  maxVariantBytes: 2 * 1024 * 1024,
  /** a YouTube poster is fetched once from this host only (no redirects) */
  youtubePosterHost: 'i.ytimg.com',
} as const;

/** The public path prefix of uploaded files (Caddy file_server; never /media, which holds the app's fonts). */
export const FILES_PATH_PREFIX = '/files/';

export interface CmsMediaVariant {
  w: number;
  h?: number;
  sha256: string;
  bytes: number;
  /** public path under FILES_PATH_PREFIX */
  path: string;
  mime?: CmsMediaMime;
}

export interface CmsMediaDto {
  id: number;
  sha256: string;
  mime: CmsMediaMime;
  width: number;
  height: number;
  bytes: number;
  variants: CmsMediaVariant[];
  ogVariant: CmsMediaVariant | null;
  /** required before publish (alt_missing) */
  alt: L;
  /** focal point, 0–1 from the start / top */
  focal: { x: number; y: number } | null;
  source: CmsMediaSource;
  createdAt: string;
  /** sections / posts that use it (deletion only when 0) */
  usage?: number;
}

/** POST API.platform.cms.media (multipart: the variants + this JSON as `meta`). */
export interface CmsMediaUploadMeta {
  alt: L;
  focal?: { x: number; y: number } | null;
}

/** The multipart field names of POST API.platform.cms.media (the browser makes the variants; the API checks each). */
export const CMS_MEDIA_UPLOAD_FIELDS = {
  /** the image itself, at most MEDIA_LIMITS.maxEdgePx on its longer side (PNG / JPEG / WebP; required) */
  original: 'original',
  /** WebP variants `w640`, `w1280`, `w1920` (MEDIA_LIMITS.variantWidths; each only when narrower than the original) */
  variant: (w: number) => `w${w}`,
  /** the 1200×630 JPEG Open Graph crop (optional) */
  og: 'og',
  /** CmsMediaUploadMeta as JSON text */
  meta: 'meta',
} as const;

/** POST API.platform.cms.youtubePoster: the YouTube video id (YOUTUBE_ID_RE). */
export interface CmsYoutubePosterRequest {
  youtubeId: string;
}

/* ------------------------------------------------------------------ preview */

/** POST API.platform.cms.previewToken (5 min, the editor's iframe) / shareLink (24 h, «معاينة على الهاتف»). */
export interface CmsPreviewTokenResponse {
  token: string;
  /** `/__preview/<token>` (site/paths.ts previewPath) */
  url: string;
  /** ISO timestamp */
  expiresAt: string;
}

export const CMS_PREVIEW_TTL = { editorSec: 5 * 60, shareSec: 24 * 60 * 60 } as const;

/* ------------------------------------------------------------------ optimistic concurrency */

export const CMS_IF_MATCH_HEADER = 'If-Match';
/** The `If-Match` / `ETag` value of a draft revision: `"<rev>"`. */
export const cmsRevTag = (rev: number): string => `"${rev}"`;
/** The revision in an `If-Match` header (`"<rev>"`, `W/"<rev>"` or a bare number); null when absent or malformed. */
export function parseCmsRevTag(header: string | null | undefined): number | null {
  const m = /^\s*(?:W\/)?"?(\d{1,9})"?\s*$/.exec(header ?? '');
  return m ? Number(m[1]) : null;
}

/* ------------------------------------------------------------------ error codes */

export const CMS_ERROR_CODES = [
  'cms_stale_draft', 'cms_if_match_required', 'cms_invalid_section', 'cms_unknown_block', 'cms_doc_too_large', 'cms_slug_taken',
  'cms_slug_invalid', 'cms_publish_invalid', 'cms_not_found', 'cms_media_invalid', 'cms_media_too_large', 'cms_media_in_use',
  'cms_preview_invalid',
  /** 503: no ECMS_SECRET_KEY on the server, so no preview token can be made */
  'cms_key_missing',
  /** 502: YouTube has no JPEG thumbnail for the video (POST API.platform.cms.youtubePoster): upload a poster instead */
  'cms_poster_unavailable',
] as const;
export type CmsErrorCode = (typeof CMS_ERROR_CODES)[number];
