// Copied from ECMS Pro apps/web/src/app/features/admin/content/cms-api.ts (commit 22554e87), changed: exam's /api/admin/cms routes; no posts, settings or secrets.
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  CMS_IF_MATCH_HEADER, cmsRevTag,
  type CmsCreatePageRequest, type CmsGlobalDto, type CmsGlobalKey, type CmsMediaDto, type CmsMediaUploadMeta, type CmsPageDto, type CmsPageListItem,
  type CmsPreviewTokenResponse, type CmsPublishRequest, type CmsPublishResponse, type CmsSaveDraftResponse, type CmsSavePageDraftRequest,
  type CmsVersionDto, type CmsYoutubePosterRequest,
} from '@exam/shared';
import { mediaFormData, type PreparedMedia } from '../../../shared/site-editor/image-prepare';

const ifMatch = (rev: number) => new HttpHeaders({ [CMS_IF_MATCH_HEADER]: cmsRevTag(rev) });

const CMS = '/api/admin/cms';

/**
 * The BFF's CMS endpoints (apps/api cms/cms.controller.ts, media/media.controller.ts, site-preview/preview.controller.ts),
 * behind AdminGuard. Drafts are saved with `If-Match: "<rev>"` (cmsRevTag); 409 cms_stale_draft means another editor
 * saved in between.
 */
@Injectable({ providedIn: 'root' })
export class CmsApi {
  private readonly http = inject(HttpClient);

  /* ------------------------------------------------------------------ pages */

  pages(archived = false): Observable<CmsPageListItem[]> {
    return this.http.get<CmsPageListItem[]>(`${CMS}/pages`, { params: archived ? { archived: '1' } : {} });
  }
  createPage(body: CmsCreatePageRequest): Observable<CmsPageDto> {
    return this.http.post<CmsPageDto>(`${CMS}/pages`, body);
  }
  page(id: number): Observable<CmsPageDto> {
    return this.http.get<CmsPageDto>(`${CMS}/pages/${id}/draft`);
  }
  /** the answer carries the stored `draft` when the server filled a video poster in */
  savePage(id: number, rev: number, body: CmsSavePageDraftRequest): Observable<CmsSaveDraftResponse & { draft?: unknown }> {
    return this.http.put<CmsSaveDraftResponse & { draft?: unknown }>(`${CMS}/pages/${id}/draft`, body, { headers: ifMatch(rev) });
  }
  publishPage(id: number, body: CmsPublishRequest): Observable<CmsPublishResponse> {
    return this.http.post<CmsPublishResponse>(`${CMS}/pages/${id}/publish`, body);
  }
  versions(id: number): Observable<CmsVersionDto[]> {
    return this.http.get<CmsVersionDto[]>(`${CMS}/pages/${id}/versions`);
  }
  restore(id: number, versionNo: number): Observable<unknown> {
    return this.http.post(`${CMS}/pages/${id}/versions/${versionNo}/restore`, {});
  }
  previewToken(id: number): Observable<CmsPreviewTokenResponse> {
    return this.http.post<CmsPreviewTokenResponse>(`${CMS}/pages/${id}/preview-token`, {});
  }
  shareLink(id: number): Observable<CmsPreviewTokenResponse> {
    return this.http.post<CmsPreviewTokenResponse>(`${CMS}/pages/${id}/share-link`, {});
  }

  /* ------------------------------------------------------------------ globals */

  global<T>(key: CmsGlobalKey): Observable<CmsGlobalDto<T>> {
    return this.http.get<CmsGlobalDto<T>>(`${CMS}/globals/${key}`);
  }
  /** PUT `{draft}` with If-Match */
  saveGlobal<T>(key: CmsGlobalKey, rev: number, draft: T): Observable<CmsSaveDraftResponse> {
    return this.http.put<CmsSaveDraftResponse>(`${CMS}/globals/${key}`, { draft }, { headers: ifMatch(rev) });
  }
  /** POST `{draftRev}` (the revision being published, like CmsPublishRequest) */
  publishGlobal(key: CmsGlobalKey, draftRev: number): Observable<unknown> {
    return this.http.post(`${CMS}/globals/${key}/publish`, { draftRev });
  }

  /* ------------------------------------------------------------------ media */

  media(opts: { q?: string; before?: number } = {}): Observable<CmsMediaDto[]> {
    let params = new HttpParams();
    if (opts.q) params = params.set('q', opts.q);
    if (opts.before) params = params.set('before', String(opts.before));
    return this.http.get<CmsMediaDto[]>(`${CMS}/media`, { params });
  }
  uploadMedia(media: PreparedMedia, meta: CmsMediaUploadMeta): Observable<CmsMediaDto> {
    return this.http.post<CmsMediaDto>(`${CMS}/media`, mediaFormData(media, meta));
  }
  updateMedia(id: number, meta: Partial<CmsMediaUploadMeta>): Observable<CmsMediaDto> {
    return this.http.patch<CmsMediaDto>(`${CMS}/media/${id}`, meta);
  }
  deleteMedia(id: number): Observable<unknown> {
    return this.http.delete(`${CMS}/media/${id}`);
  }
  youtubePoster(youtubeId: string): Observable<CmsMediaDto> {
    return this.http.post<CmsMediaDto>(`${CMS}/media/youtube-poster`, { youtubeId } satisfies CmsYoutubePosterRequest);
  }
}
