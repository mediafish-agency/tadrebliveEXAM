/** CatalogService's Odoo cache (03 D4, 05 §7): 60 s fresh, one call for parallel readers, stale up to 24 h, then 502. */
import './test-env.js';
import { describe, expect, it } from 'vitest';
import { CatalogService, fromPrice, type OdooCourse } from '../src/catalog/catalog.service.js';
import { OdooTransportError, type OdooClient } from '../src/odoo/odoo-client.js';

const price = (total: number) => ({ online_amount: total, tax_amount: 0, total_amount: total, currency_symbol: 'ج.م', currency_code: 'EGP', group_id: false as const, group_name: '' });
const course = (id: number, totals: number[] = [100]): OdooCourse => ({ moodle_id: id, name: `C${id}`, category: 'Cat', visible: true, prices: totals.map(price) });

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
    expect(r.truncated).toBe(true);
    expect(fromPrice(r.courses[0]!)).toEqual({ amount: 150, currency_symbol: 'ج.م', currency_code: 'EGP' });
    expect(fromPrice(course(3, []))).toBeNull();
  });
});
