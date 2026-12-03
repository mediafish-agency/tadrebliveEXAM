/**
 * The first content (src/cms/first-content.ts), on a throw-away database: the seed adds every page and global as a
 * draft, each one then passes the real publish check in Arabic and English (pages first, then the header, footer and
 * SEO defaults that link to them), and a second seed changes nothing.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { FIRST_GLOBALS, FIRST_PAGES, seedFirstContent } from '../../src/cms/first-content.js';
import { GlobalsService } from '../../src/cms/globals.service.js';
import { PagesService } from '../../src/cms/pages.service.js';
import { setPurgeTargetForTests } from '../../src/cms/site-purge.js';
import { cmsPages } from '../../src/db/schema.js';
import { MediaService } from '../../src/media/media.service.js';
import { asAdmin, mkAdmin, openCmsDb, type TestAdmin } from './fixtures.js';

const cms = await openCmsDb();
const need = (t: TestContext) => { if (!cms.up) t.skip(); };
let admin: TestAdmin;

beforeAll(async () => {
  setPurgeTargetForTests(null);
  if (cms.up) admin = await mkAdmin(cms.db);
});
afterAll(async () => {
  setPurgeTargetForTests(undefined);
  await cms.end();
});

describe('first content', () => {
  it('seeds drafts that publish as they are, and a second seed keeps everything', async (t) => {
    need(t);
    const first = await seedFirstContent(cms.db);
    expect(first.kept).toEqual([]);
    expect(first.added).toHaveLength(FIRST_PAGES.length + Object.keys(FIRST_GLOBALS).length);

    const pages = new PagesService(new MediaService());
    for (const p of FIRST_PAGES) {
      const [row] = await cms.db.select({ id: cmsPages.id, status: cmsPages.status }).from(cmsPages).where(eq(cmsPages.slug, p.slug));
      expect(row?.status, p.slug).toBe('draft');
      // the refusal's issues in the failure message: which text or link of which page
      await asAdmin(admin, () => pages.publish(row!.id, { draftRev: 1 }))
        .catch((e: { getResponse?: () => unknown }) => { throw new Error(`${p.slug}: ${JSON.stringify(e.getResponse?.() ?? e)}`); });
    }
    const globals = new GlobalsService();
    for (const key of ['nav', 'footer', 'seo_defaults'] as const) {
      await asAdmin(admin, () => globals.publish(key, 1));
      expect(await globals.published(key), key).toEqual(FIRST_GLOBALS[key]);
    }

    const again = await seedFirstContent(cms.db);
    expect(again.added).toEqual([]);
    expect(again.kept).toEqual(first.added);
  });
});
