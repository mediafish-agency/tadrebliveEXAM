// Copied from ECMS Pro apps/api/src/cms/globals.service.ts (commit 22554e87), changed: imports (this BFF's request context and schema); no signup_texts.
/**
 * Site-wide content with its own draft and publish (`cms_globals`, CMS_GLOBAL_KEYS: nav, footer, seo_defaults,
 * announcement, consent_texts, contact, social). The same revision rule as pages: every save sends
 * `If-Match: "<draftRev>"` (a global nobody saved yet has revision 0), a stale one is 409 cms_stale_draft. Publish
 * re-validates the draft (globals-schema.ts, publish-check.ts globalIssues), copies it to `published`, bumps the site
 * epoch and purges the site server after the commit.
 */
import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { CMS_GLOBAL_KEYS, type CmsGlobalDto, type CmsGlobalKey, type CmsPublishResponse, type CmsSaveDraftResponse } from '@exam/shared';
import { maybeUser, pconn, platformAuditLog, type PlatformConn, runInPlatformTx } from '../core/request-context.js';
import { cmsGlobals } from '../db/schema.js';
import { cmsError } from './errors.js';
import { CMS_GLOBAL_SCHEMAS, defaultGlobal } from './globals-schema.js';
import { loadLinkContext } from './links.js';
import { globalIssues } from './publish-check.js';
import { bumpSiteEpoch } from './site-purge.js';

type GlobalRow = typeof cmsGlobals.$inferSelect;

export const isCmsGlobalKey = (k: unknown): k is CmsGlobalKey => (CMS_GLOBAL_KEYS as readonly unknown[]).includes(k);

/** A global's value checked against its schema: 422 cms_invalid_section with `details.issues`. */
export function validateGlobal(key: CmsGlobalKey, value: unknown): unknown {
  const r = CMS_GLOBAL_SCHEMAS[key].safeParse(value);
  if (r.success) return r.data;
  throw cmsError('cms_invalid_section', {
    issues: r.error.issues.slice(0, 50).map((i) => ({ path: i.path.map(String).join('.'), code: i.code === 'custom' ? i.message : i.code })),
  });
}

function toDto(key: CmsGlobalKey, row: GlobalRow | undefined): CmsGlobalDto {
  if (!row) return { key, draft: defaultGlobal(key), draftRev: 0, published: null, publishedAt: null, publishedBy: null };
  return { key, draft: row.draft, draftRev: row.draftRev, published: row.published ?? null, publishedAt: row.publishedAt?.toISOString() ?? null, publishedBy: row.publishedBy };
}

@Injectable()
export class GlobalsService {
  /** GET API.platform.cms.global(key) */
  async get(key: CmsGlobalKey): Promise<CmsGlobalDto> {
    const [row] = await pconn().select().from(cmsGlobals).where(eq(cmsGlobals.key, key));
    return toDto(key, row);
  }

  /**
   * The live value of a global, checked against its schema; null when it was never published (or no longer parses).
   * For other modules (exported by CmsModule).
   */
  async published(key: CmsGlobalKey, conn: PlatformConn = pconn()): Promise<unknown | null> {
    const [row] = await conn.select({ published: cmsGlobals.published }).from(cmsGlobals).where(eq(cmsGlobals.key, key));
    if (!row?.published) return null;
    const r = CMS_GLOBAL_SCHEMAS[key].safeParse(row.published);
    return r.success ? r.data : null;
  }

  /** PUT API.platform.cms.global(key): body `{draft}` (or the value itself), header If-Match. */
  async save(key: CmsGlobalKey, ifMatch: number | null, value: unknown): Promise<CmsSaveDraftResponse> {
    if (ifMatch === null) throw cmsError('cms_if_match_required');
    const draft = validateGlobal(key, value);
    const by = maybeUser()?.id ?? null;
    const row = await runInPlatformTx(async (tx) => {
      const [cur] = await tx.select({ draftRev: cmsGlobals.draftRev }).from(cmsGlobals).where(eq(cmsGlobals.key, key)).for('update');
      if ((cur?.draftRev ?? 0) !== ifMatch) throw cmsError('cms_stale_draft', { draftRev: cur?.draftRev ?? 0 });
      if (!cur) {
        const [ins] = await tx.insert(cmsGlobals).values({ key, draft, draftRev: 1, draftUpdatedBy: by }).onConflictDoNothing()
          .returning({ draftRev: cmsGlobals.draftRev, draftUpdatedAt: cmsGlobals.draftUpdatedAt });
        if (!ins) throw cmsError('cms_stale_draft', { draftRev: 1 }); // created by someone else a moment ago
        return ins;
      }
      const [upd] = await tx.update(cmsGlobals)
        .set({ draft, draftRev: sql`${cmsGlobals.draftRev} + 1`, draftUpdatedAt: sql`now()`, draftUpdatedBy: by })
        .where(eq(cmsGlobals.key, key)).returning({ draftRev: cmsGlobals.draftRev, draftUpdatedAt: cmsGlobals.draftUpdatedAt });
      return upd!;
    });
    return { draftRev: row.draftRev, draftUpdatedAt: row.draftUpdatedAt.toISOString() };
  }

  /** POST API.platform.cms.globalPublish(key) {draftRev}: 422 cms_publish_invalid with `details.issues`. */
  async publish(key: CmsGlobalKey, draftRev: number): Promise<CmsPublishResponse> {
    const by = maybeUser()?.id ?? null;
    const out = await runInPlatformTx(async (tx) => {
      const [row] = await tx.select().from(cmsGlobals).where(eq(cmsGlobals.key, key)).for('update');
      if ((row?.draftRev ?? 0) !== draftRev) throw cmsError('cms_stale_draft', { draftRev: row?.draftRev ?? 0 });
      const value = validateGlobal(key, row ? row.draft : defaultGlobal(key));
      const issues = globalIssues(key, value, await loadLinkContext(tx));
      if (issues.length) throw cmsError('cms_publish_invalid', { issues });
      const [saved] = await tx.insert(cmsGlobals).values({ key, draft: value, draftRev: 0, published: value, publishedAt: sql`now()`, publishedBy: by })
        .onConflictDoUpdate({ target: cmsGlobals.key, set: { published: value, publishedAt: sql`now()`, publishedBy: by } })
        .returning({ publishedAt: cmsGlobals.publishedAt });
      const epoch = await bumpSiteEpoch(tx);
      return { versionId: null, versionNo: null, publishedAt: saved!.publishedAt!.toISOString(), publishAt: null, epoch } satisfies CmsPublishResponse;
    });
    void platformAuditLog('cms.global.publish', null, { key });
    return out;
  }
}
