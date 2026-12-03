// Copied from ECMS Pro apps/web/src/app/shared/site-editor/editor-api.ts (commit 22554e87), unchanged.
/**
 * The seam between the site editor (shared/site-editor/**) and the API it edits through. The editor is written once and
 * used twice (docs/SAAS-DESIGN.md §5.3): scope 'platform' now — the marketing site, implemented over API.platform.cms.*
 * by features/admin/content/platform-editor-api.ts — and scope 'center' in Phase 3 (a center's own website). Nothing
 * in shared/site-editor calls HttpClient itself: it receives a SiteEditorApi through SITE_EDITOR_API.
 */
import { InjectionToken } from '@angular/core';
import type { Observable } from 'rxjs';
import type {
  CmsMediaDto, CmsMediaUploadMeta, CmsPageDto, CmsPageKind, CmsPageListItem, CmsPreviewTokenResponse, CmsPublishRequest, CmsPublishResponse,
  CmsSaveDraftResponse, CmsSavePageDraftRequest, CmsVersionDto, SeoDefaultsGlobal,
} from '@exam/shared';
import type { PreparedMedia } from './image-prepare';

export type SiteEditorScope = 'platform' | 'center';

/** The media library «مكتبة الوسائط» (cms_media; Phase 3: site_media). */
export interface MediaLibraryApi {
  /** newest first; `before` = the last id of the previous page (cursor), `q` searches the alt texts */
  list(opts?: { q?: string; before?: number }): Observable<CmsMediaDto[]>;
  /** the browser-made variants (image-prepare.ts) + the alt text / focal point */
  upload(media: PreparedMedia, meta: CmsMediaUploadMeta): Observable<CmsMediaDto>;
  update(id: number, meta: Partial<CmsMediaUploadMeta>): Observable<CmsMediaDto>;
  /** 409 cms_media_in_use while a page or post still uses it */
  remove(id: number): Observable<unknown>;
  /**
   * A YouTube video's poster, fetched once by the server from i.ytimg.com into the library (a video section's
   * «صورة الغلاف»; a draft save also fills a missing one by itself)
   */
  capturePoster(youtubeId: string): Observable<CmsMediaDto>;
}

/** A page draft's endpoints (If-Match on save) plus what the editor's pickers need. */
export interface SiteEditorApi {
  readonly scope: SiteEditorScope;
  loadPage(id: number): Observable<CmsPageDto>;
  /**
   * PUT with `If-Match: "<rev>"`; 409 cms_stale_draft when another editor saved in between. The answer carries the
   * stored `draft` when the server filled something in (a video poster captured from YouTube).
   */
  saveDraft(id: number, rev: number, body: CmsSavePageDraftRequest): Observable<CmsSaveDraftResponse & { draft?: unknown }>;
  /** 422 cms_publish_invalid with CmsPublishIssue[] in `details`; 409 cms_stale_draft */
  publish(id: number, body: CmsPublishRequest): Observable<CmsPublishResponse>;
  versions(id: number): Observable<CmsVersionDto[]>;
  /** copies a version into the draft (not published until «نشر») */
  restore(id: number, versionNo: number): Observable<unknown>;
  /** the editor's 5-minute iframe token */
  previewToken(id: number): Observable<CmsPreviewTokenResponse>;
  /** the 24-hour «معاينة على الهاتف» link */
  shareLink(id: number): Observable<CmsPreviewTokenResponse>;
  /** the link picker's «صفحة» list and the broken-link check */
  pages(): Observable<CmsPageListItem[]>;
  readonly media: MediaLibraryApi;
  /**
   * Where a page of `kind` may live on this site: a fixed address (the home page, pricing…), or a slug under `prefix`
   * (a free page under 'p/', a feature under 'features/'…). Absent = any valid slug.
   */
  pageAddress?(kind: CmsPageKind): PageAddressRule;
  /**
   * The site's live SEO defaults (the SEO panel's previews: the `<title>` template, and the description and share image
   * a page without its own falls back to); absent / null = «{page} | {site}» and no fallbacks.
   */
  seoDefaults?(): Observable<SeoDefaultsView | null>;
}

/** What the SEO previews take from the site's SEO defaults. */
export type SeoDefaultsView = Pick<SeoDefaultsGlobal, 'titleTemplate' | 'description' | 'ogImageMediaId'>;

/** The address rule of a page kind (SiteEditorApi.pageAddress). */
export type PageAddressRule = { fixed: true } | { fixed: false; prefix: string };

export const SITE_EDITOR_API = new InjectionToken<SiteEditorApi>('SITE_EDITOR_API');

/** What the signed-in user may do in the editor (cms:edit, cms:publish, media:manage on the platform). */
export interface SiteEditorAccess {
  edit: boolean;
  publish: boolean;
  media: boolean;
}

export const SITE_EDITOR_ACCESS = new InjectionToken<() => SiteEditorAccess>('SITE_EDITOR_ACCESS');
