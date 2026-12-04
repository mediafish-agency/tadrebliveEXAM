/**
 * The course offer over HTTP (03 D4) against a fake Odoo and the local Postgres: only courses an admin chose AND
 * published AND Odoo still sells reach the public catalog; the admin routes need an admin, refuse the public origin,
 * refuse a course Odoo does not sell, keep slugs unique, reorder only the whole set, and are audited. A CMS course page
 * previews under its course's header (title, price from Odoo). The public catalog carries those courses' category tree
 * (S6).
 * Skipped when the database is not running.
 */
import { createServer, type Server } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { cmsRevTag, emptyPageDoc, newSection } from '@exam/shared';
import { totpCode } from '../src/admin/totp.js';

type Body = Record<string, unknown> & { code?: string };
const ADMIN = 'https://admin.exam.test';
const PUBLIC = 'https://exam.test';
// ids no other run or test file uses (the database is shared)
const A = randomInt(1e8, 2e9), B = A + 1, C = A + 2;
const price = (total: number) => ({ online_amount: total, tax_amount: 0, total_amount: total, currency_symbol: 'ج.م', currency_code: 'EGP', group_id: 4, group_name: 'G' });
let offered = [
  { moodle_id: A, name: 'Physics', category: 'Science', visible: true, prices: [price(300), price(250)] },
  { moodle_id: B, name: 'Chemistry', category: 'Science', visible: true, prices: [price(100)] },
];
/** get_web_catalog's `categories` (S6); undefined: an Odoo without them */
let categories: unknown[] | undefined;
let odooUp = true;
const langs: unknown[] = [];

const upstream: Server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const { callname, data } = JSON.parse(raw).params as { callname: string; data: Body };
    if (callname !== 'get_web_catalog' || !odooUp) return res.writeHead(502).end();
    langs.push(data['lang']);
    res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', result: { code: 200, status: 'success', data: { courses: offered, categories, truncated: false } } }));
  });
});

let app: INestApplication;
let base = '';
let dbUp = false;
let clock = Date.now();
let accounts: typeof import('../src/admin/accounts.js');
let audited: (action: string) => Promise<number>;
let catalogService: { now: () => number; offeredIds(): Promise<number[]> };

beforeAll(async () => {
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  process.env.ODOO_URL = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  const { dbReachable } = await import('./test-env.js');
  dbUp = await dbReachable();
  if (!dbUp) return;
  accounts = await import('../src/admin/accounts.js');
  const { database } = await import('../src/db/db.js');
  const { adminAudit } = await import('../src/db/schema.js');
  const { and, eq, sql } = await import('drizzle-orm');
  audited = async (action) =>
    (await database().db.select().from(adminAudit).where(and(eq(adminAudit.action, action), sql`${adminAudit.detail} @> ${JSON.stringify({ moodle_id: A })}::jsonb`))).length;
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('../src/app.module.js');
  const { configureApp } = await import('../src/core/http/app-setup.js');
  const { CatalogService } = await import('../src/catalog/catalog.service.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  catalogService = mod.get(CatalogService);
  catalogService.now = () => clock;
  app = configureApp(mod.createNestApplication());
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  await new Promise((r) => upstream.close(r));
});

/** A browser on `origin`: keeps its cookie, sends the CSRF header and Origin on writes. */
function browser(origin = ADMIN) {
  let cookie = '';
  const go = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(method !== 'GET' ? { 'content-type': 'application/json', 'x-exam': '1', origin } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.getSetCookie().at(-1);
    if (set !== undefined) cookie = set.split(';')[0]!;
    const t = await r.text();
    return { status: r.status, json: (t ? JSON.parse(t) : null) as Body };
  };
  return { get: (p: string) => go('GET', p), put: (p: string, b: unknown, h?: Record<string, string>) => go('PUT', p, b, h), del: (p: string) => go('DELETE', p), post: (p: string, b: unknown) => go('POST', p, b) };
}

async function admin() {
  const c = await accounts.issueCredentials(`cat-${randomBytes(4).toString('hex')}@exam.test`, 'create');
  const b = browser();
  expect((await b.post('/api/admin/auth/login', { email: c.email, password: c.password, code: totpCode(c.totpSecret) })).status).toBe(200);
  return b;
}

const slug = (s: string) => `${s}-${A}`;
const choice = (s: string, published: boolean, title = { ar: '', en: '' }) => ({ published, slug: slug(s), title, summary: { ar: 'ملخص', en: 'Summary' } });
const mine = (list: { moodle_id: number }[]) => list.filter((c) => [A, B, C].includes(c.moodle_id));

describe('course offer', () => {
  it('shows only chosen, published courses that Odoo sells, in the admin order', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const pub = browser(PUBLIC);
    expect((await pub.get('/api/admin/courses')).status).toBe(401);
    const b = await admin();

    const list = await b.get('/api/admin/courses?lang=en');
    expect(list.status).toBe(200);
    expect(mine(list.json['available'] as { moodle_id: number }[])).toHaveLength(2);
    expect(langs.at(-1)).toBe('en_US');

    expect((await b.put(`/api/admin/courses/${C}`, choice('c', true))).json.code).toBe('course_not_offered');
    expect((await b.put(`/api/admin/courses/${A}`, choice('a', true, { ar: 'فيزياء', en: '' }))).status).toBe(200);
    expect((await b.put(`/api/admin/courses/${B}`, choice('b', false))).status).toBe(200);
    // the student area's set (S1): chosen and published, from the database alone
    expect((await catalogService.offeredIds()).filter((id) => [A, B, C].includes(id))).toEqual([A]);

    let shown = mine((await pub.get('/api/catalog?lang=ar')).json['courses'] as { moodle_id: number }[]);
    expect(shown).toEqual([{ moodle_id: A, slug: slug('a'), title: 'فيزياء', summary: 'ملخص', category: 'Science', category_id: null, from: { amount: 250, currency_symbol: 'ج.م', currency_code: 'EGP' } }]);
    clock += 61_000; // the public catalog is cached 60 s; the admin list never is
    expect(mine((await pub.get('/api/catalog?lang=en')).json['courses'] as { moodle_id: number }[])[0]).toMatchObject({ title: 'Physics', summary: 'Summary' });

    expect((await b.put(`/api/admin/courses/${B}`, choice('b', true))).status).toBe(200);
    const chosen = ((await b.get('/api/admin/courses')).json['chosen'] as { moodle_id: number }[]).map((c) => c.moodle_id);
    const order = [...chosen.filter((id) => id !== B && id !== A), B, A];
    expect((await b.put('/api/admin/course-order', { ids: order.slice(1) })).json.code).toBe('order_mismatch');
    expect((await b.put('/api/admin/course-order', { ids: order })).status).toBe(200);
    shown = mine((await pub.get('/api/catalog')).json['courses'] as { moodle_id: number }[]);
    expect(shown.map((c) => c.moodle_id)).toEqual([B, A]);

    // Odoo stops selling A: it leaves the site, the admin sees it flagged and can still change it
    offered = offered.filter((c) => c.moodle_id !== A);
    clock += 61_000;
    expect(mine((await pub.get('/api/catalog')).json['courses'] as { moodle_id: number }[]).map((c) => c.moodle_id)).toEqual([B]);
    // the student area keeps it: its set comes from the database alone (S1)
    expect((await catalogService.offeredIds()).filter((id) => [A, B, C].includes(id)).sort()).toEqual([A, B].sort());
    const flagged = (await b.get('/api/admin/courses')).json['chosen'] as { moodle_id: number; missing: boolean }[];
    expect(flagged.find((c) => c.moodle_id === A)?.missing).toBe(true);
    expect((await b.put(`/api/admin/courses/${A}`, choice('a', false))).status).toBe(200);

    expect((await b.del(`/api/admin/courses/${A}`)).status).toBe(200);
    expect((await b.del(`/api/admin/courses/${A}`)).json.code).toBe('not_found');
    expect([await audited('course_saved'), await audited('course_removed')]).toEqual([2, 1]);
  });

  it('keeps slugs unique, validates the body and refuses the public origin', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await admin();
    offered = [...offered, { moodle_id: C, name: 'Biology', category: 'Science', visible: true, prices: [] }];
    expect((await b.put(`/api/admin/courses/${C}`, choice('b', true))).json.code).toBe('slug_taken');
    expect((await b.put(`/api/admin/courses/${C}`, { ...choice('c', true), slug: 'Not A Slug' })).json.code).toBe('validation');
    expect((await b.put(`/api/admin/courses/${C}`, { ...choice('c', true), extra: 1 })).json.code).toBe('validation');
    expect((await b.put('/api/admin/courses/abc', choice('c', true))).json.code).toBe('validation');
    expect((await browser(PUBLIC).put(`/api/admin/courses/${C}`, choice('c', true))).json.code).toBe('bad_origin');
    const ok = await b.put(`/api/admin/courses/${C}`, choice('c', true));
    expect(ok.json).toMatchObject({ moodle_id: C, slug: slug('c'), published: true });
    // no price line: listed without a "from" price
    clock += 61_000;
    expect(mine((await browser(PUBLIC).get('/api/catalog')).json['courses'] as { moodle_id: number }[]).find((c) => c.moodle_id === C)).toMatchObject({ from: null });
    // hidden in Moodle: off the site (D12)
    offered = offered.map((c) => (c.moodle_id === C ? { ...c, visible: false } : c));
    clock += 61_000;
    expect(mine((await browser(PUBLIC).get('/api/catalog')).json['courses'] as { moodle_id: number }[]).find((c) => c.moodle_id === C)).toBeUndefined();
    await b.del(`/api/admin/courses/${B}`);
    await b.del(`/api/admin/courses/${C}`);
  });

  it('serves the last catalog while Odoo is down, for 24 h at most', async (ctx) => {
    if (!dbUp) return ctx.skip();
    clock += 61_000;
    expect((await browser(PUBLIC).get('/api/catalog')).status).toBe(200);
    odooUp = false;
    clock += 61_000;
    expect((await browser(PUBLIC).get('/api/catalog')).status).toBe(200);
    clock += 24 * 3_600_000;
    expect((await browser(PUBLIC).get('/api/catalog')).json.code).toBe('upstream_unavailable');
    odooUp = true;
  });

  it('previews a CMS course page under its course\'s header (one whose course is not on the site as a plain page), and the courses block with the catalog', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await admin();
    clock += 61_000;
    expect((await b.put(`/api/admin/courses/${B}`, choice('b', true))).status).toBe(200);
    const create = async (pageSlug: string, kind: string) => (await b.post('/api/admin/cms/pages', { slug: pageSlug, kind, title: { ar: 'صفحة', en: 'Page' } })).json['id'];
    const preview = async (id: unknown) => {
      const tok = await b.post(`/api/admin/cms/pages/${id}/preview-token`, {});
      const r = await fetch(`${base}${tok.json['url']}`);
      expect(r.status).toBe(200);
      return r.text();
    };
    const html = await preview(await create(`courses/${slug('b')}`, 'course'));
    expect(html).toContain('<h1 id="page-title">Chemistry</h1>');
    expect(html).toContain('class="course-price">يبدأ من');
    expect(html).toContain('"@type":"Offer"');
    expect(await preview(await create(`courses/gone-${A}`, 'course'))).not.toContain('course-hero');

    const list = await create(`list-${A}`, 'standard');
    const draft = { ...emptyPageDoc(), sections: [newSection('courses', 'courses01')] };
    expect((await b.put(`/api/admin/cms/pages/${list}/draft`, { draft }, { 'if-match': cmsRevTag(1) })).status).toBe(200);
    expect(await preview(list)).toContain(`<h3><a href="/courses/${slug('b')}">Chemistry</a></h3>`);
    expect((await b.post('/api/admin/cms/pages', { slug: `courses/${slug('b')}/x`, kind: 'course', title: { ar: 'س', en: 'x' } })).json.code).toBe('cms_slug_invalid');
    await b.del(`/api/admin/courses/${B}`);
  });

  it('the public catalog lists the D1 category tree of the published courses, in Moodle\'s order (S6)', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await admin();
    const D = A + 3;
    const before = offered;
    const course = (moodle_id: number, name: string, category_id: number, sortorder?: number) =>
      ({ moodle_id, name, category: 'Leaf', visible: true, prices: [], category_id, sortorder });
    // C is not published; D sits under a category Moodle hides, so Odoo gives it none (category_id 0)
    offered = [course(A, 'Physics', 2, 20002), course(B, 'Chemistry', 2, 20001), course(C, 'Biology', 3), course(D, 'Secret', 0)];
    const cat = (moodle_id: number, parent: number, path: string, sortorder: number, name: string, description = '') =>
      ({ moodle_id, parent, depth: path.split('/').length - 1, path, sortorder, name, description });
    categories = [cat(4, 0, '/4', 100000, 'IGCSE'), cat(1, 0, '/1', 10000, 'Science & Maths', 'Every science subject'), cat(2, 1, '/1/2', 20000, 'Grade 12'), cat(3, 1, '/1/3', 30000, 'Grade 11')];
    try {
      for (const [id, s, published] of [[A, 'a', true], [B, 'b', true], [C, 'c', false], [D, 'd', true]] as const) {
        expect((await b.put(`/api/admin/courses/${id}`, choice(s, published))).status).toBe(200);
      }
      clock += 61_000;
      const r = (await browser(PUBLIC).get('/api/catalog?lang=en')).json;
      expect(r['categories']).toEqual([
        { id: 1, parent: 0, name: 'Science & Maths', description: 'Every science subject', courses: [] },
        { id: 2, parent: 1, name: 'Grade 12', description: '', courses: [slug('b'), slug('a')] },
      ]);
      // the courses keep the admin's order; the category is the tree's, none outside it
      expect((r['courses'] as { moodle_id: number }[]).filter((c) => [A, B, C, D].includes(c.moodle_id))).toMatchObject([
        { moodle_id: A, category: 'Grade 12', category_id: 2 }, { moodle_id: B, category: 'Grade 12', category_id: 2 }, { moodle_id: D, category: '', category_id: null },
      ]);
      categories = undefined;
      clock += 61_000;
      expect((await browser(PUBLIC).get('/api/catalog?lang=en')).json['categories']).toEqual([]);
    } finally {
      offered = before;
      categories = undefined;
      for (const id of [A, B, C, D]) await b.del(`/api/admin/courses/${id}`);
    }
  });
});
