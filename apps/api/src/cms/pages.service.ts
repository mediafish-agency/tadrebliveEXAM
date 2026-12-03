// Copied from ECMS Pro apps/api/src/cms/pages.service.ts (commit 22554e87), changed: no scheduled publish and no automatic 301s (left behind, 03 D10); a version's author is the admin's email.
/**
 * Marketing pages (docs/SAAS-DESIGN.md §1.4, §5.3): create, list, draft load / save with an optimistic revision
 * (`If-Match: "<draftRev>"`, 409 cms_stale_draft), publish now or at a time, versions and restore.
 *
 * A page's own fields (slug, title, nav placement, languages, legal version) follow the draft too: on a page that is
 * live, a change is kept with the draft (`draft._meta`, never shown to the renderer) and reaches the `cms_pages` columns
 * — what ecms-site reads — only when the page is published. So an autosave of a half-typed slug never moves a live
 * page, a legal page's new version number goes live with its new text, and English is offered only once it is
 * complete. Before a page's first publish the columns are written directly.
 *
 * Publishing (one runInPlatformTx): publish validation (publish-check.ts), an immutable `cms_page_versions` row
 * (`doc` = {sections, seo, title}), `published_version_id`, the page fields applied (a slug change rewrites the
 * navigation's links to the page; the old address is not redirected), the last CMS_LIMITS.versionsKept versions kept,
 * the site epoch bumped; the site server is purged after the commit (site-purge.ts).
 */
import { Injectable } from '@nestjs/common';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import {
  CMS_LIMITS, CMS_PAGE_KINDS, YOUTUBE_ID_RE, emptyPageDoc,
  type CmsPageDto, type CmsPageKind, type CmsPageListItem, type CmsPageNav, type CmsPublishResponse, type CmsPublishState, type CmsSaveDraftResponse,
  type CmsVersionDto, type L, type Lang, type SitePageDoc,
} from '@exam/shared';
import { MediaService } from '../media/media.service.js';
import { maybeUser, pconn, pgError, platformAuditLog, type PlatformConn, runInPlatformTx } from '../core/request-context.js';
import { adminUser, cmsPageVersions, cmsPages } from '../db/schema.js';
import { cmsError } from './errors.js';
import { loadLinkContext, syncNavLinks } from './links.js';
import { cmsPagePath, isRoutablePageSlug } from './paths.js';
import { pageIssues } from './publish-check.js';
import { storedPageDoc, validatePageDoc, type CreatePageInput, type PublishInput, type SavePageDraftInput } from './schemas.js';
import { bumpSiteEpoch } from './site-purge.js';

export type PageRow = typeof cmsPages.$inferSelect;

/** The page's own fields, as they will be once published. */
export interface PageMeta {
  slug: string;
  title: L;
  nav: CmsPageNav;
  langs: Lang[];
  legalVersion: string | null;
}
const META_KEYS = ['slug', 'title', 'nav', 'langs', 'legalVersion'] as const;

/** The draft as stored: the document plus the pending page fields of a live page. */
type StoredDraft = SitePageDoc & { _meta?: Partial<PageMeta> };

/** Kinds a site has one of. */
const SINGLETON_KINDS: readonly CmsPageKind[] = ['home', 'system_404', 'system_500'];
/** Video posters captured by one draft save (the rest on the next saves): an autosave never waits long on YouTube. */
const MAX_POSTERS_PER_SAVE = 2;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const isLive = (p: Pick<PageRow, 'publishedVersionId'>): boolean => p.publishedVersionId !== null;
const uid = (): number | null => maybeUser()?.id ?? null;

const columnsMeta = (p: PageRow): PageMeta => ({ slug: p.slug, title: p.title, nav: p.nav, langs: p.langs as Lang[], legalVersion: p.legalVersion });

/** The page fields of the draft: the columns with the pending changes on top. */
export function draftMeta(p: PageRow): PageMeta {
  const pending = (p.draft as StoredDraft)._meta ?? {};
  return { ...columnsMeta(p), ...pending };
}

/**
 * The editor's status: «مجدولة» while a publish is scheduled, «مسودة» before the first publish, «منشورة» when the
 * draft equals the live version, «تعديلات غير منشورة» otherwise (SQL, so the list computes it without loading docs).
 */
const publishStateSql = sql<CmsPublishState>`case
  when ${cmsPages.publishAt} is not null then 'scheduled'
  when ${cmsPages.publishedVersionId} is null then 'draft'
  when not jsonb_exists(${cmsPages.draft}, '_meta') and ${cmsPages.draft} = (${cmsPageVersions.doc} - 'title') then 'published'
  else 'changed' end`;

const KIND_ORDER = sql.raw(`array_position(array[${CMS_PAGE_KINDS.map((k) => `'${k}'`).join(',')}]::text[], "cms_pages"."kind")`);

function toListItem(p: PageRow, state: CmsPublishState, publishedAt: Date | null): CmsPageListItem {
  const m = draftMeta(p);
  return {
    id: p.id, slug: m.slug, kind: p.kind, title: m.title, status: p.status, publishState: state, publishedAt: publishedAt?.toISOString() ?? null,
    publishAt: p.publishAt?.toISOString() ?? null, draftUpdatedAt: p.draftUpdatedAt.toISOString(), langs: m.langs, nav: m.nav,
  };
}

function toDto(p: PageRow, state: CmsPublishState, versionNo: number | null): CmsPageDto {
  const m = draftMeta(p);
  return {
    id: p.id, slug: m.slug, kind: p.kind, title: m.title, nav: m.nav, langs: m.langs, draft: storedPageDoc(p.draft).doc, draftRev: p.draftRev,
    draftUpdatedAt: p.draftUpdatedAt.toISOString(), draftUpdatedBy: p.draftUpdatedBy, publishedVersionId: p.publishedVersionId,
    publishedVersionNo: versionNo, publishAt: p.publishAt?.toISOString() ?? null, legalVersion: m.legalVersion, status: p.status, publishState: state,
  };
}

/** Map the database's answer to a slug clash / an oversized draft. */
function mapWriteError(e: unknown): never {
  const pg = pgError(e) as { code?: string; constraint?: string } | undefined;
  if (pg?.code === '23505' && pg.constraint?.includes('slug')) throw cmsError('cms_slug_taken');
  if (pg?.code === '23514' && pg.constraint === 'cms_pages_draft_size_chk') throw cmsError('cms_doc_too_large', { maxBytes: CMS_LIMITS.maxDocBytes });
  throw e;
}

@Injectable()
export class PagesService {
  constructor(private readonly media: MediaService) {}

  /** GET API.platform.cms.pages: by kind (home first), then slug; archived pages only with `archived`. */
  async list(archived = false): Promise<CmsPageListItem[]> {
    const rows = await pconn()
      .select({ page: cmsPages, state: publishStateSql, publishedAt: cmsPageVersions.publishedAt })
      .from(cmsPages).leftJoin(cmsPageVersions, eq(cmsPageVersions.id, cmsPages.publishedVersionId))
      .where(archived ? undefined : ne(cmsPages.status, 'archived'))
      .orderBy(KIND_ORDER, cmsPages.slug);
    return rows.map((r) => toListItem(r.page, r.state, r.publishedAt));
  }

  /** GET API.platform.cms.pageDraft */
  async get(id: number, conn: PlatformConn = pconn()): Promise<CmsPageDto> {
    const [r] = await conn
      .select({ page: cmsPages, state: publishStateSql, versionNo: cmsPageVersions.versionNo })
      .from(cmsPages).leftJoin(cmsPageVersions, eq(cmsPageVersions.id, cmsPages.publishedVersionId))
      .where(eq(cmsPages.id, id));
    if (!r) throw cmsError('cms_not_found');
    return toDto(r.page, r.state, r.versionNo);
  }

  /** POST API.platform.cms.pages */
  async create(input: CreatePageInput): Promise<CmsPageDto> {
    if (!isRoutablePageSlug(input.kind, input.slug)) throw cmsError('cms_slug_invalid', { slug: input.slug });
    const id = await runInPlatformTx(async (tx) => {
      if (SINGLETON_KINDS.includes(input.kind)) {
        // one at a time per kind: two creates at once would both find none (no unique index says «one home page»)
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`cms_pages:${input.kind}`}))`);
        const [other] = await tx.select({ id: cmsPages.id }).from(cmsPages).where(and(eq(cmsPages.kind, input.kind), ne(cmsPages.status, 'archived')));
        if (other) throw cmsError('cms_slug_taken', { kind: input.kind });
      }
      await this.assertSlugFree(tx, input.slug, null);
      const [row] = await tx.insert(cmsPages)
        .values({ slug: input.slug, kind: input.kind, title: input.title, draft: emptyPageDoc(), draftUpdatedBy: uid() })
        .returning({ id: cmsPages.id })
        .catch(mapWriteError);
      return row!.id;
    });
    void platformAuditLog('cms.page.create', null, { pageId: id, slug: input.slug, kind: input.kind });
    return this.get(id);
  }

  /** No other page has `slug`, as its address or as a change waiting in its draft. */
  private async assertSlugFree(conn: PlatformConn, slug: string, exceptId: number | null): Promise<void> {
    const [clash] = await conn.select({ id: cmsPages.id }).from(cmsPages).where(and(
      exceptId === null ? undefined : ne(cmsPages.id, exceptId),
      sql`(${cmsPages.slug} = ${slug} or ${cmsPages.draft} -> '_meta' ->> 'slug' = ${slug})`,
    )).limit(1);
    if (clash) throw cmsError('cms_slug_taken', { slug });
  }

  /**
   * Fill the poster of each video section saved without one (captured from YouTube, outside any transaction: the
   * fetch may take seconds; at most MAX_POSTERS_PER_SAVE per save, a failed id is not retried for a while). The editor
   * gets the stored draft back when this changed it.
   */
  private async fillVideoPosters(doc: SitePageDoc): Promise<boolean> {
    let changed = false;
    let tries = 0;
    for (const s of doc.sections) {
      if (s.type !== 'video') continue;
      const data = s.data as { youtubeId: string | null; poster: { mediaId: number } | null };
      if (!data.youtubeId || data.poster || !YOUTUBE_ID_RE.test(data.youtubeId)) continue;
      if (++tries > MAX_POSTERS_PER_SAVE) break;
      const mediaId = await this.media.posterFor(data.youtubeId);
      if (mediaId) {
        data.poster = { mediaId };
        changed = true;
      }
    }
    return changed;
  }

  /** PUT API.platform.cms.pageDraft */
  async saveDraft(id: number, ifMatch: number | null, input: SavePageDraftInput): Promise<CmsSaveDraftResponse & { draft?: SitePageDoc }> {
    if (ifMatch === null) throw cmsError('cms_if_match_required');
    const doc = validatePageDoc(input.draft);
    const postersAdded = await this.fillVideoPosters(doc);
    const saved = await runInPlatformTx(async (tx) => {
      const [page] = await tx.select().from(cmsPages).where(eq(cmsPages.id, id)).for('update');
      if (!page) throw cmsError('cms_not_found');
      if (page.draftRev !== ifMatch) throw cmsError('cms_stale_draft', { draftRev: page.draftRev });
      const next: PageMeta = { ...draftMeta(page) };
      for (const k of META_KEYS) if (input[k] !== undefined) (next as unknown as Record<string, unknown>)[k] = input[k];
      if (next.slug !== draftMeta(page).slug) {
        if (!isRoutablePageSlug(page.kind, next.slug)) throw cmsError('cms_slug_invalid', { slug: next.slug });
        await this.assertSlugFree(tx, next.slug, page.id);
      }
      const stored: StoredDraft = { ...doc };
      let columns: Partial<PageMeta> = {};
      if (isLive(page)) {
        const cols = columnsMeta(page);
        const pending: Partial<PageMeta> = {};
        for (const k of META_KEYS) if (!same(next[k], cols[k])) (pending as Record<string, unknown>)[k] = next[k];
        if (Object.keys(pending).length) stored._meta = pending;
      } else {
        columns = next;
      }
      const [row] = await tx.update(cmsPages).set({
        ...columns, draft: stored, draftRev: sql`${cmsPages.draftRev} + 1`, draftUpdatedAt: sql`now()`, draftUpdatedBy: uid(), updatedAt: sql`now()`,
      }).where(eq(cmsPages.id, id)).returning({ draftRev: cmsPages.draftRev, draftUpdatedAt: cmsPages.draftUpdatedAt }).catch(mapWriteError);
      return row!;
    });
    return { draftRev: saved.draftRev, draftUpdatedAt: saved.draftUpdatedAt.toISOString(), ...(postersAdded ? { draft: doc } : {}) };
  }

  /** POST API.platform.cms.pagePublish (422 cms_publish_invalid with `details.issues`). */
  async publish(id: number, input: PublishInput): Promise<CmsPublishResponse> {
    const out = await runInPlatformTx(async (tx) => {
      const [page] = await tx.select().from(cmsPages).where(eq(cmsPages.id, id)).for('update');
      if (!page || page.status === 'archived') throw cmsError('cms_not_found');
      if (page.draftRev !== input.draftRev) throw cmsError('cms_stale_draft', { draftRev: page.draftRev });
      const { doc, meta } = await this.checkPublishable(tx, page);
      return this.publishNow(tx, page, doc, meta, uid(), input.note ?? null);
    });
    void platformAuditLog('cms.page.publish', null, { pageId: id, versionNo: out.versionNo });
    return out;
  }

  /** The draft's document and page fields, or 422 cms_publish_invalid with every issue. */
  async checkPublishable(tx: PlatformConn, page: PageRow): Promise<{ doc: SitePageDoc; meta: PageMeta }> {
    const meta = draftMeta(page);
    const { doc, valid } = storedPageDoc(page.draft);
    if (!valid) throw cmsError('cms_invalid_section', { issues: [{ path: 'draft', code: 'invalid' }] });
    const path = cmsPagePath(page.kind, meta.slug);
    const ctx = await loadLinkContext(tx, path ? [path] : []);
    const issues = pageIssues(doc, { ...meta, kind: page.kind }, ctx);
    if (issues.length) throw cmsError('cms_publish_invalid', { issues });
    return { doc, meta };
  }

  /** Make the draft the live version (inside the caller's transaction, the page row locked). */
  async publishNow(tx: PlatformConn, page: PageRow, doc: SitePageDoc, meta: PageMeta, by: number | null, note: string | null): Promise<CmsPublishResponse> {
    const [{ next }] = (await tx.execute(sql`select coalesce(max(version_no), 0) + 1 as next from cms_page_versions where page_id = ${page.id}`)).rows as [{ next: number }];
    const [version] = await tx.insert(cmsPageVersions)
      .values({ pageId: page.id, versionNo: Number(next), doc: { ...doc, title: meta.title }, publishedBy: by, note })
      .returning({ id: cmsPageVersions.id, versionNo: cmsPageVersions.versionNo, publishedAt: cmsPageVersions.publishedAt });

    const newPath = cmsPagePath(page.kind, meta.slug);
    const oldPath = cmsPagePath(page.kind, page.slug);
    if (newPath && isLive(page) && oldPath && oldPath !== newPath) await syncNavLinks(tx, page.id, oldPath, newPath);
    await tx.update(cmsPages).set({
      slug: meta.slug, title: meta.title, nav: meta.nav, langs: meta.langs, legalVersion: meta.legalVersion, draft: doc,
      publishedVersionId: version!.id, publishAt: null, status: 'published', updatedAt: sql`now()`,
    }).where(eq(cmsPages.id, page.id)).catch(mapWriteError);
    // the last N versions stay (the live one is always the newest)
    await tx.execute(sql`
      delete from cms_page_versions where page_id = ${page.id} and id not in (
        select id from cms_page_versions where page_id = ${page.id} order by version_no desc limit ${CMS_LIMITS.versionsKept})`);
    const epoch = await bumpSiteEpoch(tx);
    return { versionId: version!.id, versionNo: version!.versionNo, publishedAt: version!.publishedAt.toISOString(), publishAt: null, epoch };
  }

  /** GET API.platform.cms.pageVersions: newest first. */
  async versions(id: number): Promise<CmsVersionDto[]> {
    const conn = pconn();
    const [page] = await conn.select({ id: cmsPages.id }).from(cmsPages).where(eq(cmsPages.id, id));
    if (!page) throw cmsError('cms_not_found');
    const rows = await conn
      .select({ id: cmsPageVersions.id, versionNo: cmsPageVersions.versionNo, publishedAt: cmsPageVersions.publishedAt, publishedBy: cmsPageVersions.publishedBy, name: adminUser.email, note: cmsPageVersions.note })
      .from(cmsPageVersions).leftJoin(adminUser, eq(adminUser.id, cmsPageVersions.publishedBy))
      .where(eq(cmsPageVersions.pageId, id)).orderBy(desc(cmsPageVersions.versionNo));
    return rows.map((r) => ({ id: r.id, versionNo: r.versionNo, publishedAt: r.publishedAt.toISOString(), publishedBy: r.publishedBy, publishedByName: r.name, note: r.note }));
  }

  /**
   * POST API.platform.cms.restoreVersion: the version's sections, SEO and title become the draft (published only by
   * «نشر»). An `If-Match` revision, when sent, must be current.
   */
  async restore(id: number, versionNo: number, ifMatch: number | null): Promise<CmsPageDto> {
    await runInPlatformTx(async (tx) => {
      const [page] = await tx.select().from(cmsPages).where(eq(cmsPages.id, id)).for('update');
      if (!page) throw cmsError('cms_not_found');
      if (ifMatch !== null && page.draftRev !== ifMatch) throw cmsError('cms_stale_draft', { draftRev: page.draftRev });
      const [version] = await tx.select().from(cmsPageVersions).where(and(eq(cmsPageVersions.pageId, id), eq(cmsPageVersions.versionNo, versionNo)));
      if (!version) throw cmsError('cms_not_found', { versionNo });
      const { title, ...rest } = version.doc;
      const doc = storedPageDoc(rest).doc;
      const pending = { ...((page.draft as StoredDraft)._meta ?? {}) };
      if (title && !same(title, page.title)) pending.title = title;
      else delete pending.title;
      const stored: StoredDraft = Object.keys(pending).length ? { ...doc, _meta: pending } : doc;
      await tx.update(cmsPages).set({
        draft: stored, draftRev: sql`${cmsPages.draftRev} + 1`, draftUpdatedAt: sql`now()`, draftUpdatedBy: uid(), updatedAt: sql`now()`,
      }).where(eq(cmsPages.id, id));
    });
    void platformAuditLog('cms.page.restore', null, { pageId: id, versionNo });
    return this.get(id);
  }
}
