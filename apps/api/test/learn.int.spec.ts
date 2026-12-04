/**
 * The student area's catalog by Moodle category (S1) over HTTP, against fake Odoo and Moodle servers: the app's calls
 * with the session's token; only the chosen courses and the branches that hold one (D1); Moodle's order; price rows
 * from Odoo for the session's moodle_user_id, in chunks of 200, and none (still 200) when Odoo fails; 404 for any other
 * category; a chosen course deleted in Moodle costs only itself; invalidtoken ends the session. The course page (S3):
 * the app's summary calls, best effort where the app ignores errors, the pricing cards from get_course_subscription_info. The chosen set is stubbed (CatalogService.offeredIds is tested in
 * catalog.int.spec): other files change web_course in parallel. Skipped when the database is not running.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';

type Body = Record<string, unknown>;
const MOODLE_PW = 'mpw-' + 'k'.repeat(16);
const CREDS = { moodle_username: '1000123', moodle_password: MOODLE_PW, moodle_url: 'x', lms_account_id: 9 };

const cat = (id: number, parent: number, path: string, sortorder: number, description = '') =>
  ({ id, name: `Cat ${id}`, description, descriptionformat: 1, parent, sortorder, coursecount: 99, depth: path.split('/').length - 1, path });
/** the tree as Moodle gives it to the student (a hidden category is never in it) */
const TREE = [
  cat(10, 0, '/10', 30000),
  cat(11, 10, '/10/11', 30001),
  cat(20, 0, '/20', 10000),
  cat(30, 0, '/30', 20000, '<p><img class="c" src="https://m.test/webservice/pluginfile.php/7/coursecat/description/0/cover.png?a=1&amp;b=2"> Hi</p>'),
  cat(31, 30, '/30/31', 20001),
  cat(40, 0, '/40', 40000),
];
const course = (id: number, categoryid: number, sortorder?: number) => ({
  id, fullname: `Course ${id}`, displayname: `Course ${id}`, shortname: `C${id}`, categoryid, categoryname: `Cat ${categoryid}`,
  ...(sortorder === undefined ? {} : { sortorder }), summary: 'x',
  // Moodle 5 always gives courseimage: the first overview image, else its generated pattern
  courseimage: `https://m.test/webservice/pluginfile.php/1/course/overviewfiles/0/o${id}.jpg`,
  overviewfiles: [{ filename: 'o.jpg', fileurl: `https://m.test/webservice/pluginfile.php/1/course/overviewfiles/0/o${id}.jpg` }],
  contacts: [{ id: 5, fullname: 'T. Teacher' }],
});
const BULK = Array.from({ length: 201 }, (_, i) => course(1000 + i, 40, i));
/**
 * what Moodle shows the student: 105 is hidden (never returned), 106 sits in category 20 but is not chosen, 107 was
 * deleted. Only a course the student may enter has its startdate (MDL course/externallib.php get_courses_by_field).
 */
const COURSES = [
  { ...course(101, 11, 5), courseimage: 'data:image/svg+xml;base64,AAAA' }, // Moodle 4.1's embedded pattern: the app ignores it
  {
    ...course(102, 30, 2),
    summary: '<p>About <img src="https://m.test/webservice/pluginfile.php/1/course/summary/s.png"></p>',
    contacts: [{ id: 5, fullname: 'T. Teacher' }, { id: 6, fullname: 'Other Teacher' }],
    customfields: [{ type: 'text', value: 'Arabic', valueraw: 'Arabic', name: 'Language', shortname: 'lang' }, { type: 'text', value: '', valueraw: '', name: 'Empty', shortname: 'empty' }],
    enrollmentmethods: ['manual'],
  },
  { ...course(103, 30), courseimage: 'https://m.test/pluginfile.php/1/course/generated/course.svg', overviewfiles: [], enrollmentmethods: ['self', 'fee'] },
  { ...course(104, 30, 1), startdate: 1_700_000_000 },
  course(106, 20, 1),
  ...BULK,
];
const EXISTING = new Set([...COURSES.map((c) => c.id), 105]);
let offered = [101, 102, 103, 104, 105, ...BULK.map((c) => c.id)];

const ws: { fn: string; form: URLSearchParams }[] = [];
const odoo: Body[] = [];
let tokenRevoked = false;
let odooMode: 'up' | 'down' | 'refuse' | 'odd' = 'up';
let coursesRefused = false;
/** the course page's best-effort Moodle calls fail */
let extrasFail = false;
/** core_enrol_get_course_enrolment_methods per course (MDL enrol/externallib.php get_course_enrolment_methods) */
let methods: Record<number, { id?: number; type: string; status: unknown }[]> = {};
/** enrol_self_get_instance_info by instance: Moodle sends enrolpassword only when a key is set (MDL enrol/self/externallib.php) */
let selfInfo: Record<number, { enrolpassword?: string } | 'refused'> = {};
const PRICE = { online_amount: 100, tax_amount: 14, total_amount: 114, currency_symbol: 'ج.م', currency_code: 'EGP', group_id: 4, group_name: 'Sat' };

/** get_course_subscription_info as Odoo answers it (mf_course_subscription_call_handler.py _cs_build_response) */
const SUB = {
  enable_online_subscriptions: true, can_subscribe_online: true, show_price: false, price: null, available_prices: [PRICE],
  show_fees_collection: true,
  fees_collection_prices: [{ group_id: 4, group_name: 'Sat', amount: 50, tax_amount: 7, total_amount: 57, currency_symbol: 'ج.م', currency_code: 'EGP' }],
  show_course_bundles: true,
  course_bundles: [{
    id: 3, name: 'Grade 12', teacher_name: '', total_courses: 2, course_names: ['Course 102', 'Course 103'], amount_total: 500, vat_amount: 70,
    price_in_vat_amount: 570, discount_amount_total: 400, discount_vat_amount: 56, discount_price_in_vat_amount: 456, discount_amount: 114,
    currency_symbol: 'ج.م', currency_code: 'EGP',
  }],
  message: 'Online subscription is available. You can also pay the fees collection at the centre.', message_key: 'subscription_or_fees',
  course: { id: 900, moodle_course_id: 102, name: 'Course 102' }, group_id: false, need_fees_collections: false, online_fees_collections: true,
  fees_collection_paid: false,
};

const MOODLE_WS: Record<string, (f: URLSearchParams) => unknown> = {
  core_course_get_categories: (f) => {
    const [key, value] = [f.get('criteria[0][key]'), Number(f.get('criteria[0][value]'))];
    if (f.get('addsubcategories') !== '1') return { exception: 'x', errorcode: 'unexpected' };
    if (key === 'parent' && value === 0) return TREE;
    const top = TREE.find((c) => c.id === value);
    return key === 'id' && top ? TREE.filter((c) => c === top || c.path.startsWith(`${top.path}/`)) : [];
  },
  core_course_get_courses_by_field: (f) => {
    // one course: none when it is hidden or deleted (MDL course/externallib.php get_courses_by_field)
    if (f.get('field') === 'id') return { courses: COURSES.filter((c) => c.id === Number(f.get('value'))), warnings: [] };
    const ids = (f.get('value') ?? '').split(',').map(Number);
    if (f.get('field') !== 'ids') return { exception: 'x', errorcode: 'unexpected' };
    if (coursesRefused) return { exception: 'invalid_parameter_exception', errorcode: 'invalidparameter', message: 'x' };
    // a deleted id: util::validate_courses (keepfails) writes to a missing entry, a PHP Error without errorcode
    if (!ids.every((id) => EXISTING.has(id))) return { exception: 'Error', message: 'Attempt to assign property "contextvalidated" on null' };
    return { courses: COURSES.filter((c) => ids.includes(c.id)), warnings: [] };
  },
  core_enrol_get_users_courses: (f) =>
    f.get('userid') === '77' && f.get('returnusercount') === '0'
      ? [{ id: 104, fullname: 'Course 104', progress: 40.5, completionusertracked: true, hidden: true, isfavourite: true, startdate: 1_700_000_000, enddate: 1_800_000_000 }]
      : [],
  core_enrol_get_course_enrolment_methods: (f) => (extrasFail ? { exception: 'x', errorcode: 'nopermissions' } : methods[Number(f.get('courseid'))] ?? []),
  enrol_self_get_instance_info: (f) => {
    const info = selfInfo[Number(f.get('instanceid'))];
    return info === 'refused' || !info ? { exception: 'x', errorcode: 'invalidrecord' } : { id: Number(f.get('instanceid')), courseid: 103, type: 'self', name: 'Self', status: '0', ...info };
  },
  enrol_guest_get_instance_info: (f) =>
    ({ instanceinfo: { id: Number(f.get('instanceid')), courseid: 103, type: 'guest', name: 'Guest', status: true, passwordrequired: f.get('instanceid') === '9' }, warnings: [] }),
  // only a user the student may see comes back (MDL user/externallib.php get_users_by_field)
  core_user_get_users_by_field: (f) =>
    extrasFail
      ? { exception: 'x', errorcode: 'nopermissions' }
      : [...f.entries()].filter(([k, v]) => k.startsWith('values[') && v === '5').map(() => ({ id: 5, fullname: 'T. Teacher', profileimageurl: 'https://m.test/webservice/pluginfile.php/9/user/icon/boost/f1?rev=3' })),
};

const upstream: Server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (b: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    if (req.url === '/api/call') {
      const { callname, data } = JSON.parse(raw).params as { callname: string; data: Body };
      const ok = (b: Body) => send({ jsonrpc: '2.0', result: { code: 200, status: 'success', ...b } });
      if (callname === 'device_id') return ok({ data: { deviceToken: 'dev-1' } });
      if (callname === 'resolve_moodle_credentials') return ok(CREDS);
      if (callname === 'get_course_subscription_info') {
        odoo.push({ callname, ...data });
        if (odooMode === 'down') return res.writeHead(502).end();
        if (odooMode === 'refuse') return send({ jsonrpc: '2.0', result: { code: 404, status: 'error', error_key: 'invalid_course', message: 'x' } });
        return ok({ message: SUB.message, data: odooMode === 'odd' ? { ...SUB, available_prices: 'x' } : SUB });
      }
      if (callname !== 'get_courses_subscription_info') return res.writeHead(500).end();
      odoo.push(data);
      if (odooMode === 'down') return res.writeHead(502).end();
      if (odooMode === 'refuse') return send({ jsonrpc: '2.0', result: { code: 401, status: 'error', error_key: 'invalid_user', message: 'x' } });
      const ids = data['moodle_course_ids'] as number[];
      if (ids.length > 200) return send({ jsonrpc: '2.0', result: { code: 400, status: 'error', error_key: 'invalid_payload', message: 'x' } });
      const courses = Object.fromEntries(ids.map((id) => [String(id), id === 103 ? { enable_online_subscriptions: false, available_prices: [] } : { enable_online_subscriptions: true, available_prices: [PRICE] }]));
      return ok({ data: { courses, message: '' } });
    }
    const form = new URLSearchParams(raw);
    if (req.url === '/login/token.php') return send(form.get('password') === MOODLE_PW ? { token: 'mtok-1' } : { errorcode: 'invalidlogin' });
    const fn = /wsfunction=(\w+)/.exec(req.url ?? '')?.[1] ?? '';
    const valid = form.get('wstoken') === 'mtok-1' && !tokenRevoked;
    if (fn === 'core_webservice_get_site_info') return send(valid ? { userid: 77, fullname: 'Student A' } : { exception: 'x', errorcode: 'invalidtoken' });
    if (!MOODLE_WS[fn]) return res.writeHead(404).end();
    ws.push({ fn, form });
    return send(valid ? MOODLE_WS[fn](form) : { exception: 'x', errorcode: 'invalidtoken' });
  });
});

let app: INestApplication;
let base = '';
let dbUp = false;

beforeAll(async () => {
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  process.env.ODOO_URL = url;
  process.env.MOODLE_URL = url;
  const { dbReachable } = await import('./test-env.js');
  dbUp = await dbReachable();
  if (!dbUp) return;
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('../src/app.module.js');
  const { configureApp } = await import('../src/core/http/app-setup.js');
  const { CatalogService } = await import('../src/catalog/catalog.service.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  mod.get(CatalogService).offeredIds = async () => offered;
  app = configureApp(mod.createNestApplication());
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  await new Promise((r) => upstream.close(r));
});

beforeEach(() => {
  ws.length = 0;
  odoo.length = 0;
  tokenRevoked = false;
  odooMode = 'up';
  coursesRefused = false;
  extrasFail = false;
  methods = {};
  selfInfo = {};
  offered = [101, 102, 103, 104, 105, ...BULK.map((c) => c.id)];
});

/** A browser: keeps the session cookie, sends the CSRF header on POST. */
function browser() {
  let cookie = '';
  const go = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(method === 'POST' ? { 'content-type': 'application/json', 'x-exam': '1' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.getSetCookie().at(-1)?.split(';')[0];
    if (set !== undefined) cookie = set.endsWith('=') ? '' : set;
    const text = await r.text();
    return { status: r.status, text, json: (text ? JSON.parse(text) : null) as Body & { code?: string } };
  };
  return { get: (p: string) => go('GET', p), post: (p: string, b: unknown) => go('POST', p, b), cookie: () => cookie };
}

async function student() {
  const b = browser();
  expect((await b.post('/api/auth/login', { identifier: '01001234567', password: 'pw', mode: 'phone' })).status).toBe(200);
  return b;
}
const form = (fn: string) => ws.find((c) => c.fn === fn)?.form;
/** the app's settings on every call (APP authenticated-site.ts:449-450, 819) */
const SETTINGS = { moodlewssettingfilter: 'true', moodlewssettingfileurl: 'true', moodlewssettinglang: 'ar', wstoken: 'mtok-1' };

describe('learn: categories', () => {
  it('needs a logged-in student', async (ctx) => {
    if (!dbUp) return ctx.skip();
    expect((await browser().get('/api/learn/categories')).json.code).toBe('login_required');
  });

  it('root: the branches holding a chosen course the student may see, in Moodle order, no courses', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await (await student()).get('/api/learn/categories');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      category: null,
      categories: [
        { id: 30, name: 'Cat 30', image: '/api/files/7/coursecat/description/0/cover.png?a=1&b=2', course_count: 3 },
        { id: 10, name: 'Cat 10', image: null, course_count: 0 },
        { id: 40, name: 'Cat 40', image: null, course_count: 201 },
      ],
      courses: [],
    });
    // the app's calls (categories.ts:143, courses.ts:123-148), only the chosen ids asked, the token never in the answer
    expect(Object.fromEntries(form('core_course_get_categories')!)).toEqual({ 'criteria[0][key]': 'parent', 'criteria[0][value]': '0', addsubcategories: '1', ...SETTINGS });
    expect(Object.fromEntries(form('core_course_get_courses_by_field')!)).toEqual({ field: 'ids', value: offered.join(','), ...SETTINGS });
    expect(ws.filter((c) => c.fn === 'core_course_get_courses_by_field')).toHaveLength(1);
    expect(ws.map((c) => c.fn)).not.toContain('core_enrol_get_users_courses');
    expect(odoo).toEqual([]);
    expect(r.text).not.toContain('mtok-1');
  });

  it('a category: its description, its live children, its courses in sortorder, enrolled ones without prices', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const r = await b.get('/api/learn/categories/30?moodle_user_id=5&userid=5');
    expect(r.status).toBe(200);
    expect(r.json['category']).toEqual({ id: 30, name: 'Cat 30', description: '<p><img class="c" src="/api/files/7/coursecat/description/0/cover.png?a=1&amp;b=2"> Hi</p>', parent: 0 });
    expect(r.json['categories']).toEqual([]); // 31 holds no chosen course
    const courses = r.json['courses'] as Body[];
    expect(courses.map((c) => c['id'])).toEqual([104, 102, 103]); // sortorder 1, 2, then none
    expect(courses[1]).toEqual({
      id: 102, fullname: 'Course 102', displayname: 'Course 102', shortname: 'C102', category_name: 'Cat 30',
      image: '/api/files/1/course/overviewfiles/0/o102.jpg', teachers: ['T. Teacher', 'Other Teacher'], startdate: null, enrolled: false, progress: null, hidden: false,
      favourite: false, enrol_icons: ['locked'], // manual only: the lock
      prices: [{ group_id: 4, group_name: 'Sat', total_amount: 114, currency_symbol: 'ج.م' }],
    });
    expect(courses[0]).toMatchObject({ id: 104, startdate: 1_700_000_000, enrolled: true, progress: 40.5, hidden: true, favourite: true, enrol_icons: [], prices: [] });
    // self without an active instance adds nothing; fee is "Other enrolments"
    expect(courses[2]!['enrol_icons']).toEqual(['browser']);
    expect(courses[2]!['image']).toBe('/api/files/1/course/generated/course.svg');
    expect(courses.map((c) => [c['enrolled'], (c['prices'] as unknown[]).length])).toEqual([[true, 0], [false, 1], [false, 0]]);
    // the student is the session's, whatever the query says; enrolled courses are not priced
    expect(odoo).toEqual([{ moodle_user_id: 77, moodle_course_ids: [102, 103], lang: 'ar_EG', schema_version: '1.0', platform: '', device_token: 'dev-1' }]);
    expect(Object.fromEntries(form('core_enrol_get_users_courses')!)).toEqual({ userid: '77', returnusercount: '0', ...SETTINGS });
    expect(Object.fromEntries(form('core_course_get_categories')!)).toMatchObject({ 'criteria[0][key]': 'id', 'criteria[0][value]': '30' });

    expect(((await b.get('/api/learn/categories/11')).json['courses'] as Body[])[0]!['image']).toBe('/api/files/1/course/overviewfiles/0/o101.jpg');
    expect((await b.get('/api/learn/categories/10')).json).toEqual({ category: { id: 10, name: 'Cat 10', description: '', parent: 0 }, categories: [{ id: 11, name: 'Cat 11', image: null, course_count: 1 }], courses: [] });
  });

  it('404 for a category without a chosen course, one Moodle does not show, and with nothing chosen', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    for (const id of [20, 31, 999]) expect((await b.get(`/api/learn/categories/${id}`)).json.code, String(id)).toBe('not_found');
    expect((await b.get('/api/learn/categories/abc')).json.code).toBe('validation');
    expect((await b.get('/api/learn/categories?lang=fr')).json.code).toBe('validation');
    offered = [];
    expect((await b.get('/api/learn/categories')).json).toEqual({ category: null, categories: [], courses: [] });
    expect((await b.get('/api/learn/categories/30')).json.code).toBe('not_found');
  });

  it('a chosen course deleted in Moodle drops out alone; a Moodle exception fails the page', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const whole = (await b.get('/api/learn/categories')).json;
    ws.length = 0;
    offered = [...offered, 107];
    expect((await b.get('/api/learn/categories')).json).toEqual(whole);
    const asked = ws.filter((c) => c.fn === 'core_course_get_courses_by_field');
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.length).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(offered.length)) + 1); // halving, not one call per id
    expect((await b.get('/api/learn/categories/30')).json['courses']).toHaveLength(3);
    // the dead id is remembered: the next pages make one call again
    ws.length = 0;
    expect((await b.get('/api/learn/categories')).json).toEqual(whole);
    expect(ws.filter((c) => c.fn === 'core_course_get_courses_by_field')).toHaveLength(1);
    expect(form('core_course_get_courses_by_field')!.get('value')!.split(',')).not.toContain('107');

    ws.length = 0;
    coursesRefused = true;
    expect((await b.get('/api/learn/categories')).json).toMatchObject({ code: 'rejected', details: { reason: 'invalidparameter' } });
    expect(ws.filter((c) => c.fn === 'core_course_get_courses_by_field')).toHaveLength(1);
  });

  it("a card's enrolment icons, as the app's getEnrolmentIcons: self open or with a key, guest, other enrolments", async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const icons = async () => ((await b.get('/api/learn/categories/30')).json['courses'] as Body[]).find((c) => c['id'] === 103)!['enrol_icons'];
    // two active self instances, one with a key; a disabled one is not asked about
    methods = { 103: [{ id: 1, type: 'self', status: '1' }, { id: 2, type: 'self', status: 1 }, { id: 3, type: 'self', status: '0' }] };
    selfInfo = { 1: {}, 2: { enrolpassword: 'Enrolment key' }, 3: {} };
    expect(await icons()).toEqual(['self', 'self_key', 'browser']);
    expect(ws.filter((c) => c.fn === 'enrol_self_get_instance_info').map((c) => c.form.get('instanceid')).sort()).toEqual(['1', '2']);
    // an instance Moodle refuses adds nothing; the page still answers
    selfInfo = { 1: 'refused', 2: { enrolpassword: 'Enrolment key' } };
    expect(await icons()).toEqual(['self_key', 'browser']);

    const c103 = COURSES.find((c) => c.id === 103) as { enrollmentmethods: string[] };
    try {
      // guest: the first active instance tells; with self and nothing else
      c103.enrollmentmethods = ['guest', 'self'];
      methods = { 103: [{ id: 8, type: 'guest', status: false }, { id: 9, type: 'guest', status: true }, { id: 10, type: 'guest', status: true }] };
      expect(await icons()).toEqual(['guest_key']);
      methods = { 103: [{ id: 10, type: 'guest', status: true }] };
      expect(await icons()).toEqual(['guest']);
      // nothing the student can use: the lock
      methods = {};
      expect(await icons()).toEqual(['locked']);
      extrasFail = true;
      expect(await icons()).toEqual(['locked']);
    } finally {
      c103.enrollmentmethods = ['self', 'fee'];
      extrasFail = false;
    }
  });

  it('?lang= is the language of Moodle and Odoo answers, the session\'s when absent', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    await b.get('/api/learn/categories/30?lang=en');
    expect(ws.filter((c) => c.fn !== 'core_webservice_get_site_info').map((c) => c.form.get('moodlewssettinglang'))).toEqual(['en', 'en', 'en', 'en']);
    expect(odoo.map((d) => d['lang'])).toEqual(['en_US']);
  });

  it('asks Odoo for prices in chunks of 200 or fewer', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await (await student()).get('/api/learn/categories/40');
    expect(odoo.map((d) => (d['moodle_course_ids'] as number[]).length)).toEqual([200, 1]);
    expect((r.json['courses'] as Body[]).every((c) => (c['prices'] as unknown[]).length === 1)).toBe(true);
  });

  it('still answers when Odoo is down or refuses: no price rows', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    for (const mode of ['down', 'refuse'] as const) {
      odooMode = mode;
      const r = await b.get('/api/learn/categories/30');
      expect(r.status, mode).toBe(200);
      expect((r.json['courses'] as Body[]).map((c) => (c['prices'] as unknown[]).length)).toEqual([0, 0, 0]);
    }
  });

  it('an expired Moodle token ends the web session', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const old = b.cookie();
    tokenRevoked = true;
    expect((await b.get('/api/learn/categories/30')).json.code).toBe('login_required');
    tokenRevoked = false;
    // the session itself is gone, not only the browser's cookie
    expect(await (await fetch(`${base}/api/auth/me`, { headers: { cookie: old } })).json()).toEqual({ logged_in: false });
    expect((await b.get('/api/learn/categories')).json.code).toBe('login_required');
  });
});

describe('learn: the course page', () => {
  /** what the pricing cards show of SUB */
  const CARDS = {
    show_price: false, price: null, available_prices: [{ group_id: 4, group_name: 'Sat', total_amount: 114, currency_symbol: 'ج.م' }],
    show_fees_collection: true, fees_collection_prices: [{ group_id: 4, group_name: 'Sat', total_amount: 57, currency_symbol: 'ج.م' }],
    show_course_bundles: true,
    course_bundles: [{ id: 3, name: 'Grade 12', total_courses: 2, course_names: ['Course 102', 'Course 103'], discount_price_in_vat_amount: 456, discount_amount: 114, currency_symbol: 'ج.م' }],
    message_key: 'subscription_or_fees', message: SUB.message,
  };

  it("not enrolled: the app's summary, the teachers the student may see with their picture, the pricing cards", async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await (await student()).get('/api/learn/courses/102?moodle_user_id=5');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      id: 102, fullname: 'Course 102', displayname: 'Course 102', shortname: 'C102', category_id: 30, category_name: 'Cat 30',
      image: '/api/files/1/course/overviewfiles/0/o102.jpg',
      summary: '<p>About <img src="/api/files/1/course/summary/s.png"></p>',
      // Moodle's public information has no dates (MDL course/externallib.php get_course_public_information)
      startdate: null, enddate: null, enrolled: false, progress: null,
      teachers: [
        { id: 5, fullname: 'T. Teacher', picture: '/api/files/9/user/icon/boost/f1?rev=3' },
        { id: 6, fullname: 'Other Teacher', picture: null },
      ],
      customfields: [{ shortname: 'lang', type: 'text', name: 'Language', value: 'Arabic' }],
      can_enrol: false,
      subscription: CARDS,
    });
    expect(Object.fromEntries(form('core_course_get_courses_by_field')!)).toEqual({ field: 'id', value: '102', ...SETTINGS });
    expect(Object.fromEntries(form('core_enrol_get_course_enrolment_methods')!)).toEqual({ courseid: '102', ...SETTINGS });
    expect(Object.fromEntries(form('core_user_get_users_by_field')!)).toEqual({ field: 'id', 'values[0]': '5', 'values[1]': '6', ...SETTINGS });
    expect(Object.fromEntries(form('core_enrol_get_users_courses')!)).toEqual({ userid: '77', returnusercount: '0', ...SETTINGS });
    // the session's student, never the query's
    expect(odoo).toEqual([{ callname: 'get_course_subscription_info', moodle_user_id: 77, moodle_course_id: 102, lang: 'ar_EG', schema_version: '1.0', platform: '', device_token: 'dev-1' }]);
    expect(r.text).not.toContain('mtok-1');
  });

  it('enrolled: progress and the dates of the enrolment', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await (await student()).get('/api/learn/courses/104');
    expect(r.json).toMatchObject({ id: 104, enrolled: true, progress: 40.5, startdate: 1_700_000_000, enddate: 1_800_000_000 });
  });

  it('"Enrol me" as the app decides it: self or a browser method that is on (APP enrol-helper getEnrolmentsByType)', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const canEnrol = async (m: { type: string; status: unknown }[]) => {
      methods = { 103: m };
      return (await b.get('/api/learn/courses/103')).json['can_enrol'];
    };
    expect(await canEnrol([{ type: 'self', status: 'true' }, { type: 'fee', status: true }])).toBe(true);
    expect(await canEnrol([{ type: 'self', status: true }])).toBe(true);
    // fee is in enrollmentmethods but not answered by the methods call: the app counts it as a browser enrolment
    expect(await canEnrol([{ type: 'self', status: 'Self enrolment is disabled' }])).toBe(true);
    expect(await canEnrol([{ type: 'self', status: false }, { type: 'fee', status: false }, { type: 'guest', status: true }])).toBe(false);
    methods = { 102: [{ type: 'guest', status: true }] };
    expect((await b.get('/api/learn/courses/102')).json['can_enrol']).toBe(false);
  });

  it('404 for a course not chosen, hidden in Moodle or unknown; the id and lang are checked', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    for (const id of [106, 105, 999]) expect((await b.get(`/api/learn/courses/${id}`)).json.code, String(id)).toBe('not_found');
    expect(odoo).toEqual([]);
    expect((await b.get('/api/learn/courses/abc')).json.code).toBe('validation');
    expect((await b.get('/api/learn/courses/102?lang=fr')).json.code).toBe('validation');
  });

  it('still answers without what the app does without: enrolment methods, pictures, Odoo', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    extrasFail = true;
    methods = { 103: [{ type: 'self', status: true }] };
    const r = await b.get('/api/learn/courses/103');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ id: 103, can_enrol: true }); // fee in enrollmentmethods still counts
    extrasFail = false;
    for (const mode of ['down', 'refuse', 'odd'] as const) {
      odooMode = mode;
      const x = await b.get('/api/learn/courses/102');
      expect(x.status, mode).toBe(200);
      expect(x.json['subscription'], mode).toBeNull();
    }
    extrasFail = true;
    expect(((await b.get('/api/learn/courses/102')).json['teachers'] as Body[]).map((t) => t['picture'])).toEqual([null, null]);
  });

  it('?lang= reaches every Moodle call and Odoo; an expired token ends the session', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    await b.get('/api/learn/courses/102?lang=en');
    expect(ws.filter((c) => c.fn !== 'core_webservice_get_site_info').map((c) => c.form.get('moodlewssettinglang'))).toEqual(['en', 'en', 'en', 'en']);
    expect(odoo.map((d) => d['lang'])).toEqual(['en_US']);
    tokenRevoked = true;
    expect((await b.get('/api/learn/courses/102')).json.code).toBe('login_required');
  });
});
