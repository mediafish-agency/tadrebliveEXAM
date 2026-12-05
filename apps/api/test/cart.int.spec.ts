/**
 * The cart (P1) over HTTP, against a fake Odoo holding carts in memory as mf_lms_cart does: every call carries the
 * session's moodle_user_id; a cart answer is the allowlisted projection; the add sends the Odoo ids of a row
 * get_course_subscription_info offers (chosen courses only), the summary's draft as cart_id, and never cancels a
 * payment without the student's confirmation of that very cart; a cancel that fails or times out is settled by the
 * cart's state. Checkout (P2) lists only the methods D6 allows, and the select re-reads the cart and refuses one that is
 * not a draft, or a method the web does not offer, before Odoo sees it. Pay (P3) re-runs that gate, sends one init per
 * cart at a time with a new key, and passes only a redirect to an allowed URL; poll, cancel, recreate and the read by id
 * reach Odoo for the session's student only. The chosen set is stubbed, as in learn.int.spec.
 * One login for the file: the login route allows 30 per IP. Skipped when the database is not running.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';

type Body = Record<string, unknown>;
const MOODLE_PW = 'mpw-' + 'k'.repeat(16);
const CREDS = { moodle_username: '1000123', moodle_password: MOODLE_PW, moodle_url: 'x', lms_account_id: 9 };

/** get_course_subscription_info as Odoo answers it for course 102 (mf_course_subscription_call_handler.py _cs_build_response) */
const SUB = {
  enable_online_subscriptions: true, can_subscribe_online: true, show_price: false, price: null,
  available_prices: [{ online_amount: 100, tax_amount: 14, total_amount: 114, currency_symbol: 'ج.م', currency_code: 'EGP', group_id: 4, group_name: 'Sat' }],
  show_fees_collection: true,
  fees_collection_prices: [{ group_id: 4, group_name: 'Sat', amount: 50, tax_amount: 7, total_amount: 57, currency_symbol: 'ج.م', currency_code: 'EGP' }],
  show_course_bundles: true,
  course_bundles: [
    { id: 3, name: 'Grade 12', total_courses: 2, course_names: ['Course 102', 'Course 103'], discount_amount_total: 400, discount_price_in_vat_amount: 456, discount_amount: 114, currency_symbol: 'ج.م' },
    // no published price: Odoo refuses it (mf_lms_cart cart.py:930-931)
    { id: 4, name: 'Unpriced', total_courses: 1, course_names: [], discount_amount_total: 0, discount_price_in_vat_amount: 0, discount_amount: 0, currency_symbol: 'ج.م' },
  ],
  message: 'x', message_key: 'subscription_or_fees',
  course: { id: 900, moodle_course_id: 102, name: 'Course 102' }, group_id: false, need_fees_collections: false, online_fees_collections: true,
  fees_collection_paid: false,
};

/** Odoo's computed `locked` (mf_mobile_app_cart cart.py:240) and the summary's states (mf_lms_cart_call_handler.py:488) */
const LOCKED = ['ready_for_payment', 'payment_pending', 'paid'];
const ACTIVE = ['draft', 'ready_for_payment', 'payment_pending'];
interface FakeCart { id: number; state: string; fulfilment_state?: string; method?: number; tx?: 'draft' | 'pending' | 'done' | 'cancel' | 'error'; lines: Body[] }
const line = (id: number, extra: Body = {}): Body => ({
  id, item_type: 'online_subscription', course_id: 900, course_name: 'Course 102', group_id: 4, group_name: 'Sat', collection_id: false, collection_name: '',
  description: 'Online Subscription — Course 102 · Sat', quantity: 1, price_unit: 100, amount_subtotal: 100, amount_tax: 14, amount_total: 114, ...extra,
});
/** _cart_serialize (mf_lms_cart_call_handler.py:786-849), every key; the method's type and entry mode as :806-817 send them */
const ser = (c: FakeCart) => {
  const sum = (k: string) => c.lines.reduce((t, l) => t + (l[k] as number), 0);
  const m = METHODS.find((x) => x.id === c.method);
  return {
    id: c.id, name: `CART/${c.id}`, state: c.state, locked: LOCKED.includes(c.state), external_reference: 'auto-1-9-1',
    amount_untaxed: sum('amount_subtotal'), amount_tax: sum('amount_tax'), amount_total: sum('amount_total'),
    currency: { id: 1, code: 'EGP', symbol: 'ج.م' }, lines: c.lines, payment_reference: '', payment_method_id: c.method ?? false,
    payment_method_type: m?.method_type ?? '', card_entry_mode: m?.card_entry_mode ?? 'hosted', last_status_message: '',
    fulfilment_state: c.fulfilment_state ?? '', fulfilment_message: '', transaction_id: false, invoice_id: false, fawry_reference: 'FWR-1',
    ...serExtra,
  };
};
/** the states checkout_cart refuses as cart_locked (mf_lms_cart_call_handler.py:383-387) */
const FINISHED = ['paid', 'cancelled', 'cancel_confirmed', 'refunded', 'failed'];
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
/** _mf_serialize_payment_method (MOB call_process.py:61-81), every key */
const payMethod = (id: number, method_type: string, sequence: number, extra: { card_entry_mode?: string; image?: string } = {}) => ({
  id, name: `Method ${id}`, code: `M${id}`, method_type, card_entry_mode: 'hosted', instructions: `<p>Pay ${id}</p>`, image: PNG, sequence, ...extra,
});
/** in id order, with sequences that are not: Odoo sorts by (sequence, id) (call_process.py:47-59) */
const METHODS = [
  payMethod(1, 'creditcard', 3), payMethod(2, 'creditcard', 1, { card_entry_mode: 'native' }), payMethod(3, 'refcode', 5), payMethod(4, 'fawry_mwallet', 5),
  payMethod(5, 'fawry_myfawry', 2), payMethod(6, 'paymob_applepay', 0), payMethod(7, 'mobilewallet', 4), payMethod(8, 'tadrebwallet', 6),
  payMethod(9, 'tadrebcode', 7), payMethod(10, '', 8), payMethod(11, 'future_rail', 9), payMethod(12, 'creditcard', 1, { image: 'https://odoo.test/web/image/12' }),
];
const ok = (data: Body) => ({ code: 200, status: 'success', message: '', data });
const err = (code: number, error_key: string) => ({ code, status: 'error', error_key, message: 'x' });

let carts: FakeCart[] = [];
let nextCart = 50;
let nextLine = 8;
let sub: Body = SUB;
/** what cancel_cart_payment finds at the provider */
let provider: 'unpaid' | 'paid' = 'unpaid';
/** merged into the add_cart_line answer (undefined drops a key) */
let addExtra: Body = {};
/** merged into every serialized cart (undefined drops a key: an older Odoo) */
let serExtra: Body = {};
/** what a fresh init answers */
let initUrl = 'https://pay.test/fawry/1';
let initStatus = 'redirect';
/** while set, init_cart_payment answers only once it resolves: two POSTs overlap */
let hold: Promise<void> | null = null;
/** these callnames answer HTTP 502, before Odoo runs them (down) or after (lost): to the BFF both are a timeout */
let down = new Set<string>();
let lost = new Set<string>();
/** these callnames answer this error envelope */
let refuse: Record<string, Body> = {};
const calls: Body[] = [];
const byId = (id: unknown) => carts.find((c) => c.id === id);

const ODOO: Record<string, (d: Body) => Body> = {
  get_course_subscription_info: () => ok(sub),
  // the newest active cart; none: no `locked` key (mf_lms_cart_call_handler.py:519-540)
  get_cart_summary: () => {
    const c = carts.filter((x) => ACTIVE.includes(x.state)).at(-1);
    return ok(c
      ? { has_active_cart: true, cart_id: c.id, item_count: c.lines.length, amount_total: 0, currency_symbol: 'ج.م', currency_code: 'EGP', state: c.state, locked: LOCKED.includes(c.state) }
      : { has_active_cart: false, cart_id: false, item_count: 0, amount_total: 0, currency_symbol: '', currency_code: '', state: '' });
  },
  get_cart: (d) => {
    const c = byId(d['cart_id']);
    return c ? ok({ cart: ser(c) }) : err(404, 'invalid_cart');
  },
  add_cart_line: (d) => {
    let c = d['cart_id'] ? byId(d['cart_id']) : carts.find((x) => x.state === 'draft');
    if (d['cart_id'] && !c) return err(404, 'invalid_cart');
    if (c && c.state !== 'draft') return err(400, 'cart_locked');
    if (!c) {
      // a new draft cancels every other active cart, the provider unasked (mf_mobile_app_cart cart.py:274-293)
      for (const x of carts) if (ACTIVE.includes(x.state)) x.state = 'cancelled';
      carts.push((c = { id: nextCart++, state: 'draft', lines: [] }));
    }
    const added = line(nextLine, { item_type: d['item_type'], course_id: d['course_id'] ?? false, group_id: d['group_id'] ?? false, collection_id: d['collection_id'] ?? false });
    const key = (l: Body) => [l['item_type'], l['course_id'], l['group_id'], l['collection_id']].join();
    const dup = c.lines.find((l) => key(l) === key(added));
    if (!dup) {
      c.lines.push(added);
      nextLine++;
    }
    return ok({
      cart: ser(c), cart_id: c.id, state: c.state, item_count: c.lines.length, added_line_id: (dup ?? added)['id'], duplicate: !!dup,
      quantity_changed: false, replaced: false, message: '', ...addExtra,
    });
  },
  remove_cart_line: (d) => {
    const c = byId(d['cart_id']);
    if (!c) return err(404, 'invalid_cart');
    if (c.state !== 'draft') return err(400, 'cart_locked');
    // compared with == and never cast (mf_lms_cart_call_handler.py:336)
    const i = c.lines.findIndex((l) => l['id'] === d['line_id']);
    if (i < 0) return err(404, 'invalid_item');
    c.lines.splice(i, 1);
    return ok({ cart: ser(c) });
  },
  clear_cart: (d) => {
    const c = byId(d['cart_id']);
    if (!c) return err(404, 'invalid_cart');
    if (c.state !== 'draft') return err(400, 'cart_locked');
    c.lines = [];
    return ok({ cart: ser(c) });
  },
  // mf_lms_cart_call_handler.py:351-397: read-only; a draft, ready_for_payment or payment_pending cart lists its methods
  checkout_cart: (d) => {
    const c = byId(d['cart_id']);
    if (!c || d['moodle_user_id'] !== 77) return err(404, 'invalid_cart');
    if (!c.lines.length) return err(400, 'cart_empty');
    if (FINISHED.includes(c.state)) return err(400, 'cart_locked');
    return ok({ cart: ser(c), available_payment_methods: [...METHODS].sort((a, b) => a.sequence - b.sequence || a.id - b.id) });
  },
  // l.403-447: a draft only, then any method attached to the cart's services (all of METHODS here), whatever its type
  select_payment_method: (d) => {
    const c = byId(d['cart_id']);
    if (!c) return err(404, 'invalid_cart');
    if (c.state !== 'draft') return err(400, 'cart_locked');
    if (!d['payment_method_id']) return err(400, 'invalid_payload');
    if (!METHODS.some((m) => m.id === d['payment_method_id'])) return err(400, 'invalid_payment_method');
    c.method = d['payment_method_id'] as number;
    return ok({ cart: ser(c) });
  },
  // mf_lms_cart_payment_call_handler.py:410-545
  cancel_cart_payment: (d) => {
    const c = byId(d['cart_id']);
    if (!c) return err(404, 'invalid_cart');
    if (c.state === 'paid' || c.state === 'refunded') return ok({ cart: ser(c), outcome: 'paid_not_cancelled', message: 'x' });
    if (c.state !== 'ready_for_payment' && c.state !== 'payment_pending') return err(400, 'cannot_cancel');
    if (provider === 'paid') {
      Object.assign(c, { state: 'paid', fulfilment_state: 'enrolled' });
      return ok({ cart: ser(c), outcome: 'paid_not_cancelled', message: 'x' });
    }
    c.state = 'cancelled';
    return ok({ cart: ser(c), outcome: 'cancelled' });
  },
  // mf_lms_cart_payment_call_handler.py process_init_cart_payment (:130-235); a hosted card answers a redirect (payable_rail.py:340-345)
  init_cart_payment: (d) => {
    const c = byId(d['cart_id']);
    if (!c) return err(404, 'invalid_cart');
    if (!c.lines.length) return err(400, 'cart_empty');
    // the payload's method, else the cart's stored one; written before the resume branch (:174-191)
    const m = METHODS.find((x) => x.id === ((d['payment_method_id'] as number) || c.method));
    if (!m) return err(400, 'invalid_payment_method');
    c.method = m.id;
    // the hosted URL is one-shot (:688-697)
    if (c.state === 'payment_pending' && (c.tx === 'draft' || c.tx === 'pending') && m.method_type === 'creditcard') return err(400, 'cannot_resume');
    if (!d['idempotency_key']) return err(400, 'invalid_payload');
    if (c.state !== 'draft' && c.state !== 'ready_for_payment') return err(400, 'provider_error');
    Object.assign(c, { state: 'payment_pending', tx: 'draft' });
    return ok({ status: initStatus, redirect_url: initUrl, transaction_id: 900, cart: ser(c) });
  },
  // :282-348
  poll_cart_payment: (d) => {
    const c = byId(d['cart_id']);
    if (!c) return err(404, 'invalid_cart');
    return ok({
      cart: ser(c), transaction_state: c.tx ?? '', last_status_message: 'x', fulfilment_state: c.fulfilment_state ?? '', fulfilment_message: '',
      card_saved_needs_cvv: false,
    });
  },
  // mf_lms_cart_call_handler.py:546-640
  recreate_cart: (d) => {
    if (!d['failed_cart_id'] || !d['idempotency_key']) return err(400, 'invalid_payload');
    const c = byId(d['failed_cart_id']);
    if (!c) return err(404, 'invalid_cart');
    if (!['failed', 'cancelled', 'cancel_confirmed'].includes(c.state)) return err(400, 'cannot_recreate');
    for (const x of carts) if (ACTIVE.includes(x.state)) x.state = 'cancelled';
    const n: FakeCart = { id: nextCart++, state: 'draft', lines: c.lines.map((l) => ({ ...l, id: nextLine++ })) };
    carts.push(n);
    return ok({ cart: ser(n), recreated_from: c.id });
  },
};

const upstream: Server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (b: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    if (req.url === '/api/call') {
      const { callname, data } = JSON.parse(raw).params as { callname: string; data: Body };
      if (callname === 'device_id') return send({ jsonrpc: '2.0', result: { code: 200, status: 'success', data: { deviceToken: 'dev-1' } } });
      if (callname === 'resolve_moodle_credentials') return send({ jsonrpc: '2.0', result: { code: 200, status: 'success', ...CREDS } });
      calls.push({ callname, ...data });
      if (down.has(callname)) return res.writeHead(502).end();
      const reply = () => {
        const answer = refuse[callname] ?? ODOO[callname]?.(data);
        if (lost.has(callname)) return res.writeHead(502).end();
        return answer ? send({ jsonrpc: '2.0', result: answer }) : res.writeHead(500).end();
      };
      if (hold && callname === 'init_cart_payment') return void hold.then(reply);
      return reply();
    }
    const form = new URLSearchParams(raw);
    if (req.url === '/login/token.php') return send(form.get('password') === MOODLE_PW ? { token: 'mtok-1' } : { errorcode: 'invalidlogin' });
    if (req.url?.includes('wsfunction=core_webservice_get_site_info')) return send({ userid: 77, fullname: 'Student A' });
    return res.writeHead(404).end();
  });
});

let app: INestApplication;
let base = '';
let dbUp = false;
let me: ReturnType<typeof browser>;

/** A browser: keeps the session cookie, sends the CSRF header on every non-GET unless told not to. */
function browser() {
  let cookie = '';
  const go = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, csrf = true) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(method !== 'GET' && csrf ? { 'x-exam': '1' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.getSetCookie().at(-1)?.split(';')[0];
    if (set !== undefined) cookie = set.endsWith('=') ? '' : set;
    const text = await r.text();
    return { status: r.status, json: (text ? JSON.parse(text) : null) as Body & { code?: string; details?: Body } };
  };
  return {
    get: (p: string) => go('GET', p),
    post: (p: string, b: unknown, csrf?: boolean) => go('POST', p, b, csrf),
    put: (p: string, b: unknown, csrf?: boolean) => go('PUT', p, b, csrf),
    del: (p: string, csrf?: boolean) => go('DELETE', p, undefined, csrf),
  };
}

beforeAll(async () => {
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  process.env.ODOO_URL = url;
  process.env.MOODLE_URL = url;
  // before the app module loads and env() is cached; 127.0.0.1:3199 is the walk's fake Odoo
  process.env.PAY_HOSTS = 'pay.test,127.0.0.1:3199';
  const { dbReachable } = await import('./test-env.js');
  dbUp = await dbReachable();
  if (!dbUp) return;
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('../src/app.module.js');
  const { configureApp } = await import('../src/core/http/app-setup.js');
  const { CatalogService } = await import('../src/catalog/catalog.service.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  mod.get(CatalogService).offeredIds = async () => [102, 103];
  app = configureApp(mod.createNestApplication());
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  me = browser();
  expect((await me.post('/api/auth/login', { identifier: '01001234567', password: 'pw', mode: 'phone' })).status).toBe(200);
});

afterAll(async () => {
  await app?.close();
  await new Promise((r) => upstream.close(r));
});

beforeEach(() => {
  calls.length = 0;
  carts = [];
  nextCart = 50;
  nextLine = 8;
  sub = SUB;
  provider = 'unpaid';
  addExtra = {};
  serExtra = {};
  initUrl = 'https://pay.test/fawry/1';
  initStatus = 'redirect';
  hold = null;
  down = new Set();
  lost = new Set();
  refuse = {};
});

const names = () => calls.map((c) => c['callname']);
const sent = (callname: string) => calls.find((c) => c['callname'] === callname);
const draft42 = () => carts.push({ id: 42, state: 'draft', lines: [line(7)] });
const locked42 = (state = 'payment_pending') => carts.push({ id: 42, state, lines: [line(7)] });
const add = (b: Body) => me.post('/api/cart/lines', b);
const ONLINE4 = { course: 102, item_type: 'online_subscription', group_id: 4 };
/** a randomUUID() idempotency key */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const refusal = (r: { status: number; json: Body & { code?: string; details?: Body } }) => [r.status, r.json.code, r.json.details];

describe('cart: session and CSRF', () => {
  it('needs a logged-in student', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await browser().get('/api/cart');
    expect([r.status, r.json.code]).toEqual([401, 'login_required']);
    expect(calls).toEqual([]);
  });

  it('refuses a POST or a DELETE without the X-Exam header', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    for (const r of [await me.post('/api/cart/lines', ONLINE4, false), await me.del('/api/cart/42/lines/7', false), await me.del('/api/cart/42/lines', false)]) {
      expect([r.status, r.json.code]).toEqual([403, 'csrf_header_missing']);
    }
    expect(calls).toEqual([]);
  });
});

describe('cart: reads', () => {
  it('no cart: no get_cart, a null cart and a count of 0', async (ctx) => {
    if (!dbUp) return ctx.skip();
    expect((await me.get('/api/cart')).json).toEqual({ cart: null });
    expect(names()).toEqual(['get_cart_summary']);
    expect((await me.get('/api/cart/summary')).json).toEqual({ item_count: 0 });
  });

  it("the summary's cart, only the keys the drawer draws, for the session's student, in the page's language", async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    const r = await me.get('/api/cart?lang=en');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      cart: {
        id: 42, state: 'draft', locked: false, amount_untaxed: 100, amount_tax: 14, amount_total: 114, currency: { symbol: 'ج.م' },
        lines: [{ id: 7, item_type: 'online_subscription', description: 'Online Subscription — Course 102 · Sat', quantity: 1, amount_total: 114 }],
        payment_method_id: false, payment_method_type: '', card_entry_mode: 'hosted', fulfilment_state: '', fawry_reference: 'FWR-1', web_resumable: false,
      },
    });
    expect(sent('get_cart')).toMatchObject({ cart_id: 42, moodle_user_id: 77, lang: 'en_US' });
    expect((await me.get('/api/cart/summary')).json).toEqual({ item_count: 1 });
    expect(calls.every((c) => c['moodle_user_id'] === 77)).toBe(true);
  });

  it('a summary Odoo cannot answer is 502 upstream_unavailable', async (ctx) => {
    if (!dbUp) return ctx.skip();
    down.add('get_cart_summary');
    for (const r of [await me.get('/api/cart/summary'), await me.get('/api/cart')]) expect([r.status, r.json.code]).toEqual([502, 'upstream_unavailable']);
  });
});

describe('cart: add', () => {
  it('a group row of the online subscription: its Odoo course id and group, no cart_id without a draft', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await add(ONLINE4);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      cart: {
        id: 50, state: 'draft', locked: false, amount_untaxed: 100, amount_tax: 14, amount_total: 114, currency: { symbol: 'ج.م' }, lines: [expect.objectContaining({ id: 8 })],
        payment_method_id: false, payment_method_type: '', card_entry_mode: 'hosted', fulfilment_state: '', fawry_reference: 'FWR-1', web_resumable: false,
      },
      duplicate: false, quantity_changed: false, replaced: false,
    });
    expect(sent('get_course_subscription_info')).toMatchObject({ moodle_course_id: 102, moodle_user_id: 77 });
    const a = sent('add_cart_line')!;
    expect(a).toMatchObject({ item_type: 'online_subscription', course_id: 900, group_id: 4, moodle_user_id: 77 });
    expect(a).not.toHaveProperty('cart_id');
    expect(a).not.toHaveProperty('quantity');
  });

  it('the single price row sends no group; fees by group; a bundle as collection_id alone', async (ctx) => {
    if (!dbUp) return ctx.skip();
    sub = { ...SUB, show_price: true, price: { online_amount: 100, tax_amount: 14, total_amount: 114, currency_symbol: 'ج.م' } };
    for (const b of [{ course: 102, item_type: 'online_subscription' }, { course: 102, item_type: 'online_subscription', group_id: null }]) {
      calls.length = 0;
      expect((await add(b)).status).toBe(200);
      expect(sent('add_cart_line')).not.toHaveProperty('group_id');
      expect(sent('add_cart_line')).toMatchObject({ item_type: 'online_subscription', course_id: 900 });
    }
    calls.length = 0;
    expect((await add({ course: 102, item_type: 'fees_collection', group_id: 4 })).status).toBe(200);
    expect(sent('add_cart_line')).toMatchObject({ item_type: 'fees_collection', course_id: 900, group_id: 4, cart_id: 50 });
    calls.length = 0;
    expect((await add({ course: 102, item_type: 'course_bundle', bundle_id: 3 })).status).toBe(200);
    const a = sent('add_cart_line')!;
    expect(a).toMatchObject({ item_type: 'course_bundle', collection_id: 3 });
    expect(a).not.toHaveProperty('course_id');
  });

  it('the summary\'s unlocked draft goes as cart_id (E2); Odoo\'s flags pass through', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    addExtra = { duplicate: true, quantity_changed: true, replaced: true };
    const r = await add(ONLINE4);
    expect(sent('add_cart_line')).toMatchObject({ cart_id: 42 });
    expect([r.json['duplicate'], r.json['quantity_changed'], r.json['replaced']]).toEqual([true, true, true]);
  });

  it('an answer without quantity_changed and replaced (older Odoo): both false', async (ctx) => {
    if (!dbUp) return ctx.skip();
    addExtra = { quantity_changed: undefined, replaced: undefined };
    const r = await add(ONLINE4);
    expect(r.status).toBe(200);
    expect([r.json['duplicate'], r.json['quantity_changed'], r.json['replaced']]).toEqual([false, false, false]);
  });

  it('a row not offered to this student is 409 invalid_item, and nothing is added', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const off = { ...SUB, enable_online_subscriptions: false };
    const cases: [Body, Body][] = [
      [SUB, { ...ONLINE4, group_id: 5 }],
      [SUB, { course: 102, item_type: 'online_subscription' }], // no single price
      [off, ONLINE4], // online subscriptions off (mf_lms_cart cart.py:878-881)
      [SUB, { course: 102, item_type: 'fees_collection', group_id: 5 }],
      [{ ...SUB, show_fees_collection: false, fees_collection_prices: [] }, { course: 102, item_type: 'fees_collection', group_id: 4 }],
      [SUB, { course: 102, item_type: 'course_bundle', bundle_id: 9 }],
      [SUB, { course: 102, item_type: 'course_bundle', bundle_id: 4 }], // no published price
      [SUB, { course: 102, item_type: 'course_bundle' }],
    ];
    for (const [s, b] of cases) {
      sub = s;
      const r = await add(b);
      expect([r.status, r.json.code, r.json.details], JSON.stringify(b)).toEqual([409, 'conflict', { reason: 'invalid_item' }]);
    }
    expect(names()).not.toContain('add_cart_line');
  });

  it('a course not chosen is 404 with no Odoo call; a body naming ids, a cart or a quantity is 422', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const r = await add({ ...ONLINE4, course: 106 });
    expect([r.status, r.json.code]).toEqual([404, 'not_found']);
    for (const extra of [{ moodle_user_id: 78 }, { course_id: 1 }, { cart_id: 42 }, { quantity: 2 }, { discard: true }]) {
      expect((await add({ ...ONLINE4, ...extra })).status, JSON.stringify(extra)).toBe(422);
    }
    expect((await add({ course: 102, item_type: 'gift' })).status).toBe(422);
    expect(calls).toEqual([]);
  });

  it('refusals: a keyed 4xx is 409 with the key, a 500 envelope 502, a failed write 503 in doubt, an odd info 502', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const status = async () => {
      const r = await add(ONLINE4);
      return [r.status, r.json.code, r.json.details];
    };
    refuse = { add_cart_line: err(400, 'cart_locked') };
    expect(await status()).toEqual([409, 'conflict', { reason: 'cart_locked' }]);
    refuse = { add_cart_line: err(500, 'server_error') };
    expect(await status()).toEqual([502, 'upstream_error', { reason: 'server_error' }]);
    refuse = { get_course_subscription_info: err(404, 'invalid_course') };
    expect(await status()).toEqual([409, 'conflict', { reason: 'invalid_course' }]);
    refuse = {};
    down.add('add_cart_line');
    expect(await status()).toEqual([503, 'upstream_in_doubt', undefined]);
    down = new Set(['get_cart_summary']);
    expect(await status()).toEqual([502, 'upstream_unavailable', undefined]);
    down = new Set();
    sub = { ...SUB, course: null };
    expect(await status()).toEqual([502, 'upstream_error', undefined]);
  });
});

describe('cart: a locked cart (a payment in flight)', () => {
  it('without a confirmation: 409 payment_in_progress naming the cart; nothing cancelled or added', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42();
    const r = await add(ONLINE4);
    expect([r.status, r.json.code, r.json.details]).toEqual([409, 'conflict', { reason: 'payment_in_progress', cart_id: 42 }]);
    expect(names()).not.toContain('cancel_cart_payment');
    expect(names()).not.toContain('add_cart_line');
    expect(carts[0]!.state).toBe('payment_pending');
  });

  it('confirmed: cancel_cart_payment for that cart, then the add on a new draft (no cart_id)', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42('ready_for_payment');
    const r = await add({ ...ONLINE4, discard: 42 });
    expect(r.status).toBe(200);
    expect(names().slice(-2)).toEqual(['cancel_cart_payment', 'add_cart_line']);
    expect(sent('cancel_cart_payment')).toMatchObject({ cart_id: 42, moodle_user_id: 77 });
    expect(sent('add_cart_line')).not.toHaveProperty('cart_id');
    expect((r.json['cart'] as Body)['id']).toBe(50);
  });

  it('the provider says paid: 409 cart_paid with the states, nothing added', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42();
    provider = 'paid';
    const r = await add({ ...ONLINE4, discard: 42 });
    expect([r.status, r.json.details]).toEqual([409, { reason: 'cart_paid', state: 'paid', fulfilment_state: 'enrolled' }]);
    expect(names()).not.toContain('add_cart_line');
  });

  it('a refused cancel with the cart still pending, or no answer at all: 409 cancel_failed, nothing added', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42();
    refuse = { cancel_cart_payment: err(400, 'cannot_cancel') };
    let r = await add({ ...ONLINE4, discard: 42 });
    expect([r.status, r.json.details]).toEqual([409, { reason: 'cancel_failed' }]);
    expect(names().slice(-2)).toEqual(['cancel_cart_payment', 'get_cart']);
    refuse = {};
    down = new Set(['cancel_cart_payment', 'get_cart']);
    r = await add({ ...ONLINE4, discard: 42 });
    expect([r.status, r.json.details]).toEqual([409, { reason: 'cancel_failed' }]);
    expect(names()).not.toContain('add_cart_line');
    expect(carts[0]!.state).toBe('payment_pending');
  });

  it('a cancel whose answer is lost while the provider found the payment made: cart_paid, not cancel_failed', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42();
    provider = 'paid';
    lost.add('cancel_cart_payment');
    const r = await add({ ...ONLINE4, discard: 42 });
    expect([r.status, r.json.details]).toEqual([409, { reason: 'cart_paid', state: 'paid', fulfilment_state: 'enrolled' }]);
    expect(names().slice(-2)).toEqual(['cancel_cart_payment', 'get_cart']);
    expect(names()).not.toContain('add_cart_line');
  });

  it('the confirmed cart was paid before the confirmation came back: cart_paid from its state, no cancel, no add', async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 42, state: 'paid', fulfilment_state: 'enrolled', lines: [line(7)] });
    const r = await add({ ...ONLINE4, discard: 42 });
    expect([r.status, r.json.details]).toEqual([409, { reason: 'cart_paid', state: 'paid', fulfilment_state: 'enrolled' }]);
    expect(sent('get_cart')).toMatchObject({ cart_id: 42, moodle_user_id: 77 });
    expect(names()).not.toContain('cancel_cart_payment');
    expect(names()).not.toContain('add_cart_line');
  });

  it('the confirmed cart was cancelled elsewhere: the add goes ahead', async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 42, state: 'cancelled', lines: [line(7)] });
    expect((await add({ ...ONLINE4, discard: 42 })).status).toBe(200);
    expect(names()).not.toContain('cancel_cart_payment');
  });

  it('the confirmed cart was cancelled elsewhere and a new draft is open: the add names that draft (E2)', async (ctx) => {
    if (!dbUp) return ctx.skip();
    // without cart_id a payment started on the draft meanwhile would be cancelled, the provider unasked (cart.py:274-293)
    carts.push({ id: 42, state: 'cancelled', lines: [line(7)] }, { id: 50, state: 'draft', lines: [] });
    expect((await add({ ...ONLINE4, discard: 42 })).status).toBe(200);
    expect(sent('add_cart_line')).toMatchObject({ cart_id: 50 });
    expect(names()).not.toContain('cancel_cart_payment');
  });

  it('another cart is locked now: a new confirmation for it, nothing cancelled', async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 42, state: 'cancelled', lines: [] }, { id: 43, state: 'payment_pending', lines: [line(7)] });
    const r = await add({ ...ONLINE4, discard: 42 });
    expect([r.status, r.json.details]).toEqual([409, { reason: 'payment_in_progress', cart_id: 43 }]);
    expect(names()).not.toContain('cancel_cart_payment');
    expect(names()).not.toContain('add_cart_line');
  });

  it('a row Odoo would refuse: 409 invalid_item before any cancel', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42();
    expect((await add({ course: 102, item_type: 'course_bundle', bundle_id: 4, discard: 42 })).json.details).toEqual({ reason: 'invalid_item' });
    sub = { ...SUB, enable_online_subscriptions: false };
    expect((await add({ ...ONLINE4, discard: 42 })).json.details).toEqual({ reason: 'invalid_item' });
    expect(names()).not.toContain('cancel_cart_payment');
    expect(carts[0]!.state).toBe('payment_pending');
  });
});

describe('cart: remove and clear', () => {
  it('send the ids as numbers with the session\'s student, and answer the cart', async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 42, state: 'draft', lines: [line(7), line(9, { group_id: 5 })] });
    let r = await me.del('/api/cart/42/lines/7?lang=en');
    expect(r.status).toBe(200);
    expect(sent('remove_cart_line')).toMatchObject({ cart_id: 42, line_id: 7, moodle_user_id: 77 });
    expect(((r.json['cart'] as Body)['lines'] as Body[]).map((l) => l['id'])).toEqual([9]);
    r = await me.del('/api/cart/42/lines');
    expect(r.status).toBe(200);
    expect(sent('clear_cart')).toMatchObject({ cart_id: 42, moodle_user_id: 77 });
    expect((r.json['cart'] as Body)['lines']).toEqual([]);
  });

  it('a locked cart or a line gone is 409 with the key; ids that are not numbers are 422', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42();
    expect((await me.del('/api/cart/42/lines/7')).json.details).toEqual({ reason: 'cart_locked' });
    expect((await me.del('/api/cart/42/lines')).json.details).toEqual({ reason: 'cart_locked' });
    carts[0]!.state = 'draft';
    expect((await me.del('/api/cart/42/lines/8')).json.details).toEqual({ reason: 'invalid_item' });
    calls.length = 0;
    for (const p of ['/api/cart/x/lines', '/api/cart/42/lines/x', '/api/cart/0/lines', '/api/cart/42/lines/1.5']) expect((await me.del(p)).status, p).toBe(422);
    expect(calls).toEqual([]);
  });
});

describe('cart: checkout', () => {
  const pick = (id: unknown, cart = 42) => me.put(`/api/cart/${cart}/method`, { method: id });

  it("a draft: the web methods only, in Odoo's (sequence, id) order, projected, an image only as a data URI", async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    const r = await me.get('/api/cart/checkout?lang=en');
    expect(r.status).toBe(200);
    expect((r.json['cart'] as Body)['id']).toBe(42);
    // F5(ii): the hosted cards only, until P4 adds a rail with its pay page
    expect(r.json['methods']).toEqual([12, 1].map((id) => ({
      id, name: `Method ${id}`, method_type: METHODS.find((m) => m.id === id)!.method_type, instructions: `<p>Pay ${id}</p>`, image: id === 12 ? '' : PNG,
    })));
    expect(names()).toEqual(['get_cart_summary', 'checkout_cart']);
    expect(sent('checkout_cart')).toMatchObject({ cart_id: 42, moodle_user_id: 77, lang: 'en_US' });
  });

  it('no active cart: no cart, no methods, no checkout_cart', async (ctx) => {
    if (!dbUp) return ctx.skip();
    expect((await me.get('/api/cart/checkout')).json).toEqual({ cart: null, methods: [] });
    expect(names()).toEqual(['get_cart_summary']);
  });

  it('a payment_pending cart is listed, locked', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42();
    const r = await me.get('/api/cart/checkout');
    expect([r.status, (r.json['cart'] as Body)['locked']]).toEqual([200, true]);
  });

  it("refusals: an empty cart is cart_empty; checkout_cart's invalid_cart and cart_locked (a finished cart) are invalid_cart", async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 42, state: 'draft', lines: [] });
    expect(refusal(await me.get('/api/cart/checkout'))).toEqual([409, 'conflict', { reason: 'cart_empty' }]);
    refuse = { checkout_cart: err(404, 'invalid_cart') };
    expect(refusal(await me.get('/api/cart/checkout'))).toEqual([409, 'conflict', { reason: 'invalid_cart' }]);
    refuse = { checkout_cart: err(400, 'cart_locked') };
    expect(refusal(await me.get('/api/cart/checkout'))).toEqual([409, 'conflict', { reason: 'invalid_cart' }]);
  });

  it('checkout_cart down is 502 upstream_unavailable: a read, not in doubt', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    down.add('checkout_cart');
    expect(refusal(await me.get('/api/cart/checkout'))).toEqual([502, 'upstream_unavailable', undefined]);
  });

  it("a web method on a draft: re-read, then select_payment_method with the session's student", async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    const r = await pick(1);
    expect(r.status).toBe(200);
    expect((r.json['cart'] as Body)['id']).toBe(42);
    expect(names()).toEqual(['checkout_cart', 'select_payment_method']);
    expect(sent('select_payment_method')).toMatchObject({ cart_id: 42, payment_method_id: 1, moodle_user_id: 77 });
    expect(carts[0]!.method).toBe(1);
  });

  it('a method the web does not offer (native card, the P4 rails, Apple Pay, wallet, code, empty, unknown, absent): 409, no select', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    for (const id of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 99]) {
      calls.length = 0;
      expect(refusal(await pick(id)), String(id)).toEqual([409, 'conflict', { reason: 'invalid_payment_method' }]);
      expect(names()).toEqual(['checkout_cart']);
    }
    expect(carts[0]!.method).toBeUndefined();
  });

  it('a body naming the student or the cart, a method that is not a number, no method, or a cart id that is not one: 422', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    for (const b of [{ method: 3, moodle_user_id: 1 }, { method: 3, cart_id: 42 }, { method: '3' }, {}]) {
      expect((await me.put('/api/cart/42/method', b)).status, JSON.stringify(b)).toBe(422);
    }
    for (const p of ['/api/cart/x/method', '/api/cart/0/method']) expect((await me.put(p, { method: 3 })).status, p).toBe(422);
    expect(calls).toEqual([]);
  });

  it('a cart that is not a draft, with a web method or a dropped one: 409 cart_locked with its state, no select', async (ctx) => {
    if (!dbUp) return ctx.skip();
    for (const state of ['payment_pending', 'ready_for_payment']) {
      carts = [];
      calls.length = 0;
      locked42(state);
      expect(refusal(await pick(1))).toEqual([409, 'conflict', { reason: 'cart_locked', state }]);
      expect(names()).toEqual(['checkout_cart']);
      calls.length = 0;
      expect(refusal(await pick(2))).toEqual([409, 'conflict', { reason: 'cart_locked', state }]);
      expect(names()).toEqual(['checkout_cart']);
    }
  });

  it('a finished cart (superseded, or paid): 409 invalid_cart without a state, no select', async (ctx) => {
    if (!dbUp) return ctx.skip();
    for (const old of [[{ id: 42, state: 'cancelled', lines: [line(7)] }, { id: 50, state: 'draft', lines: [line(8)] }], [{ id: 42, state: 'paid', lines: [line(7)] }]]) {
      carts = old;
      calls.length = 0;
      expect(refusal(await pick(3))).toEqual([409, 'conflict', { reason: 'invalid_cart' }]);
      expect(names()).toEqual(['checkout_cart']);
    }
  });

  it("Odoo's own refusal of the select (the cart left draft after the re-read): cart_locked without a state", async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    refuse = { select_payment_method: err(400, 'cart_locked') };
    expect(refusal(await pick(1))).toEqual([409, 'conflict', { reason: 'cart_locked' }]);
  });

  it('a select lost after Odoo ran it: 503 upstream_in_doubt', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    lost.add('select_payment_method');
    expect(refusal(await pick(1))).toEqual([503, 'upstream_in_doubt', undefined]);
    expect(carts[0]!.method).toBe(1);
  });

  it('the PUT needs the X-Exam header; both routes need a session, with no Odoo call', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    const r = await me.put('/api/cart/42/method', { method: 3 }, false);
    expect([r.status, r.json.code]).toEqual([403, 'csrf_header_missing']);
    for (const x of [await browser().get('/api/cart/checkout'), await browser().put('/api/cart/42/method', { method: 3 })]) {
      expect([x.status, x.json.code]).toEqual([401, 'login_required']);
    }
    expect(calls).toEqual([]);
  });
});

describe('cart: pay (P3)', () => {
  const pay = (b: unknown) => me.post('/api/cart/42/pay', b);
  const inits = () => calls.filter((c) => c['callname'] === 'init_cart_payment');
  /** cart 42 with the hosted card (method 1) stored */
  const hosted42 = (state: string, extra: Partial<FakeCart> = {}) => carts.push({ id: 42, state, method: 1, lines: [line(7)], ...extra });

  it('gate (a): no method, a method that is not a number, or a body naming the cart or the Odoo key: 422, no Odoo call', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    for (const b of [{}, { method: '1' }, { method: 1, cart_id: 42 }, { method: 1, payment_method_id: 1 }]) {
      expect((await pay(b)).status, JSON.stringify(b)).toBe(422);
    }
    expect(calls).toEqual([]);
  });

  it('gate (b): a method the web does not offer is 409 invalid_payment_method after checkout_cart, with no init', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    for (const id of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 99]) {
      calls.length = 0;
      expect(refusal(await pay({ method: id })), String(id)).toEqual([409, 'conflict', { reason: 'invalid_payment_method' }]);
      expect(names()).toEqual(['checkout_cart']);
    }
  });

  it('gate (c): init always names the picked method, not the stored one, with a UUID key; the answer is the redirect and the locked cart, nothing more', async (ctx) => {
    if (!dbUp) return ctx.skip();
    // the app's native card, stored on a draft: Odoo's init would fall back to it (D6)
    carts.push({ id: 42, state: 'draft', method: 2, lines: [line(7)] });
    const r = await pay({ method: 1 });
    expect(r.status).toBe(200);
    expect(names()).toEqual(['checkout_cart', 'init_cart_payment']);
    expect(sent('init_cart_payment')).toMatchObject({ cart_id: 42, payment_method_id: 1, moodle_user_id: 77 });
    expect(sent('init_cart_payment')!['idempotency_key']).toMatch(UUID);
    expect(Object.keys(r.json).sort()).toEqual(['cart', 'redirect_url', 'status']);
    expect(r.json).toMatchObject({ status: 'redirect', redirect_url: 'https://pay.test/fawry/1', cart: { id: 42, state: 'payment_pending', locked: true, web_resumable: true } });
  });

  it("gate (d): a locked cart with another stored method (the app's payment) is 409 payment_in_progress, with no init", async (ctx) => {
    if (!dbUp) return ctx.skip();
    for (const state of ['payment_pending', 'ready_for_payment']) {
      carts = [{ id: 42, state, method: 2, lines: [line(7)] }];
      calls.length = 0;
      expect(refusal(await pay({ method: 1 })), state).toEqual([409, 'conflict', { reason: 'payment_in_progress', cart_id: 42 }]);
      expect(names()).toEqual(['checkout_cart']);
      expect(carts[0]!.method).toBe(2);
    }
  });

  it("a pending hosted card with the same method reaches Odoo, whose cannot_resume comes back as 409", async (ctx) => {
    if (!dbUp) return ctx.skip();
    hosted42('payment_pending', { tx: 'draft' });
    expect(refusal(await pay({ method: 1 }))).toEqual([409, 'conflict', { reason: 'cannot_resume' }]);
    expect(inits()).toHaveLength(1);
  });

  it('one init per cart at a time: an overlapping POST is 409 payment_in_progress, and the lock is freed after the answer', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    let release = () => {};
    hold = new Promise<void>((r) => (release = r));
    const both = [pay({ method: 1 }), pay({ method: 1 })];
    // the other one waits on Odoo's init, so the first to answer is the refused one
    expect(refusal(await Promise.race(both))).toEqual([409, 'conflict', { reason: 'payment_in_progress', cart_id: 42 }]);
    release();
    expect((await Promise.all(both)).map((r) => r.status).sort()).toEqual([200, 409]);
    expect(inits()).toHaveLength(1);
    hold = null;
    calls.length = 0;
    await pay({ method: 1 });
    expect(names()[0]).toBe('checkout_cart');
  });

  it('a new idempotency key per init', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    refuse = { init_cart_payment: err(400, 'provider_error') };
    expect(refusal(await pay({ method: 1 }))).toEqual([409, 'conflict', { reason: 'provider_error' }]);
    refuse = {};
    expect((await pay({ method: 1 })).status).toBe(200);
    const [a, b] = inits().map((c) => c['idempotency_key']);
    expect([a, b]).toEqual([expect.stringMatching(UUID), expect.stringMatching(UUID)]);
    expect(a).not.toBe(b);
  });

  it('a redirect URL the browser must not open is 502 upstream_error; the cart Odoo locked then reads pending and resumable', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const cases: [string, number][] = [
      ['javascript:alert(1)', 502], ['data:text/html,x', 502], ['', 502], ['http://127.0.0.1:3199/x', 200], ['https://evil.test/x', 502],
    ];
    for (const [url, status] of cases) {
      carts = [];
      draft42();
      initUrl = url;
      const r = await pay({ method: 1 });
      expect([r.status, r.json.code], url).toEqual(status === 200 ? [200, undefined] : [502, 'upstream_error']);
    }
    // the last case (a host outside PAY_HOSTS): the page offers Cancel payment
    expect((await me.get('/api/cart')).json['cart']).toMatchObject({ id: 42, state: 'payment_pending', web_resumable: true });
  });

  it('an init status other than redirect (a native 3-D Secure resume, a wallet paid) is 502, and no URL reaches the browser', async (ctx) => {
    if (!dbUp) return ctx.skip();
    initUrl = 'https://pay.test/3ds';
    for (const st of ['redirect_3ds', 'paid']) {
      carts = [];
      draft42();
      initStatus = st;
      const r = await pay({ method: 1 });
      expect([r.status, r.json.code], st).toEqual([502, 'upstream_error']);
      expect(JSON.stringify(r.json)).not.toContain('pay.test/3ds');
    }
  });

  it("Odoo's init refusals pass through by key; a lost init is 503 in doubt", async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    const cases: [Body, unknown[]][] = [
      [err(409, 'already_subscribed'), [409, 'conflict', { reason: 'already_subscribed' }]],
      [err(403, 'device_mismatch'), [409, 'conflict', { reason: 'device_mismatch' }]],
      [err(502, 'provider_error'), [502, 'upstream_error', { reason: 'provider_error' }]],
    ];
    for (const [e, want] of cases) {
      refuse = { init_cart_payment: e };
      expect(refusal(await pay({ method: 1 })), String(e['error_key'])).toEqual(want);
    }
    refuse = {};
    lost.add('init_cart_payment');
    expect(refusal(await pay({ method: 1 }))).toEqual([503, 'upstream_in_doubt', undefined]);
  });
});

describe('cart: poll, cancel, recreate and the cart by id (P3)', () => {
  const post = (what: string) => me.post(`/api/cart/42/${what}`, undefined);

  it('poll: poll_cart_payment for the cart, answered as the projected cart (no status message); a lost poll is 503 in doubt', async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 42, state: 'payment_pending', method: 1, tx: 'pending', lines: [line(7)] });
    const r = await me.post('/api/cart/42/poll?lang=en', undefined);
    expect(r.status).toBe(200);
    expect(names()).toEqual(['poll_cart_payment']);
    expect(sent('poll_cart_payment')).toMatchObject({ cart_id: 42, moodle_user_id: 77, lang: 'en_US' });
    expect(r.json).toEqual({
      cart: {
        id: 42, state: 'payment_pending', locked: true, amount_untaxed: 100, amount_tax: 14, amount_total: 114, currency: { symbol: 'ج.م' },
        lines: [expect.objectContaining({ id: 7 })],
        payment_method_id: 1, payment_method_type: 'creditcard', card_entry_mode: 'hosted', fulfilment_state: '', fawry_reference: 'FWR-1', web_resumable: true,
      },
    });
    lost.add('poll_cart_payment');
    expect(refusal(await post('poll'))).toEqual([503, 'upstream_in_doubt', undefined]);
  });

  it('web_resumable: only a pending hosted card (F5(ii)); a native card, a P4 rail or no method is false', async (ctx) => {
    if (!dbUp) return ctx.skip();
    for (const [method, want] of [[1, true], [2, false], [3, false], [0, false]] as const) {
      carts = [{ id: 42, state: method ? 'payment_pending' : 'draft', ...(method ? { method } : {}), lines: [line(7)] }];
      expect((await me.get('/api/cart')).json['cart'], String(method)).toMatchObject({ web_resumable: want });
    }
  });

  it('cancel: cancel_cart_payment only, the outcome from the state; a refused cancel reads the cart, and no answer is pending', async (ctx) => {
    if (!dbUp) return ctx.skip();
    locked42();
    expect((await post('cancel')).json).toEqual({ outcome: 'go' });
    expect(names()).toEqual(['cancel_cart_payment']);
    carts = [];
    locked42();
    provider = 'paid';
    expect((await post('cancel')).json).toEqual({ outcome: 'paid' });
    carts = [];
    locked42();
    refuse = { cancel_cart_payment: err(400, 'cannot_cancel') };
    down.add('get_cart');
    expect((await post('cancel')).json).toEqual({ outcome: 'pending' });
    refuse = {};
    down = new Set();
    carts = [];
    draft42();
    calls.length = 0;
    expect((await post('cancel')).json).toEqual({ outcome: 'pending' });
    expect(names()).toEqual(['cancel_cart_payment', 'get_cart']);
  });

  it('recreate: a failed cart gets a new draft; refused while another cart is locked, and for a cart Odoo will not recreate', async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 42, state: 'failed', lines: [line(7)] });
    const r = await post('recreate');
    expect(r.status).toBe(200);
    expect(names()).toEqual(['get_cart_summary', 'recreate_cart']);
    expect(sent('recreate_cart')).toMatchObject({ failed_cart_id: 42, moodle_user_id: 77 });
    expect(sent('recreate_cart')!['idempotency_key']).toMatch(UUID);
    expect(Object.keys(r.json)).toEqual(['cart']);
    expect(r.json['cart']).toMatchObject({ id: 50, state: 'draft', locked: false, lines: [expect.objectContaining({ item_type: 'online_subscription' })] });
    // a new draft would cancel the live payment without asking the provider (mf_mobile_app_cart cart.py:274-293)
    carts = [{ id: 42, state: 'failed', lines: [line(7)] }, { id: 43, state: 'payment_pending', method: 1, lines: [line(9)] }];
    calls.length = 0;
    expect(refusal(await post('recreate'))).toEqual([409, 'conflict', { reason: 'payment_in_progress', cart_id: 43 }]);
    expect(names()).toEqual(['get_cart_summary']);
    // a summary Odoo cannot answer refuses: recreate_cart could cancel that live payment unasked
    down = new Set(['get_cart_summary']);
    expect(refusal(await post('recreate'))).toEqual([502, 'upstream_unavailable', undefined]);
    down = new Set();
    expect(carts[1]!.state).toBe('payment_pending');
    carts = [];
    draft42();
    expect(refusal(await post('recreate'))).toEqual([409, 'conflict', { reason: 'cannot_recreate' }]);
  });

  it('recreate is refused while a web init is in flight: Odoo commits it only after Fawry answers, so the summary still reads a draft', async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 41, state: 'failed', lines: [line(9)] });
    draft42();
    let release = () => {};
    hold = new Promise<void>((r) => (release = r));
    const p = me.post('/api/cart/42/pay', { method: 1 });
    await vi.waitFor(() => expect(names()).toContain('init_cart_payment'));
    expect(refusal(await me.post('/api/cart/41/recreate', undefined))).toEqual([409, 'conflict', { reason: 'payment_in_progress', cart_id: 42 }]);
    expect(names()).not.toContain('recreate_cart');
    release();
    expect((await p).status).toBe(200);
    hold = null;
  });

  it('GET /api/cart/:id reads a cart that is no longer active (the result page); summary and checkout keep their routes', async (ctx) => {
    if (!dbUp) return ctx.skip();
    carts.push({ id: 42, state: 'paid', fulfilment_state: 'enrolled', method: 1, lines: [line(7)] });
    const r = await me.get('/api/cart/42?lang=en');
    expect(r.status).toBe(200);
    expect(r.json['cart']).toMatchObject({ id: 42, state: 'paid', fulfilment_state: 'enrolled', fawry_reference: 'FWR-1' });
    expect(sent('get_cart')).toMatchObject({ cart_id: 42, moodle_user_id: 77, lang: 'en_US' });
    expect(refusal(await me.get('/api/cart/43'))).toEqual([409, 'conflict', { reason: 'invalid_cart' }]);
    calls.length = 0;
    expect((await me.get('/api/cart/summary')).json).toEqual({ item_count: 0 });
    expect((await me.get('/api/cart/checkout')).json).toEqual({ cart: null, methods: [] });
    expect(names()).toEqual(['get_cart_summary', 'get_cart_summary']);
    for (const p of ['/api/cart/x', '/api/cart/0']) expect((await me.get(p)).status, p).toBe(422);
  });

  it('pay, poll, cancel and recreate need the X-Exam header; they and the read by id need a session; no Odoo call', async (ctx) => {
    if (!dbUp) return ctx.skip();
    draft42();
    for (const p of ['pay', 'poll', 'cancel', 'recreate']) {
      const r = await me.post(`/api/cart/42/${p}`, { method: 1 }, false);
      expect([r.status, r.json.code], p).toEqual([403, 'csrf_header_missing']);
      const x = await browser().post(`/api/cart/42/${p}`, { method: 1 });
      expect([x.status, x.json.code], p).toEqual([401, 'login_required']);
    }
    expect((await browser().get('/api/cart/42')).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("an older Odoo's cart without the payment fields fails closed: defaults, not resumable, and no init", async (ctx) => {
    if (!dbUp) return ctx.skip();
    // the cart the resumable test reads as true and the cannot_resume test sends to init
    carts.push({ id: 42, state: 'payment_pending', method: 1, tx: 'draft', lines: [line(7)] });
    serExtra = { payment_method_id: undefined, payment_method_type: undefined, card_entry_mode: undefined, fulfilment_state: undefined, fawry_reference: undefined };
    const r = await me.get('/api/cart');
    expect(r.status).toBe(200);
    expect(r.json['cart']).toMatchObject({ payment_method_id: false, payment_method_type: '', card_entry_mode: '', fulfilment_state: '', fawry_reference: '', web_resumable: false });
    calls.length = 0;
    expect(refusal(await me.post('/api/cart/42/pay', { method: 1 }))).toEqual([409, 'conflict', { reason: 'payment_in_progress', cart_id: 42 }]);
    expect(names()).not.toContain('init_cart_payment');
  });
});
