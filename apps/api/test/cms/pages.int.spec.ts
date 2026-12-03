// Copied from ECMS Pro apps/api/test/cms/pages.int.spec.ts (commit 22554e87), changed: on this BFF's schema; no scheduled publish, redirects or ops alerts (not copied), a failed purge is logged.
/**
 * CMS pages, integration on a throw-away database (03 D10), with a fake site server recording the purges:
 *  - drafts: If-Match required (428), a stale revision is 409 cms_stale_draft, slugs unique / routable;
 *  - publish → immutable version, published_version_id, epoch bump, and the purge — sent with the HKDF site key, only
 *    after the commit (another session already sees the new epoch), never after a rollback, one per transaction;
 *    a failing purge is logged and never fails the publish;
 *  - publish validation (422 cms_publish_invalid, nothing written);
 *  - a live page's slug / title / languages wait for publish; a slug change rewrites the navigation;
 *  - versions: the last 30 kept, restore into the draft.
 */
import { apiErr, asAdmin, fakeSite, mkAdmin, openCmsDb, removeTestFilesDir, sleep, TEST_SECRET_KEY, type FakeSite, type TestAdmin } from './fixtures.js';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi, type TestContext } from 'vitest';
import { emptyPageDoc, newSection, type L, type SitePageDoc } from '@exam/shared';
import { GlobalsService } from '../../src/cms/globals.service.js';
import { PagesService } from '../../src/cms/pages.service.js';
import { siteKeyFrom } from '../../src/cms/site-key.js';
import { bumpSiteEpoch } from '../../src/cms/site-purge.js';
import { runInPlatformTx } from '../../src/core/request-context.js';
import { cmsPageVersions, cmsPages, siteState } from '../../src/db/schema.js';
import { MediaService } from '../../src/media/media.service.js';

const cms = await openCmsDb();
const { db } = cms;
const pages = new PagesService(new MediaService());
const globals = new GlobalsService();
let admin: TestAdmin;
let site: FakeSite;

const need = (t: TestContext) => { if (!cms.up) t.skip(); };
const as = <T>(fn: () => Promise<T>) => asAdmin(admin, fn);
const L = (ar: string, en: string): L => ({ ar, en });

/** a complete one-section document */
function richDoc(ar: string, en = `${ar} (en)`): SitePageDoc {
  const s = newSection('rich-text', 'rich01');
  (s.data as { body: L }).body = L(ar, en);
  return { ...emptyPageDoc(), sections: [s] };
}

/** a document missing its English (an FAQ question) */
function faqDoc(): SitePageDoc {
  const s = newSection('faq', 'faq001');
  Object.assign(s.data, { title: L('الأسئلة', 'FAQ'), items: [{ q: L('سؤال؟', ''), a: L('إجابة.', 'Answer.') }] });
  return { ...emptyPageDoc(), sections: [s] };
}

/** Paths no page may take: the student SPA and the course pages (RESERVED_SITE_PATHS). */
const PAGE_SLUG = { learn: 'learn', course: 'courses/physics', pricing: 'pricing' } as const;

const epochNow = async (): Promise<number> => Number((await db.select().from(siteState).where(eq(siteState.scopeKey, 'platform')))[0]?.epoch ?? 0);

async function createPublished(slug: string, kind: 'about' | 'contact' | 'standard' | 'landing', text: string) {
  const p = await as(() => pages.create({ slug, kind, title: L(`صفحة ${text}`, `Page ${text}`) }));
  const saved = await as(() => pages.saveDraft(p.id, p.draftRev, { draft: richDoc(text) }));
  const pub = await as(() => pages.publish(p.id, { draftRev: saved.draftRev }));
  return { id: p.id, draftRev: saved.draftRev, pub };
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

describe('page drafts', () => {
  it('create, save with If-Match, refuse a missing or stale revision', async (t) => {
    need(t);
    const p = await as(() => pages.create({ slug: 'about', kind: 'about', title: L('من نحن', 'About us') }));
    expect(p).toMatchObject({ slug: 'about', draftRev: 1, publishState: 'draft', status: 'draft', langs: ['ar', 'en'], publishedVersionId: null });
    expect(await apiErr(as(() => pages.saveDraft(p.id, null, { draft: richDoc('أ') })))).toMatchObject({ status: 428, code: 'cms_if_match_required' });
    const r = await as(() => pages.saveDraft(p.id, 1, { draft: richDoc('نص أول'), title: L('عن المنصة', 'About') }));
    expect(r.draftRev).toBe(2);
    expect(r).not.toHaveProperty('draft');
    expect(await apiErr(as(() => pages.saveDraft(p.id, 1, { draft: richDoc('متأخر') })))).toMatchObject({ status: 409, code: 'cms_stale_draft', details: { draftRev: 2 } });
    const got = await as(() => pages.get(p.id));
    expect(got).toMatchObject({ draftRev: 2, title: L('عن المنصة', 'About'), draftUpdatedBy: admin.id });
    expect((got.draft.sections[0]!.data as { body: L }).body.ar).toBe('نص أول');
    // never published: the columns follow the draft directly
    expect((await db.select().from(cmsPages).where(eq(cmsPages.id, p.id)))[0]!.title).toEqual(L('عن المنصة', 'About'));
  });

  it('keeps slugs unique and off the paths other routes answer; one home page', async (t) => {
    need(t);
    const a = await as(() => pages.create({ slug: 'demo', kind: 'landing', title: L('عرض', 'Demo') }));
    expect(await apiErr(as(() => pages.create({ slug: 'demo', kind: 'standard', title: L('نسخة', 'Copy') })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    expect(await apiErr(as(() => pages.saveDraft(a.id, a.draftRev, { draft: richDoc('x'), slug: 'about' })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    expect(await apiErr(as(() => pages.saveDraft(a.id, a.draftRev, { draft: richDoc('x'), slug: PAGE_SLUG.learn })))).toMatchObject({ status: 422, code: 'cms_slug_invalid' });
    expect(await apiErr(as(() => pages.create({ slug: PAGE_SLUG.course, kind: 'standard', title: L('س', 's') })))).toMatchObject({ code: 'cms_slug_invalid' });
    await as(() => pages.create({ slug: 'home', kind: 'home', title: L('الرئيسية', 'Home') }));
    expect(await apiErr(as(() => pages.create({ slug: 'home-2', kind: 'home', title: L('رئيسية أخرى', 'Another') })))).toMatchObject({ code: 'cms_slug_taken' });
    const list = await as(() => pages.list());
    expect(list[0]!.kind).toBe('home');
    expect(list.map((x) => x.slug)).toEqual(expect.arrayContaining(['about', 'demo']));
  });

  it('creates one system page of a kind even when two creates race', async (t) => {
    need(t);
    // another create of the same kind, mid-transaction (it holds the kind's lock and has inserted, not yet committed)
    const other = await cms.observer.connect();
    try {
      await other.query('begin');
      await other.query(`select pg_advisory_xact_lock(hashtext('cms_pages:system_404'))`);
      await other.query(`insert into cms_pages (slug, kind, title) values ('not-found', 'system_404', '{"ar":"غير موجودة","en":"Not found"}')`);
      const mine = apiErr(as(() => pages.create({ slug: 'not-found-2', kind: 'system_404', title: L('غير موجودة', 'Not found') })));
      await sleep(300);
      await other.query('commit');
      expect(await mine).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    } finally {
      other.release();
    }
    expect(await db.select().from(cmsPages).where(eq(cmsPages.kind, 'system_404'))).toHaveLength(1);
  });
});

describe('publish, epoch and purge', () => {
  it('publishes an immutable version, bumps the epoch and purges after the commit with the site key', async (t) => {
    need(t);
    const before = await epochNow();
    const { id, pub } = await createPublished('contact', 'contact', 'تواصل');
    expect(pub).toMatchObject({ versionNo: 1, publishAt: null, epoch: before + 1 });
    await expect.poll(() => site.seen.find((s) => s.epoch === pub.epoch)).toBeTruthy();
    const seen = site.seen.find((s) => s.epoch === pub.epoch)!;
    expect(seen).toMatchObject({ scope: 'platform', key: siteKeyFrom(TEST_SECRET_KEY) });
    expect(seen.committedEpoch).toBeGreaterThanOrEqual(pub.epoch!); // ecms-site can already read what it is told about
    const got = await as(() => pages.get(id));
    expect(got).toMatchObject({ status: 'published', publishState: 'published', publishedVersionNo: 1, publishAt: null });
    const [v] = await db.select().from(cmsPageVersions).where(eq(cmsPageVersions.pageId, id));
    expect(v).toMatchObject({ versionNo: 1, publishedBy: admin.id });
    expect(v!.doc.title).toEqual(L('صفحة تواصل', 'Page تواصل'));
    // versions are immutable
    await expect(db.update(cmsPageVersions).set({ note: 'x' }).where(eq(cmsPageVersions.id, v!.id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) } });
    // a draft change shows as «تعديلات غير منشورة»
    await as(() => pages.saveDraft(id, got.draftRev, { draft: richDoc('تواصل معنا') }));
    expect((await as(() => pages.get(id))).publishState).toBe('changed');
  });

  it('never purges after a rollback, and sends one purge per transaction (the highest epoch)', async (t) => {
    need(t);
    const n = site.seen.length;
    const before = await epochNow();
    await expect(as(() => runInPlatformTx(async (tx) => {
      await bumpSiteEpoch(tx);
      throw new Error('boom');
    }))).rejects.toThrow('boom');
    await sleep(300);
    expect(site.seen.length).toBe(n);
    expect(await epochNow()).toBe(before);

    const last = await as(() => runInPlatformTx(async (tx) => {
      await bumpSiteEpoch(tx);
      await bumpSiteEpoch(tx);
      return bumpSiteEpoch(tx);
    }));
    expect(last).toBe(before + 3);
    await expect.poll(() => site.seen.length).toBe(n + 1);
    await sleep(200);
    expect(site.seen.length).toBe(n + 1);
    expect(site.seen.at(-1)).toMatchObject({ epoch: before + 3, committedEpoch: before + 3 });
  });

  it('a failing purge is logged and never fails the publish', async (t) => {
    need(t);
    site.status = 500;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { pub } = await createPublished('p/offer', 'standard', 'عرض');
      expect(pub.epoch).toBeGreaterThan(0);
      await expect.poll(() => warn.mock.calls.length).toBe(1);
      expect(JSON.parse(String(warn.mock.calls[0]![0]))).toMatchObject({ msg: 'site purge failed', scope: 'platform', epoch: pub.epoch, err: 'status 500' });
    } finally {
      site.status = 204;
      warn.mockRestore();
    }
  });

  it('refuses incomplete content with every issue, writing nothing and purging nothing', async (t) => {
    need(t);
    const p = await as(() => pages.create({ slug: 'p/questions', kind: 'standard', title: L('أسئلة', '') }));
    const saved = await as(() => pages.saveDraft(p.id, p.draftRev, { draft: faqDoc() }));
    const n = site.seen.length;
    const e = await apiErr(as(() => pages.publish(p.id, { draftRev: saved.draftRev })));
    expect(e).toMatchObject({ status: 422, code: 'cms_publish_invalid' });
    expect(e.details['issues']).toEqual(expect.arrayContaining([
      { sectionId: null, path: 'title', lang: 'en', code: 'required' },
      { sectionId: 'faq001', path: 'items.0.q', lang: 'en', code: 'required' },
    ]));
    expect(await apiErr(as(() => pages.publish(p.id, { draftRev: saved.draftRev - 1 })))).toMatchObject({ code: 'cms_stale_draft' });
    await sleep(200);
    expect(site.seen.length).toBe(n);
    expect(await db.select().from(cmsPageVersions).where(eq(cmsPageVersions.pageId, p.id))).toEqual([]);
  });
});

describe('a live page', () => {
  it('keeps slug, title and languages with the draft until publish; a slug change rewrites the navigation', async (t) => {
    need(t);
    // a campaign page may drop English; the core marketing pages may not
    const { id } = await createPublished('pricing', 'landing', 'الأسعار');
    // the navigation links to the page by id and by path, in both languages
    const nav = {
      items: [{ label: L('الأسعار', 'Pricing'), href: '/pricing', pageId: id }, { label: L('Pricing', 'Pricing'), href: '/en/pricing#plans' }],
      cta: null,
    };
    const g = await as(() => globals.save('nav', 0, nav));
    await as(() => globals.publish('nav', g.draftRev));

    const cur = await as(() => pages.get(id));
    await as(() => pages.saveDraft(id, cur.draftRev, { draft: cur.draft, slug: 'p/plans', title: L('الباقات', 'Plans'), langs: ['ar'] }));
    const pending = await as(() => pages.get(id));
    expect(pending).toMatchObject({ slug: 'p/plans', title: L('الباقات', 'Plans'), langs: ['ar'], publishState: 'changed' });
    // what the site server reads has not moved
    const [col] = await db.select().from(cmsPages).where(eq(cmsPages.id, id));
    expect(col).toMatchObject({ slug: PAGE_SLUG.pricing, title: L('صفحة الأسعار', 'Page الأسعار'), langs: ['ar', 'en'] });
    expect((await as(() => pages.list())).find((x) => x.id === id)).toMatchObject({ slug: 'p/plans', publishState: 'changed' });
    // nobody else may take the pending slug
    expect(await apiErr(as(() => pages.create({ slug: 'p/plans', kind: 'standard', title: L('ب', 'b') })))).toMatchObject({ code: 'cms_slug_taken' });

    const pub = await as(() => pages.publish(id, { draftRev: pending.draftRev }));
    expect(pub.versionNo).toBe(2);
    const [after] = await db.select().from(cmsPages).where(eq(cmsPages.id, id));
    expect(after).toMatchObject({ slug: 'p/plans', title: L('الباقات', 'Plans'), langs: ['ar'] });
    expect(jsonbHasMeta(after!.draft)).toBe(false);
    expect((await as(() => pages.get(id))).publishState).toBe('published');
    const navNow = await as(() => globals.get('nav'));
    expect((navNow.published as typeof nav).items.map((i) => i.href)).toEqual(['/p/plans', '/en/p/plans#plans']);
    expect((navNow.draft as typeof nav).items.map((i) => i.href)).toEqual(['/p/plans', '/en/p/plans#plans']);

    // the old address is free again; a contact page must offer English
    const priced = await createPublished('pricing', 'contact', 'أسعار جديدة');
    const p2 = await as(() => pages.get(priced.id));
    const arOnly = await as(() => pages.saveDraft(priced.id, p2.draftRev, { draft: p2.draft, langs: ['ar'] }));
    expect(await apiErr(as(() => pages.publish(priced.id, { draftRev: arOnly.draftRev })))).toMatchObject({
      status: 422, code: 'cms_publish_invalid', details: { issues: [{ sectionId: null, path: 'langs', lang: 'en', code: 'required' }] },
    });
  });
});

const jsonbHasMeta = (d: unknown): boolean => !!d && typeof d === 'object' && '_meta' in d;

describe('versions', () => {
  it('keeps the last 30 and restores one into the draft', async (t) => {
    need(t);
    const p = await as(() => pages.create({ slug: 'p/history', kind: 'standard', title: L('السجل', 'History') }));
    let rev = p.draftRev;
    for (let i = 1; i <= 32; i++) {
      rev = (await as(() => pages.saveDraft(p.id, rev, { draft: richDoc(`نسخة ${i}`) }))).draftRev;
      await as(() => pages.publish(p.id, { draftRev: rev, note: `v${i}` }));
    }
    const versions = await as(() => pages.versions(p.id));
    expect(versions).toHaveLength(30);
    expect(versions[0]).toMatchObject({ versionNo: 32, note: 'v32', publishedBy: admin.id, publishedByName: admin.email });
    expect(versions.at(-1)!.versionNo).toBe(3);
    expect(await apiErr(as(() => pages.restore(p.id, 2, null)))).toMatchObject({ status: 404, code: 'cms_not_found' });
    expect(await apiErr(as(() => pages.restore(p.id, 5, rev - 1)))).toMatchObject({ code: 'cms_stale_draft' });
    const restored = await as(() => pages.restore(p.id, 5, rev));
    expect(restored.draftRev).toBe(rev + 1);
    expect((restored.draft.sections[0]!.data as { body: L }).body.ar).toBe('نسخة 5');
    expect(restored.publishState).toBe('changed');
    // the live version did not move
    const [row] = await db.select({ v: cmsPageVersions.versionNo }).from(cmsPages)
      .innerJoin(cmsPageVersions, eq(cmsPageVersions.id, cmsPages.publishedVersionId)).where(eq(cmsPages.id, p.id));
    expect(row!.v).toBe(32);
    const count = await db.execute(sql`select count(*)::int as n from cms_page_versions where page_id = ${p.id}`);
    expect((count.rows[0] as { n: number }).n).toBe(30);
  });
});
