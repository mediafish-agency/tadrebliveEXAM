/**
 * CatalogService's Odoo cache (03 D4, 05 §7): 60 s fresh, one call for parallel readers, stale up to 24 h, then 502.
 * The public category tree (S6, publicCategories): D1, D3 and hidden categories, as /learn builds it from Moodle.
 */
import './test-env.js';
import { describe, expect, it } from 'vitest';
import { CatalogService, fromPrice, publicCategories, type OdooCategory, type OdooCourse } from '../src/catalog/catalog.service.js';
import { OdooTransportError, type OdooClient } from '../src/odoo/odoo-client.js';

const price = (total: number) => ({ online_amount: total, tax_amount: 0, total_amount: total, currency_symbol: 'ج.م', currency_code: 'EGP', group_id: false as const, group_name: '' });
const course = (id: number, totals: number[] = [100]): OdooCourse => ({ moodle_id: id, name: `C${id}`, category: 'Cat', visible: true, prices: totals.map(price) });
/** A category at `path` ('/1/2': 2 under 1), as get_web_catalog sends it. */
const cat = (path: string, sortorder: number): OdooCategory => {
  const ids = path.split('/').filter(Boolean).map(Number);
  return { moodle_id: ids.at(-1)!, parent: ids.at(-2) ?? 0, path, sortorder, name: `K${ids.at(-1)}`, description: '' };
};
/** The shown courses (published, visible), in the admin's order: [slug, category_id, sortorder]. */
const shown = (...xs: [string, number?, number?][]) => xs.map(([slug, category_id, sortorder], i) => ({ slug, course: { ...course(i + 1), category_id, sortorder } }));
const tree = (r: ReturnType<typeof publicCategories>) => r.map((k) => [k.id, k.parent, k.courses]);

function setup() {
  let clock = 1_000_000;
  let calls = 0;
  let next: () => Promise<unknown> = async () => ({ ok: true, data: { courses: [course(1)], truncated: false } });
  const odoo = { call: () => (calls++, next()) } as unknown as OdooClient;
  const svc = new CatalogService(odoo);
  svc.now = () => clock;
  return {
    svc,
    calls: () => calls,
    tick: (ms: number) => (clock += ms),
    answer: (fn: () => Promise<unknown>) => (next = fn),
  };
}

describe('catalog cache', () => {
  it('asks Odoo once per 60 s and once for parallel readers; maxAge 0 always asks', async () => {
    const t = setup();
    await Promise.all([t.svc.odooCatalog('ar'), t.svc.odooCatalog('ar')]);
    expect(t.calls()).toBe(1);
    t.tick(59_000);
    await t.svc.odooCatalog('ar');
    expect(t.calls()).toBe(1);
    await t.svc.odooCatalog('en');
    expect(t.calls()).toBe(2);
    t.tick(2_000);
    await t.svc.odooCatalog('ar');
    expect(t.calls()).toBe(3);
    await t.svc.odooCatalog('ar', 0);
    expect(t.calls()).toBe(4);
  });

  it('serves the last answer for 24 h while Odoo fails, then 502 (503 when in doubt)', async () => {
    const t = setup();
    await t.svc.odooCatalog('ar');
    t.answer(async () => ({ ok: false, code: 500, errorKey: 'x' }));
    t.tick(3_600_000);
    expect(await t.svc.odooCatalog('ar')).toMatchObject({ stale: true, courses: [{ moodle_id: 1 }] });
    t.tick(24 * 3_600_000);
    await expect(t.svc.odooCatalog('ar')).rejects.toMatchObject({ status: 502 });
    t.answer(async () => { throw new OdooTransportError('timeout', 'get_web_catalog', true); });
    await expect(t.svc.odooCatalog('ar')).rejects.toMatchObject({ status: 503 });
  });

  it('drops a malformed course and keeps the others; "from" is the lowest total', async () => {
    const t = setup();
    t.answer(async () => ({ ok: true, data: { courses: [{ moodle_id: 'x' }, course(2, [300, 150, 200])], truncated: true } }));
    const r = await t.svc.odooCatalog('ar');
    expect(r.courses.map((c) => c.moodle_id)).toEqual([2]);
    expect(r.categories).toEqual([]); // an Odoo without S6
    expect(r.truncated).toBe(true);
    expect(fromPrice(r.courses[0]!)).toEqual({ amount: 150, currency_symbol: 'ج.م', currency_code: 'EGP' });
    expect(fromPrice(course(3, []))).toBeNull();
  });
});

describe('public category tree (S6)', () => {
  const cats = [cat('/1', 10000), cat('/1/2', 10001), cat('/1/2/5', 10002), cat('/1/3', 10003), cat('/4', 20000)];

  it('D1: only the branches down to a shown course, every ancestor of a deep one; each category lists its direct courses only', () => {
    expect(tree(publicCategories(cats, shown(['deep', 5], ['top', 4])))).toEqual([[1, 0, []], [2, 1, []], [5, 2, ['deep']], [4, 0, ['top']]]);
    expect(tree(publicCategories(cats, shown(['mid', 2], ['deep', 5])))).toEqual([[1, 0, []], [2, 1, ['mid']], [5, 2, ['deep']]]);
  });

  it('D3: categories by numeric sortorder (not strcmp), ties by id, unsynced (0) last; courses by sortorder, ties in the admin order', () => {
    const order = [cat('/9', 100000), cat('/8', 20000), cat('/7', 0), cat('/6', 20000)];
    expect(publicCategories(order, shown(['a', 9], ['b', 8], ['c', 7], ['d', 6])).map((k) => k.id)).toEqual([6, 8, 9, 7]);
    const courses = publicCategories([cat('/1', 1)], shown(['a', 1, 30], ['b', 1, 10], ['c', 1, 0], ['d', 1], ['e', 1, 10], ['f', 1, 20]));
    expect(courses[0]!.courses).toEqual(['b', 'e', 'f', 'a', 'c', 'd']);
  });

  it('a course under a category Odoo left out (hidden in Moodle, or archived) is in no category, and adds no branch', () => {
    // 2 is hidden: its courses and those of 5 (under it) are in no category, even if Odoo still sent 5
    const hidden = cats.filter((k) => k.moodle_id !== 2);
    expect(tree(publicCategories(hidden, shown(['deep', 5], ['mid', 2], ['top', 4])))).toEqual([[4, 0, ['top']]]);
    expect(publicCategories(cats, shown(['none', 0], ['gone', 99]))).toEqual([]);
  });

  it('an Odoo without S6 (no category ids, or no categories) gives no tree; names and descriptions pass, the description bounded', () => {
    expect(publicCategories(cats, shown(['old']))).toEqual([]);
    expect(publicCategories([], shown(['a', 1]))).toEqual([]);
    const [k] = publicCategories([{ ...cat('/1', 1), name: 'Science & Maths', description: 'x'.repeat(3000) }], shown(['a', 1]));
    expect(k).toEqual({ id: 1, parent: 0, name: 'Science & Maths', description: 'x'.repeat(2000), courses: ['a'] });
  });

  it('hostile paths: a chain counts only when each crumb sits at exactly its prefix; parent comes from the path, never Odoo', () => {
    // 9 and 5 each claim the other above them: no cycle, both courses in no category
    expect(publicCategories([cat('/5/9', 1), cat('/9/5', 2)], shown(['a', 9], ['b', 5]))).toEqual([]);
    // a category its own crumb ('/3/3'), or a leaf whose path ends at another: in no category; the consistent course still is
    const odd = [cat('/1', 1), cat('/1/2', 2), cat('/3/3', 3), { ...cat('/1/2', 4), moodle_id: 6 }];
    expect(tree(publicCategories(odd, shown(['a', 3], ['b', 6], ['c', 2])))).toEqual([[1, 0, []], [2, 1, ['c']]]);
    // a self-parent, or a parent the path disagrees with, is ignored; a repeated category is listed once
    expect(tree(publicCategories([{ ...cat('/1', 1), parent: 1 }, { ...cat('/1/2', 2), parent: 7 }], shown(['a', 2])))).toEqual([[1, 0, []], [2, 1, ['a']]]);
    expect(publicCategories([cat('/1', 1), cat('/1', 1)], shown(['a', 1]))).toHaveLength(1);
  });

  it('odooCatalog keeps the categories fresh, stale and in flight; drops a malformed one; none without the key', async () => {
    const t = setup();
    const good = { moodle_id: 1, parent: 0, depth: 1, path: '/1', sortorder: 10000, name: 'K1', description: '' };
    t.answer(async () => ({ ok: true, data: { courses: [course(1)], categories: [good, { ...good, moodle_id: 0 }, { ...good, moodle_id: 2, path: '/01' }, { moodle_id: 3 }], truncated: false } }));
    const [a, b] = await Promise.all([t.svc.odooCatalog('ar'), t.svc.odooCatalog('ar')]);
    expect(t.calls()).toBe(1);
    expect(a.categories).toEqual([{ moodle_id: 1, parent: 0, path: '/1', sortorder: 10000, name: 'K1', description: '' }]);
    expect(b.categories).toEqual(a.categories);
    expect((await t.svc.odooCatalog('ar')).categories).toEqual(a.categories);
    t.answer(async () => ({ ok: false, code: 500 }));
    t.tick(61_000);
    expect(await t.svc.odooCatalog('ar')).toMatchObject({ stale: true, categories: a.categories });
    t.answer(async () => ({ ok: true, data: { courses: [course(1)], categories: 'nope' } }));
    t.tick(61_000);
    expect((await t.svc.odooCatalog('ar')).categories).toEqual([]);
  });
});
