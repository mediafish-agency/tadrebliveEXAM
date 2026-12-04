/**
 * The student area's catalog by Moodle category (S1) over HTTP, against fake Odoo and Moodle servers: the app's calls
 * with the session's token; only the chosen courses and the branches that hold one (D1); Moodle's order; price rows
 * from Odoo for the session's moodle_user_id, in chunks of 200, and none (still 200) when Odoo fails; 404 for any other
 * category; a chosen course deleted in Moodle costs only itself; invalidtoken ends the session. The course page (S3):
 * the app's summary calls, best effort where the app ignores errors, the pricing cards from get_course_subscription_info. The
 * enrolled course (S4): its quiz sections (D5), the status line and the purchase options; 403 when not enrolled. My
 * courses (S5): the enrolments among the chosen courses, never cached. The chosen set is stubbed (CatalogService.offeredIds is tested in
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
let odooMode: 'up' | 'down' | 'refuse' | 'odd' | 'hang' = 'up';
let coursesRefused = false;
/** the course page's best-effort Moodle calls fail */
let extrasFail = false;
/** ...or never answer: HTTP 502 from the web server in front of Moodle */
let extrasDown = false;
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

/** the enrolled course 104 (MDL course/externallib.php get_course_contents, a student's view) */
const quiz = (id: number, extra: Body = {}) => ({
  id, name: `Quiz ${id}`, instance: id, modname: 'quiz', modplural: 'Quizzes', visible: 1, uservisible: true, visibleoncoursepage: 1,
  completion: 0, dates: [], ...extra,
});
const CONTENTS = [
  {
    id: 50, name: 'General', section: 0, visible: 1, uservisible: true, summary: '<p><img src="https://m.test/webservice/pluginfile.php/3/course/section/50/s.png"> Intro</p>',
    modules: [
      { id: 600, name: 'Notice', modname: 'label', visible: 1, uservisible: true, visibleoncoursepage: 1 },
      quiz(601, {
        completion: 2, description: '<p>Read <img src="https://m.test/webservice/pluginfile.php/5/mod_quiz/intro/i.png"></p>',
        completiondata: {
          state: 3, timecompleted: 0, overrideby: null, valueused: false, hascompletion: true, isautomatic: true, istrackeduser: true, uservisible: true,
          isoverallcomplete: false, details: [{ rulename: 'completionpassgrade', rulevalue: { status: 3, description: 'Receive a passing grade' } }],
        },
        dates: [{ dataid: 'timeopen', label: 'Opened:', timestamp: 1_764_838_800 }, { dataid: 'timeclose', label: 'Closes:', timestamp: 1_765_443_600 }],
      }),
    ],
  },
  // a section of lessons only: no quiz (D5)
  { id: 51, name: 'Videos', section: 1, visible: 1, uservisible: true, summary: '', modules: [{ id: 610, name: 'Lesson', modname: 'page', visible: 1, uservisible: true, visibleoncoursepage: 1 }] },
  // restricted: Moodle sends no modules (MDL course/externallib.php:416-417)
  { id: 52, name: 'Final', section: 2, visible: 1, uservisible: false, availabilityinfo: 'Not available unless: …', summary: 'Locked', modules: [] },
  {
    id: 53, name: 'Week &amp; 3', section: 3, visible: 1, uservisible: true, summary: '',
    modules: [
      quiz(630, {
        uservisible: false,
        availabilityinfo: 'Not available unless: <ul><li>X</li><li>The activity <a href="https://m.test/mod/quiz/view.php?id=601">Quiz <b>601</b></a> is complete</li><li data-action="showmore">more</li></ul>',
      }),
      { id: 631, name: 'Part B', modname: 'subsection', visible: 1, uservisible: true, visibleoncoursepage: 1, customdata: '{"sectionid":"55"}' },
      { id: 632, name: 'Empty part', modname: 'subsection', visible: 1, uservisible: true, visibleoncoursepage: 1, customdata: '{"sectionid":"56"}' },
    ],
  },
  { id: 55, name: 'Part B', section: 4, component: 'mod_subsection', itemid: 631, visible: 1, uservisible: true, summary: '', modules: [quiz(650, { visibleoncoursepage: 0 })] },
  { id: 56, name: 'Empty part', section: 5, component: 'mod_subsection', itemid: 632, visible: 1, uservisible: true, summary: '', modules: [] },
  // includestealthmodules: the stealth modules of sections the student cannot see (the app never shows it)
  { id: -1, name: '', summary: '', summaryformat: 1, modules: [quiz(660, { visibleoncoursepage: 0 })] },
];
/** Odoo get_course_subscription_status (mf_course_subscription_status_call_handler.py:281-311) */
const LINE = {
  line_id: 7, status: 'active', type_of_subscription: 'online', start_date: '2026-11-01', end_date: '2026-12-31', start_timestamp: 1_793_570_400,
  end_timestamp: 1_798_754_399, renewed_until: '2027-01-31', renewed_until_timestamp: 0, moodle_group_id: 3, group_name: 'Sat', course_id: 900, group_id: 4,
  renewal: { can_renew: true, reason_key: '', price: null, max_months: 12, new_start_date: '2027-02-01', options: [] },
};
/** core_enrol_get_users_courses for student 77 (MDL enrol/externallib.php get_users_courses): only active enrolments */
const E104 = {
  id: 104, shortname: 'C104', fullname: 'Course 104', displayname: 'Course 104', category: 30, format: 'cardsections', lang: 'en', marker: 0,
  showactivitydates: true, showcompletionconditions: true, courseimage: 'https://m.test/webservice/pluginfile.php/1/course/overviewfiles/0/o104.jpg',
  progress: 40.5, completionusertracked: true, completed: false, hidden: true, isfavourite: true, startdate: 1_700_000_000, enddate: 1_800_000_000,
  lastaccess: 1_764_000_000,
};
let mine: Body[] = [E104];
let line: Body | null = LINE;
let teacher = false;
let sub: Body = SUB;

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
  core_enrol_get_users_courses: (f) => (f.get('userid') === '77' && f.get('returnusercount') === '0' ? mine : []),
  core_course_get_contents: (f) =>
    f.get('courseid') === '104' ? CONTENTS : { exception: 'moodle_exception', errorcode: 'errorcoursecontextnotvalid', message: 'x' },
  core_course_get_user_administration_options: (f) =>
    extrasFail ? { exception: 'x', errorcode: 'nopermissions' } : { courses: [{ id: Number(f.get('courseids[0]')), // a real student gets badges too (MDL course/lib.php course_get_user_administration_options); a non-editing teacher
    // gets reports without update
    options: [{ name: 'update', available: false }, { name: 'badges', available: true }, { name: 'reports', available: teacher }] }], warnings: [] },
  core_course_view_course: () => (extrasFail ? { exception: 'x', errorcode: 'nopermissions' } : { status: true, warnings: [] }),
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
        if (odooMode === 'hang') return setTimeout(() => res.writeHead(502).end(), 6_000);
        if (odooMode === 'down') return res.writeHead(502).end();
        if (odooMode === 'refuse') return send({ jsonrpc: '2.0', result: { code: 404, status: 'error', error_key: 'invalid_course', message: 'x' } });
        return ok({ message: SUB.message, data: odooMode === 'odd' ? { ...sub, available_prices: 'x' } : sub });
      }
      if (callname === 'get_course_subscription_status') {
        odoo.push({ callname, ...data });
        if (odooMode === 'hang') return setTimeout(() => res.writeHead(502).end(), 6_000);
        if (odooMode === 'down') return res.writeHead(502).end();
        if (odooMode === 'refuse') return send({ jsonrpc: '2.0', result: { code: 401, status: 'error', error_key: 'invalid_user', message: 'x' } });
        // no message key: this handler builds its answer inline (H:100-104)
        return send({ jsonrpc: '2.0', result: { code: 200, status: 'success', data: odooMode === 'odd' ? { subscription: 'x' } : { subscription: line } } });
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
    if (extrasDown && ['core_enrol_get_course_enrolment_methods', 'core_user_get_users_by_field', 'enrol_self_get_instance_info'].includes(fn)) return res.writeHead(502).end();
    return send(valid ? MOODLE_WS[fn](form) : { exception: 'x', errorcode: 'invalidtoken' });
  });
});

let app: INestApplication;
/** the controller's per-student icon cache, emptied before each test */
let iconCache: Map<string, unknown> | undefined;
const forget = () => iconCache?.clear();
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
  const { LearnController } = await import('../src/learn/learn.controller.js');
  iconCache = (mod.get(LearnController) as unknown as { icons: Map<string, unknown> }).icons;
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
  extrasDown = false;
  methods = {};
  selfInfo = {};
  line = LINE;
  teacher = false;
  sub = SUB;
  mine = [E104];
  forget();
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
    const icons = async () => (forget(), ((await b.get('/api/learn/categories/30')).json['courses'] as Body[]).find((c) => c['id'] === 103)!['enrol_icons']);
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

  it('icons are kept 12 h per student and course, as the app caches them; one built on a failed call is not', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const icons = async () => ((await b.get('/api/learn/categories/30')).json['courses'] as Body[]).find((c) => c['id'] === 103)!['enrol_icons'];
    const asked = () => ws.filter((c) => c.fn === 'core_enrol_get_course_enrolment_methods').length;
    methods = { 103: [{ id: 1, type: 'self', status: '1' }] };
    selfInfo = { 1: {} };
    expect(await icons()).toEqual(['self', 'browser']);
    expect(asked()).toBe(1);
    // back from a course page: no new Moodle call, even though Moodle's answer changed meanwhile
    methods = {};
    expect(await icons()).toEqual(['self', 'browser']);
    expect(asked()).toBe(1);
    expect([...iconCache!.keys()]).toEqual(['77:103:fee,self']);

    // Moodle unreachable for the extra calls: the page still answers, and the degraded icons are not kept
    forget();
    extrasDown = true;
    methods = { 103: [{ id: 1, type: 'self', status: '1' }] };
    const r = await b.get('/api/learn/categories/30');
    expect(r.status).toBe(200);
    expect((r.json['courses'] as Body[]).find((c) => c['id'] === 103)!['enrol_icons']).toEqual(['browser']);
    extrasDown = false;
    expect(await icons()).toEqual(['self', 'browser']);
    // a refused instance is a degraded answer too
    forget();
    selfInfo = { 1: 'refused' };
    expect(await icons()).toEqual(['browser']);
    selfInfo = { 1: {} };
    expect(await icons()).toEqual(['self', 'browser']);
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
    course_bundles: [{ id: 3, name: 'Grade 12', total_courses: 2, course_names: ['Course 102', 'Course 103'], discount_amount_total: 400, discount_price_in_vat_amount: 456, discount_amount: 114, currency_symbol: 'ج.م' }],
    message_key: 'subscription_or_fees', message: SUB.message, fees_collection_paid: false,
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
    // 101 has no fee in enrollmentmethods: only an active self instance can make it true
    methods = { 101: [{ type: 'self', status: true }] };
    expect((await b.get('/api/learn/courses/101')).json['can_enrol']).toBe(true);
    methods = { 101: [{ type: 'self', status: false }, { type: 'guest', status: true }] };
    expect((await b.get('/api/learn/courses/101')).json['can_enrol']).toBe(false);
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
    // the same when those calls never get an answer (HTTP 502): not a 502 page
    extrasFail = false;
    extrasDown = true;
    methods = { 102: [{ type: 'self', status: true }] };
    const down = await b.get('/api/learn/courses/102');
    expect(down.status).toBe(200);
    expect(down.json).toMatchObject({ id: 102, can_enrol: false });
    expect((down.json['teachers'] as Body[]).map((t) => t['picture'])).toEqual([null, null]);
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

describe('learn: the enrolled course (S4)', () => {
  const q = (id: number, extra: Body = {}) => ({
    id, name: `Quiz ${id}`, visible: true, uservisible: true, oncoursepage: true, completion: 0, completiondata: null, dates: [], description: '', availability: '', ...extra,
  });
  const PURCHASE = {
    message_key: 'subscription_or_fees',
    fees: [{ group_id: 4, group_name: 'Sat', total_amount: 57, currency_symbol: 'ج.م' }],
    bundles: [{ id: 3, name: 'Grade 12', total_courses: 2, course_names: ['Course 102', 'Course 103'], discount_price_in_vat_amount: 456, discount_amount: 114, currency_symbol: 'ج.م' }],
    cheapest: { amount: 57, currency: 'ج.م' },
  };

  it("the app's course index, quizzes only: the sections holding one, the status line and the purchase options", async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await (await student()).get('/api/learn/courses/104/contents?moodle_user_id=5');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      id: 104, fullname: 'Course 104', category_id: 30, format: 'cardsections', image: '/api/files/1/course/overviewfiles/0/o104.jpg', progress: 40.5,
      lang: 'en', marker: 0, showactivitydates: true, showcompletionconditions: true,
      sections: [
        {
          id: 50, section: 0, name: 'General', summary: '<p><img src="/api/files/3/course/section/50/s.png"> Intro</p>', image: '/api/files/3/course/section/50/s.png',
          items: [q(601, {
            completion: 2,
            completiondata: { state: 3, isoverallcomplete: false, istrackeduser: true, isautomatic: true, details: [{ rulename: 'completionpassgrade', status: 3, description: 'Receive a passing grade' }] },
            dates: [{ label: 'Opened:', timestamp: 1_764_838_800 }, { label: 'Closes:', timestamp: 1_765_443_600 }],
            description: '<p>Read <img src="/api/files/5/mod_quiz/intro/i.png"></p>',
          })],
        },
        // lessons only (51), restricted (52), the empty subsection and the stealth section are left out
        {
          id: 53, section: 3, name: 'Week &amp; 3', summary: '', image: null,
          items: [
            // the activity's link to Moodle's own page goes, its name stays
            q(630, { uservisible: false, availability: 'Not available unless: <ul><li>X</li><li>The activity Quiz <b>601</b> is complete</li></ul>' }),
            { sub: { id: 55, name: 'Part B', quizzes: [q(650, { oncoursepage: false })] } },
          ],
        },
      ],
      status: { start_date: '2026-11-01', end_date: '2026-12-31', start_timestamp: 1_793_570_400, end_timestamp: 1_798_754_399, renewed_until: '2027-01-31', can_renew: true },
      purchase: PURCHASE,
    });
    expect(Object.fromEntries(form('core_course_get_contents')!)).toEqual({
      courseid: '104',
      'options[0][name]': 'excludemodules', 'options[0][value]': '0',
      'options[1][name]': 'excludecontents', 'options[1][value]': '1',
      'options[2][name]': 'includestealthmodules', 'options[2][value]': '1',
      ...SETTINGS,
    });
    expect(Object.fromEntries(form('core_course_get_user_administration_options')!)).toEqual({ 'courseids[0]': '104', ...SETTINGS });
    expect(Object.fromEntries(form('core_course_view_course')!)).toEqual({ courseid: '104', ...SETTINGS });
    // the session's student, never the query's
    expect(odoo.map((d) => [d['callname'], d['moodle_user_id'], d['moodle_course_id']]).sort()).toEqual([
      ['get_course_subscription_info', 77, 104], ['get_course_subscription_status', 77, 104],
    ]);
    expect(r.text).not.toContain('mtok-1');
  });

  it('not enrolled, or no longer: 403 not_enrolled and nothing of the course; not chosen: 404', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const r = await b.get('/api/learn/courses/102/contents');
    expect(r.status).toBe(403);
    expect(r.json.code).toBe('not_enrolled');
    // Moodle would log a guest's view of the course: only once it has loaded
    expect(ws.map((c) => c.fn)).not.toContain('core_course_view_course');
    for (const id of [106, 999]) expect((await b.get(`/api/learn/courses/${id}/contents`)).json.code, String(id)).toBe('not_found');
    // hidden in Moodle: not among the student's courses (MDL enrol/externallib.php get_users_courses validate_context)
    expect((await b.get('/api/learn/courses/105/contents')).json.code).toBe('not_enrolled');
    expect((await b.get('/api/learn/courses/x/contents')).json.code).toBe('validation');
  });

  it('the purchase options as the app: none for a teacher, once the fees are paid, or with nothing to buy', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const purchase = async () => (await b.get('/api/learn/courses/104/contents')).json['purchase'];
    teacher = true;
    expect(await purchase()).toBeNull();
    teacher = false;
    // the teacher check failing counts as a student (APP ignoreErrors(..., false))
    extrasFail = true;
    expect(await purchase()).toEqual(PURCHASE);
    extrasFail = false;
    sub = { ...SUB, fees_collection_paid: true };
    expect(await purchase()).toBeNull();
    // a bundle without a published price goes
    const [fee, bundle] = [SUB.fees_collection_prices[0]!, SUB.course_bundles[0]!];
    sub = { ...SUB, fees_collection_prices: [], course_bundles: [{ ...bundle, id: 8, discount_amount_total: 0 }, { ...bundle, id: 9, discount_price_in_vat_amount: 120 }] };
    expect(await purchase()).toMatchObject({ fees: [], bundles: [{ id: 9 }], cheapest: { amount: 120, currency: 'ج.م' } });
    // the cheapest of fees and bundles; on a tie the first, fees first
    sub = { ...SUB, fees_collection_prices: [{ ...fee, total_amount: 500, currency_symbol: 'A' }], course_bundles: [{ ...bundle, discount_price_in_vat_amount: 300, currency_symbol: 'B' }] };
    expect(await purchase()).toMatchObject({ cheapest: { amount: 300, currency: 'B' } });
    sub = { ...SUB, fees_collection_prices: [{ ...fee, total_amount: 300, currency_symbol: 'A' }], course_bundles: [{ ...bundle, discount_price_in_vat_amount: 300, currency_symbol: 'B' }] };
    expect(await purchase()).toMatchObject({ cheapest: { amount: 300, currency: 'A' } });
    sub = { ...SUB, show_fees_collection: false, show_course_bundles: false };
    expect(await purchase()).toBeNull();
    // an older Odoo without the paid flag: unpaid
    const { fees_collection_paid: _paid, ...old } = SUB;
    sub = old;
    expect(await purchase()).toEqual(PURCHASE);
  });

  it('the status line: none without an active line or its end; Renew only with the Odoo course', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    const status = async () => (await b.get('/api/learn/courses/104/contents')).json['status'];
    line = null;
    expect(await status()).toBeNull();
    line = { ...LINE, end_timestamp: 0 };
    expect(await status()).toBeNull();
    line = { ...LINE, course_id: undefined };
    expect(await status()).toMatchObject({ can_renew: false });
    line = { ...LINE, renewal: undefined };
    expect(await status()).toMatchObject({ can_renew: false, end_date: '2026-12-31' });
  });

  it('still answers when Odoo fails or the extras do: no cards, the course as Moodle gives it', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    for (const mode of ['down', 'refuse', 'odd'] as const) {
      odooMode = mode;
      const r = await b.get('/api/learn/courses/104/contents');
      expect(r.status, mode).toBe(200);
      expect([r.json['status'], r.json['purchase']], mode).toEqual([null, null]);
      expect((r.json['sections'] as Body[]).length, mode).toBe(2);
    }
    odooMode = 'up';
    extrasFail = true;
    expect((await b.get('/api/learn/courses/104/contents')).status).toBe(200);
  });

  it('a slow Odoo costs its cards, not the page: the course after 4 s at most', { timeout: 15_000 }, async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    odooMode = 'hang';
    const t0 = Date.now();
    const r = await b.get('/api/learn/courses/104/contents');
    expect(Date.now() - t0).toBeLessThan(5_500);
    expect([r.status, r.json['status'], r.json['purchase'], (r.json['sections'] as Body[]).length]).toEqual([200, null, null, 2]);
  });

  it('?lang= reaches Moodle and Odoo; an expired token ends the session', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    await b.get('/api/learn/courses/104/contents?lang=en');
    expect(new Set(ws.filter((c) => c.fn !== 'core_webservice_get_site_info').map((c) => c.form.get('moodlewssettinglang')))).toEqual(new Set(['en']));
    expect(odoo.map((d) => d['lang'])).toEqual(['en_US', 'en_US']);
    tokenRevoked = true;
    expect((await b.get('/api/learn/courses/104/contents')).json.code).toBe('login_required');
  });
});

describe('learn: my courses (S5)', () => {
  /** enrolments as Moodle gives them: 101 never opened and completion off, 102 completed, 106 is not chosen */
  const E101 = { id: 101, shortname: 'C101', fullname: 'Course 101', displayname: 'Course 101', category: 11, courseimage: 'data:image/svg+xml;base64,AAAA',
    overviewfiles: [{ fileurl: 'https://m.test/webservice/pluginfile.php/1/course/overviewfiles/0/o101.jpg' }], progress: null, completionusertracked: false,
    completed: null, hidden: false, isfavourite: false, startdate: 0, enddate: 0, lastaccess: null };
  const E102 = { id: 102, shortname: 'C102', fullname: 'Course 102', displayname: 'Course 102', category: 30, progress: 100, completionusertracked: true,
    completed: true, hidden: false, isfavourite: false, startdate: 1_600_000_000, enddate: 1_650_000_000, lastaccess: 1_700_000_000 };
  const E106 = { id: 106, shortname: 'C106', fullname: 'Course 106', displayname: 'Course 106', category: 20, hidden: false, isfavourite: false };

  it('needs a session', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await fetch(`${base}/api/learn/courses`);
    expect(r.status).toBe(401);
    expect(((await r.json()) as Body).code).toBe('login_required');
  });

  it("the chosen courses the student is enrolled in, as the block's cards, with the app's two calls", async (ctx) => {
    if (!dbUp) return ctx.skip();
    mine = [E104, E101, E106, E102];
    const b = await student();
    const r = await b.get('/api/learn/courses');
    expect(r.status).toBe(200);
    expect(Object.fromEntries(form('core_enrol_get_users_courses')!)).toEqual({ userid: '77', returnusercount: '0', ...SETTINGS });
    // the extra-info call asks for the enrolled ones only (APP courses-helper loadCoursesExtraInfo)
    expect(Object.fromEntries(form('core_course_get_courses_by_field')!)).toEqual({ field: 'ids', value: '104,101,102', ...SETTINGS });
    expect(ws.map((c) => c.fn)).toEqual(['core_enrol_get_users_courses', 'core_course_get_courses_by_field']);
    expect(odoo).toEqual([]);
    expect(r.json).toEqual({ courses: [
      {
        id: 104, fullname: 'Course 104', displayname: 'Course 104', shortname: 'C104', category_name: 'Cat 30',
        image: '/api/files/1/course/overviewfiles/0/o104.jpg', teachers: [], startdate: 1_700_000_000, enrolled: true,
        progress: 40.5, hidden: true, favourite: true, enrol_icons: [], prices: [], enddate: 1_800_000_000, completed: false, lastaccess: 1_764_000_000,
      },
      {
        // the embedded pattern is skipped for the first overview file; no progress bar without tracking
        id: 101, fullname: 'Course 101', displayname: 'Course 101', shortname: 'C101', category_name: 'Cat 11',
        image: '/api/files/1/course/overviewfiles/0/o101.jpg', teachers: [], startdate: null, enrolled: true,
        progress: null, hidden: false, favourite: false, enrol_icons: [], prices: [], enddate: null, completed: false, lastaccess: null,
      },
      {
        // the teachers Moodle lists are not on an enrolled card (APP course-list-item.html: contacts come only from the catalog)
        id: 102, fullname: 'Course 102', displayname: 'Course 102', shortname: 'C102', category_name: 'Cat 30', image: null, teachers: [],
        startdate: 1_600_000_000, enrolled: true, progress: 100, hidden: false, favourite: false, enrol_icons: [], prices: [], enddate: 1_650_000_000,
        completed: true, lastaccess: 1_700_000_000,
      },
    ] });
    expect(r.text).not.toContain('mtok-1');
  });

  it('nothing chosen, or nothing chosen among the enrolments: no extra call', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    offered = [];
    expect((await b.get('/api/learn/courses')).json).toEqual({ courses: [] });
    expect(ws).toEqual([]);
    offered = [101, 102, 103, 104];
    mine = [E106];
    expect((await b.get('/api/learn/courses')).json).toEqual({ courses: [] });
    expect(ws.map((c) => c.fn)).toEqual(['core_enrol_get_users_courses']);
  });

  it('a course bought a moment ago is listed on the next visit: nothing is cached', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    expect((await b.get('/api/learn/courses')).json.courses).toMatchObject([{ id: 104 }]);
    // Odoo enrolled the student after the payment (mf_lms_subscription.py enrol_manual_enrol_users)
    mine = [E104, E101];
    expect((await b.get('/api/learn/courses')).json.courses).toMatchObject([{ id: 104 }, { id: 101 }]);
    expect(ws.filter((c) => c.fn === 'core_enrol_get_users_courses')).toHaveLength(2);
  });

  it('?lang= reaches both calls; another language is refused; an expired token ends the session', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = await student();
    expect((await b.get('/api/learn/courses?lang=en')).status).toBe(200);
    expect(ws.map((c) => c.form.get('moodlewssettinglang'))).toEqual(['en', 'en']);
    const fr = await b.get('/api/learn/courses?lang=fr');
    expect([fr.status, fr.json.code]).toEqual([422, 'validation']);
    tokenRevoked = true;
    expect((await b.get('/api/learn/courses')).json.code).toBe('login_required');
    tokenRevoked = false;
    expect((await b.get('/api/learn/courses')).json.code).toBe('login_required');
  });
});
