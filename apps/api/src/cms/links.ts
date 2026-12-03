// Copied from ECMS Pro apps/api/src/cms/links.ts (commit 22554e87), changed: pages only: no posts, categories or redirects (left behind, 03 D10), and the chosen courses' pages are link targets.
/**
 * What links resolve against at publish time (LinkContext), and keeping the navigation's page links in step with a
 * slug change. All of it runs inside the caller's runInPlatformTx().
 */
import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { CmsNavLink, CmsPageKind, FooterGlobal, NavGlobal } from '@exam/shared';
import { cmsGlobals, cmsMedia, cmsPages, webCourse } from '../db/schema.js';
import type { PlatformConn } from '../core/request-context.js';
import { cmsPagePath, localizedPath } from './paths.js';
import type { LinkContext, MediaInfo } from './publish-check.js';

/** Live pages, the published courses' pages (`/courses/<slug>`) and existing media; `extraPaths` = what the publish itself adds. */
export async function loadLinkContext(conn: PlatformConn, extraPaths: readonly string[] = []): Promise<LinkContext> {
  // one after the other: inside a transaction they share one connection
  const pages = await conn.select({ kind: cmsPages.kind, slug: cmsPages.slug }).from(cmsPages)
    .where(and(isNotNull(cmsPages.publishedVersionId), ne(cmsPages.status, 'archived')));
  const courses = await conn.select({ slug: webCourse.slug }).from(webCourse).where(eq(webCourse.published, true));
  const media = await conn.select({ id: cmsMedia.id, sha256: cmsMedia.sha256, alt: cmsMedia.alt }).from(cmsMedia).where(isNull(cmsMedia.deletedAt));
  const paths = new Set<string>(extraPaths);
  for (const p of pages) {
    const path = cmsPagePath(p.kind as CmsPageKind, p.slug);
    if (path) paths.add(path);
  }
  for (const c of courses) paths.add(`/courses/${c.slug}`);
  return { paths, media: new Map<number, MediaInfo>(media.map((m) => [m.id, m])) };
}

/** Rewrite the nav / footer links of a page (by `pageId`, or by its old path) to its new path, drafts and live values. */
export async function syncNavLinks(conn: PlatformConn, pageId: number, oldPath: string, newPath: string): Promise<boolean> {
  // locked in key order: two slug changes published at once never wait on each other's rows crosswise
  const rows = await conn.select().from(cmsGlobals).where(inArray(cmsGlobals.key, ['nav', 'footer'])).orderBy(cmsGlobals.key).for('update');
  const oldEn = localizedPath(oldPath, 'en');
  /** the link moved to the new path, or null when it does not point at the page */
  const moved = (link: CmsNavLink): string | null => {
    if (!link.href.startsWith('/')) return null;
    const hash = link.href.includes('#') ? link.href.slice(link.href.indexOf('#')) : '';
    const bare = hash ? link.href.slice(0, -hash.length) : link.href;
    const en = bare === oldEn || (link.pageId === pageId && (bare === '/en' || bare.startsWith('/en/')));
    if (link.pageId !== pageId && bare !== oldPath && bare !== oldEn) return null;
    const href = localizedPath(newPath, en ? 'en' : 'ar') + hash;
    return href === link.href ? null : href;
  };
  const fixLinks = (links: CmsNavLink[] | undefined, hit: { n: number }): CmsNavLink[] =>
    (links ?? []).map((link) => {
      const href = moved(link);
      if (href) hit.n++;
      const next = href ? { ...link, href } : link;
      return link.children ? { ...next, children: fixLinks(link.children, hit) } : next;
    });
  const fixValue = (key: string, v: unknown, hit: { n: number }): unknown => {
    if (!v || typeof v !== 'object') return v;
    if (key === 'nav') return { ...(v as NavGlobal), items: fixLinks((v as NavGlobal).items, hit) };
    const footer = v as FooterGlobal;
    return { ...footer, columns: (footer.columns ?? []).map((c) => ({ ...c, links: fixLinks(c.links, hit) })) };
  };
  let any = false;
  for (const row of rows) {
    const d = { n: 0 };
    const p = { n: 0 };
    const draft = fixValue(row.key, row.draft, d);
    const published = fixValue(row.key, row.published, p);
    if (!d.n && !p.n) continue;
    any = true;
    await conn.update(cmsGlobals).set({
      ...(d.n ? { draft, draftRev: sql`${cmsGlobals.draftRev} + 1`, draftUpdatedAt: sql`now()` } : {}),
      ...(p.n ? { published } : {}),
    }).where(eq(cmsGlobals.key, row.key));
  }
  return any;
}
