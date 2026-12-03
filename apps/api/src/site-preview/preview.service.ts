// Copied from ECMS Pro apps/api/src/site-preview/preview.service.ts (commit 22554e87), changed: exam (03 D10): pages only (no posts, plans or settings); the origin is PUBLIC_ORIGIN.
/**
 * What the draft preview renders: a page's CURRENT draft (each autosave reloads the frame with the same token), the
 * drafts of the globals (falling back to their published values) and every media item the page and the globals
 * reference — handed to the site-kit seam `renderPreviewDocument()`, the same renderer exam-site uses for live pages.
 * The page's public path (never /__preview/…) is what canonical, hreflang and the active menu item derive from.
 */
import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { CmsGlobalKey, Lang } from '@exam/shared';
import { CMS_GLOBAL_SCHEMAS } from '../cms/globals-schema.js';
import { draftMeta } from '../cms/pages.service.js';
import { cmsPagePath, localizedPath } from '../cms/paths.js';
import { storedPageDoc } from '../cms/schemas.js';
import { env } from '../config/env.js';
import type { PlatformConn } from '../core/request-context.js';
import { cmsGlobals, cmsMedia, cmsPages } from '../db/schema.js';
import type { PreviewRenderInput, SiteGlobalsView, SiteMediaView, SitePageView } from '../site-kit/api.js';

const GLOBAL_VIEW_KEYS: Record<keyof SiteGlobalsView, CmsGlobalKey> = {
  nav: 'nav', footer: 'footer', seoDefaults: 'seo_defaults', announcement: 'announcement', consentTexts: 'consent_texts', contact: 'contact', social: 'social',
};

/** Every `mediaId` / `ogImageMediaId` in a JSON value. */
export function referencedMediaIds(value: unknown, out = new Set<number>()): Set<number> {
  if (Array.isArray(value)) for (const v of value) referencedMediaIds(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if ((k === 'mediaId' || k === 'ogImageMediaId') && typeof v === 'number' && Number.isInteger(v) && v > 0) out.add(v);
      else referencedMediaIds(v, out);
    }
  }
  return out;
}

@Injectable()
export class PreviewService {
  /** The seam's input for page `pageId` in `lang` (null when the page does not exist). */
  async input(conn: PlatformConn, pageId: number, langWanted: Lang | null): Promise<PreviewRenderInput | null> {
    const [page] = await conn.select().from(cmsPages).where(eq(cmsPages.id, pageId));
    if (!page) return null;
    const meta = draftMeta(page);
    const lang: Lang = langWanted === 'en' && meta.langs.includes('en') ? 'en' : 'ar';
    const view: SitePageView = {
      id: page.id, slug: meta.slug, kind: page.kind, title: meta.title, langs: meta.langs, doc: storedPageDoc(page.draft).doc, legalVersion: meta.legalVersion,
      publishedAt: null,
    };

    const globalRows = await conn.select().from(cmsGlobals);
    const globals = {} as Record<keyof SiteGlobalsView, unknown>;
    for (const [v, key] of Object.entries(GLOBAL_VIEW_KEYS) as [keyof SiteGlobalsView, CmsGlobalKey][]) {
      const row = globalRows.find((r) => r.key === key);
      const draft = row ? CMS_GLOBAL_SCHEMAS[key].safeParse(row.draft) : null;
      const published = row?.published ? CMS_GLOBAL_SCHEMAS[key].safeParse(row.published) : null;
      globals[v] = draft?.success ? draft.data : published?.success ? published.data : null;
    }

    const ids = referencedMediaIds(globals, referencedMediaIds(view.doc));
    const mediaRows = ids.size
      ? await conn.select().from(cmsMedia).where(and(inArray(cmsMedia.id, [...ids]), isNull(cmsMedia.deletedAt)))
      : [];
    const media = new Map<number, SiteMediaView>(mediaRows.map((m) => [m.id, {
      id: m.id, mime: m.mime, width: m.width, height: m.height, variants: m.variants, ogVariant: m.ogVariant ?? null, alt: m.alt, focal: m.focal ?? null,
    }]));

    return {
      preview: true, csp: 'preview', lang, path: localizedPath(cmsPagePath(page.kind, meta.slug) ?? '/', lang),
      origin: env().PUBLIC_ORIGIN,
      page: view,
      globals: globals as unknown as SiteGlobalsView,
      media,
    };
  }
}
