// Copied from ECMS Pro apps/api/test/cms/content.int.spec.ts (commit 22554e87), changed: the globals tests only (no posts, redirects or engine hooks here); consent_texts stands in for signup_texts; a link to an unchosen course.
/**
 * CMS globals, integration on a throw-away database with a fake site server:
 *  - revision 0 before the first save, If-Match rules, schema refusals (unsafe links);
 *  - publish validation (stale revision, incomplete texts), then live with an epoch bump and a purge;
 *  - a link to a course page counts only while its course is chosen and published (links.ts loadLinkContext).
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import type { L } from '@exam/shared';
import { GlobalsService } from '../../src/cms/globals.service.js';
import { webCourse } from '../../src/db/schema.js';
import { apiErr, asAdmin, fakeSite, mkAdmin, openCmsDb, removeTestFilesDir, type FakeSite, type TestAdmin } from './fixtures.js';

const cms = await openCmsDb();
const { db } = cms;
const globals = new GlobalsService();
let admin: TestAdmin;
let site: FakeSite;

const need = (t: TestContext) => { if (!cms.up) t.skip(); };
const as = <T>(fn: () => Promise<T>) => asAdmin(admin, fn);
const L = (ar: string, en: string): L => ({ ar, en });

/** Wait for the next purge after `n` purges were seen; returns its epoch. */
async function nextPurge(n: number): Promise<number> {
  await expect.poll(() => site.seen.length).toBeGreaterThan(n);
  return site.seen.at(-1)!.epoch;
}

beforeAll(async () => {
  if (!cms.up) return;
  admin = await mkAdmin(db);
  site = await fakeSite(cms.observer);
});

afterAll(async () => {
  await site?.close();
  await cms.end();
  removeTestFilesDir();
});

describe('globals', () => {
  it('start at revision 0 with defaults; save with If-Match; refuse unsafe values', async (t) => {
    need(t);
    expect(await as(() => globals.get('footer'))).toMatchObject({ key: 'footer', draftRev: 0, published: null, draft: { columns: [], poweredBy: true } });
    expect(await apiErr(as(() => globals.save('footer', null, {})))).toMatchObject({ status: 428 });
    const footer = { columns: [{ title: L('حسابك', 'Your account'), links: [{ label: L('دخول', 'Sign in'), href: '/learn/login' }] }], legalLine: L('جميع الحقوق محفوظة', 'All rights reserved'), poweredBy: false };
    expect(await apiErr(as(() => globals.save('footer', 1, footer)))).toMatchObject({ status: 409, code: 'cms_stale_draft', details: { draftRev: 0 } });
    expect((await as(() => globals.save('footer', 0, footer))).draftRev).toBe(1);
    const bad = { ...footer, columns: [{ title: L('x', 'x'), links: [{ label: L('x', 'x'), href: 'javascript:alert(1)' }] }] };
    const e = await apiErr(as(() => globals.save('footer', 1, bad)));
    expect(e).toMatchObject({ status: 422, code: 'cms_invalid_section' });
    expect(e.details['issues']).toEqual([{ path: 'columns.0.links.0.href', code: 'link_unsafe' }]);
    expect(await apiErr(as(() => globals.save('social', 0, { facebook: 'http://facebook.com/x' })))).toMatchObject({ code: 'cms_invalid_section' });
  });

  it('publish: stale revision refused, incomplete texts refused, then live with an epoch bump and a purge', async (t) => {
    need(t);
    expect(await apiErr(as(() => globals.publish('footer', 0)))).toMatchObject({ code: 'cms_stale_draft' });
    const n = site.seen.length;
    const r = await as(() => globals.publish('footer', 1));
    expect(r.epoch).toBe(await nextPurge(n));
    const g = await as(() => globals.get('footer'));
    expect(g.published).toEqual(g.draft);
    // other modules read the live value; never published = null
    expect(await as(() => globals.published('footer'))).toEqual(g.published);
    expect(await as(() => globals.published('consent_texts'))).toBeNull();
    expect(g).toMatchObject({ publishedBy: admin.id, draftRev: 1 });
    // the consent texts must be complete in both languages before they go live: 10 texts × 2 languages
    const e = await apiErr(as(() => globals.publish('consent_texts', 0)));
    expect(e).toMatchObject({ code: 'cms_publish_invalid' });
    expect((e.details['issues'] as unknown[]).length).toBe(20);
  });

  it('a link to a course page goes live only while its course is chosen and published', async (t) => {
    need(t);
    await db.insert(webCourse).values({ moodleCourseId: 901, slug: 'physics-901', published: false });
    const nav = { items: [{ label: L('فيزياء', 'Physics'), href: '/courses/physics-901' }], cta: null };
    const saved = await as(() => globals.save('nav', 0, nav));
    const e = await apiErr(as(() => globals.publish('nav', saved.draftRev)));
    expect(e).toMatchObject({ code: 'cms_publish_invalid' });
    expect(e.details['issues']).toEqual([{ sectionId: null, path: 'items.0', lang: null, code: 'link_broken' }]);
    await db.update(webCourse).set({ published: true }).where(eq(webCourse.moodleCourseId, 901));
    await as(() => globals.publish('nav', saved.draftRev));
    expect(await as(() => globals.published('nav'))).toEqual(nav);
  });
});
