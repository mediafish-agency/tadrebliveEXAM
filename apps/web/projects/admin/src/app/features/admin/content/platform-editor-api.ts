// Copied from ECMS Pro apps/web/src/app/features/admin/content/platform-editor-api.ts (commit 22554e87), changed: no permissions (every admin edits, publishes and manages media).
import { inject, type Provider } from '@angular/core';
import { catchError, map, of, type Observable } from 'rxjs';
import type { SeoDefaultsGlobal } from '@exam/shared';
import { SITE_EDITOR_ACCESS, SITE_EDITOR_API, type SeoDefaultsView, type SiteEditorAccess, type SiteEditorApi } from '../../../shared/site-editor/editor-api';
import { CmsApi } from './cms-api';
import { platformPageAddress } from './content-meta';

/** The site editor's API for scope 'platform' (the public site): /api/admin/cms through CmsApi. */
export function platformEditorApi(api: CmsApi): SiteEditorApi {
  return {
    scope: 'platform',
    loadPage: (id) => api.page(id),
    saveDraft: (id, rev, body) => api.savePage(id, rev, body),
    publish: (id, body) => api.publishPage(id, body),
    versions: (id) => api.versions(id),
    restore: (id, v) => api.restore(id, v),
    previewToken: (id) => api.previewToken(id),
    shareLink: (id) => api.shareLink(id),
    pages: () => api.pages(),
    pageAddress: platformPageAddress,
    seoDefaults: () => liveSeoDefaults(api),
    media: {
      list: (opts) => api.media(opts),
      upload: (media, meta) => api.uploadMedia(media, meta),
      update: (id, meta) => api.updateMedia(id, meta),
      remove: (id) => api.deleteMedia(id),
      capturePoster: (youtubeId) => api.youtubePoster(youtubeId),
    },
  };
}

/** What the live site uses: the PUBLISHED seo_defaults (a draft is not on the site yet); null when unreadable. */
export function liveSeoDefaults(api: CmsApi): Observable<SeoDefaultsView | null> {
  return api.global<SeoDefaultsGlobal>('seo_defaults').pipe(
    map((g) => (g.published ? { titleTemplate: g.published.titleTemplate, description: g.published.description, ogImageMediaId: g.published.ogImageMediaId } : null)),
    catchError(() => of(null)),
  );
}

/** Every admin may edit, publish and manage media (the exam admin has no per-permission roles). */
const CMS_ACCESS: SiteEditorAccess = { edit: true, publish: true, media: true };

/** Provided once for every /content screen (content.routes.ts). */
export function platformEditorProviders(): Provider[] {
  return [
    { provide: SITE_EDITOR_API, useFactory: () => platformEditorApi(inject(CmsApi)) },
    { provide: SITE_EDITOR_ACCESS, useValue: () => CMS_ACCESS },
  ];
}
