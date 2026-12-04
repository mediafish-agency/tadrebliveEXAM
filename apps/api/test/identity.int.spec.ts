/**
 * The identity routes over HTTP (M2) against fake Odoo and Moodle servers and the local Postgres: registration,
 * login with multi-account, forgot password, change password, logout. Proves what 05 §3 asks: one login error for
 * an unknown identifier and a wrong password, the OTP and login limits, Turnstile, strict bodies, and that Odoo's
 * tokens and the Moodle password never reach the browser. Skipped when the database is not running.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { RateLimiter } from '../src/core/rate-limit.js';

type Body = Record<string, unknown>;
const calls: { callname: string; data: Body }[] = [];
const moodleLogins: string[] = [];
const MOODLE_PW = 'mpw-' + 'q'.repeat(16);
const CREDS = { moodle_username: '1000123', moodle_password: MOODLE_PW, moodle_url: 'x', lms_account_id: 9 };
/** per-test answers; the default answers the happy path */
let answer: Record<string, (data: Body) => Body> = {};
const ok = (b: Body = {}) => ({ code: 200, status: 'success', ...b });

const DEFAULTS: Record<string, (data: Body) => Body> = {
  device_id: () => ok({ data: { deviceToken: 'dev-1', device_binding_enabled: true } }),
  registration_start: () => ok({ registration_token: 'reg-1', current_step: 'account_signup', state: 'draft' }),
  registration_save_step: (d) => ok({ registration_token: d['registration_token'], current_step: 'next', state: 'draft', require_parent_step: true }),
  registration_send_otp: () => ok({ otp_ref: 'internal', otp_expires_in: 600, channel: 'sms' }),
  registration_verify_otp: (d) => ok({ registration_token: d['registration_token'], current_step: 'password_setup', state: 'otp_verified' }),
  registration_complete: () => ok(CREDS),
  resolve_moodle_credentials: () => ok(CREDS),
  finalize_moodle_credentials: () => ok(CREDS),
  forgot_password_start: () => ok({ fp_token: 'fp-1', single_account: true, accounts: [{ id: 9, display_name: 'A B', account_number: '1000123', avatar: '', initial: 'A', extra: 'hidden' }] }),
  forgot_password_phones: () => ok({ fp_token: 'fp-2', phones: [{ phone_e164: 'ref:abc', masked: '+20 10x xxx x567' }] }),
  forgot_password_send_otp: () => ok({ fp_token: 'fp-3', otp_ref: 'internal', otp_expires_in: 600, channel: 'whatsapp' }),
  forgot_password_verify_otp: () => ok({ fp_token: 'fp-4' }),
  forgot_password_reset: () => ok(CREDS),
  change_password: () => ok(CREDS),
  account_phones: () => ok({ phones: [{ id: 1, phone: '+201001234567', masked: '+2010****4567', is_primary: true, is_verified: true, extra: 'hidden' }] }),
  account_add_phone_send_otp: () => ok({ token: 'ap-1', otp_ref: '', otp_expires_in: 600 }),
  account_add_phone_verify: () => ok({ message: 'added' }),
};

/** Moodle web services of the profile (02 I13), answering the session user 77 only */
const ws: { fn: string; form: URLSearchParams }[] = [];
const uploads: string[] = [];
let tokenRevoked = false;
const PIC = (rev: number) => `http://moodle.test/pluginfile.php/5/user/icon/boost/f1?rev=${rev}`;
const MOODLE_WS: Record<string, (f: URLSearchParams) => unknown> = {
  core_user_get_users_by_field: (f) =>
    f.get('field') === 'id' && f.get('values[0]') === '77'
      ? [{ id: 77, username: '1000123', firstname: 'Student', lastname: 'A', city: 'Giza', country: 'EG', address: 'x', email: 'hidden@x.test', profileimageurl: PIC(3) }]
      : [],
  local_mediafish_odoo_update_own_profile: (f) => ({ success: true, fullname: `${f.get('firstname')} ${f.get('lastname')}` }),
  core_user_update_picture: (f) => (f.get('draftitemid') === '555' ? { success: true, profileimageurl: PIC(4), warnings: [] } : { exception: 'x', errorcode: 'nofile' }),
};
const lastWs = (fn: string) => [...ws].reverse().find((c) => c.fn === fn)?.form;

const upstream: Server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (b: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    if (req.url === '/api/call') {
      const { callname, data } = JSON.parse(raw).params as { callname: string; data: Body };
      calls.push({ callname, data });
      const fn = answer[callname] ?? DEFAULTS[callname];
      return send({ jsonrpc: '2.0', result: fn ? fn(data) : { code: 500, status: 'error', message: 'unexpected' } });
    }
    const form = new URLSearchParams(raw);
    if (req.url === '/login/token.php') {
      moodleLogins.push(form.get('username') ?? '');
      return send(form.get('password') === MOODLE_PW && form.get('service') === 'moodle_mobile_app' ? { token: 'mtok-1' } : { errorcode: 'invalidlogin' });
    }
    if (req.url?.includes('wsfunction=core_webservice_get_site_info')) {
      return send(form.get('wstoken') === 'mtok-1' ? { userid: 77, fullname: 'Student A' } : { exception: 'x', errorcode: 'invalidtoken' });
    }
    if (req.url === '/webservice/upload.php') {
      uploads.push(raw);
      return send(raw.includes('name="token"\r\n\r\nmtok-1\r\n') && !tokenRevoked ? [{ itemid: 555, filename: 'profile.jpg' }] : { error: 'x', errorcode: 'invalidtoken' });
    }
    const fn = /wsfunction=(\w+)/.exec(req.url ?? '')?.[1];
    if (fn && MOODLE_WS[fn]) {
      ws.push({ fn, form });
      return send(form.get('wstoken') === 'mtok-1' && !tokenRevoked ? MOODLE_WS[fn](form) : { exception: 'x', errorcode: 'invalidtoken' });
    }
    res.writeHead(404).end();
  });
});

let app: INestApplication;
let base = '';
let dbUp = false;
let clock = Date.now();
const limiter = new RateLimiter(() => clock);
let turnstileOk = true;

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
  const { TURNSTILE } = await import('../src/identity/identity.service.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(RateLimiter).useValue(limiter)
    .overrideProvider(TURNSTILE).useValue(async (t: string) => turnstileOk && t === 'pass')
    .compile();
  app = configureApp(mod.createNestApplication());
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  await new Promise((r) => upstream.close(r));
});

beforeEach(() => {
  clock += 2 * 86_400_000; // every window of the previous test has ended
  answer = {};
  turnstileOk = true;
  calls.length = 0;
  moodleLogins.length = 0;
  ws.length = 0;
  uploads.length = 0;
  tokenRevoked = false;
});

/** A browser: keeps the session cookie, sends the CSRF header on POST. */
function browser() {
  let cookie = '';
  const go = async (method: 'GET' | 'POST', path: string, body?: unknown, csrf = true) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(method === 'POST' ? { 'content-type': 'application/json', ...(csrf ? { 'x-exam': '1' } : {}) } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // a new session first clears the old cookie, then sets the new one: the last header wins, as in a browser
    const set = r.headers.getSetCookie().at(-1)?.split(';')[0];
    if (set !== undefined) cookie = set.endsWith('=') ? '' : set;
    const text = await r.text();
    return { status: r.status, text, cache: r.headers.get('cache-control'), json: (text ? JSON.parse(text) : null) as Body & { code?: string; details?: Body } };
  };
  return { get: (p: string) => go('GET', p), post: (p: string, b: unknown = {}, csrf = true) => go('POST', p, b, csrf) };
}
const last = (callname: string) => [...calls].reverse().find((c) => c.callname === callname)?.data;
const SIGNUP = { phone_e164: '+201001234567', phone_local: '1001234567', phone_country_code: 'EG', turnstile: 'pass' };

describe('registration', () => {
  it('runs start → signup → OTP → steps → complete and ends logged in, with every Odoo token kept server-side', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    const start = await b.post('/api/register/start', { lang: 'en' });
    expect(start.status).toBeLessThan(300);
    expect(start.json).toEqual({ current_step: 'account_signup', state: 'draft' });
    expect(last('device_id')).toMatchObject({ platform: '', deviceManufacturer: 'Web Browser' });
    expect(last('device_id')).not.toHaveProperty('device_uuid');
    expect(last('registration_start')).toMatchObject({ device_token: 'dev-1', platform: '', lang: 'en_US' });

    const signup = await b.post('/api/register/signup', SIGNUP);
    expect(signup.json).toEqual({ otp_expires_in: 600, channel: 'sms' });
    expect(last('registration_save_step')).toMatchObject({ registration_token: 'reg-1', step: 'account_signup', otp_channel: 'sms', phone_e164: SIGNUP.phone_e164 });
    expect(last('registration_save_step')).not.toHaveProperty('turnstile');

    const n = calls.length;
    const resend = await b.post('/api/register/otp/resend', { turnstile: 'pass' });
    expect(resend.status).toBe(429); // 1 per 60 s per phone
    expect(resend.json.details?.['retry_after']).toBeGreaterThan(0);
    expect(calls.length).toBe(n);
    clock += 61_000;
    expect((await b.post('/api/register/otp/resend', { turnstile: 'pass' })).status).toBeLessThan(300);

    expect((await b.post('/api/register/otp/verify', { code: '12345' })).status).toBe(422);
    expect((await b.post('/api/register/otp/verify', { code: '123456' })).json).toMatchObject({ current_step: 'password_setup' });
    expect(last('registration_verify_otp')).toMatchObject({ registration_token: 'reg-1', otp_code: '123456' });

    const info = { first_name: 'A', last_name: 'B', gender: 'male', date_of_birth: '2008-01-01' };
    const smuggled = await b.post('/api/register/step/account_information', { ...info, device_token: 'x', registration_token: 'other' });
    expect(smuggled.status).toBe(422);
    expect((await b.post('/api/register/step/no_such_step', info)).status).toBe(404);
    expect((await b.post('/api/register/step/account_information', info)).json).toEqual({ current_step: 'next', state: 'draft', require_parent_step: true });
    expect(last('registration_save_step')).toMatchObject({ ...info, registration_token: 'reg-1', step: 'account_information', device_token: 'dev-1' });

    const done = await b.post('/api/register/complete', { password: 'Secret#123' });
    expect(done.json).toEqual({ registered: true, logged_in: true, user: { id: 77, fullname: 'Student A' } });
    expect(moodleLogins).toEqual(['1000123']);
    expect(done.text).not.toContain(MOODLE_PW);
    expect((await b.get('/api/auth/me')).json).toEqual({ logged_in: true, user: { id: 77, fullname: 'Student A' } });
    // the flow is over: the logged-in session has no registration state
    expect((await b.post('/api/register/otp/verify', { code: '123456' })).status).toBe(410);
  });

  it('refuses a send when Turnstile fails, before Odoo is called', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    await b.post('/api/register/start', {});
    turnstileOk = false;
    const r = await b.post('/api/register/signup', SIGNUP);
    expect([r.status, r.json.code]).toEqual([403, 'turnstile_failed']);
    expect(last('registration_save_step')).toBeUndefined();
  });

  it('answers flow_expired without a registration session, and maps an Odoo conflict without its text', async (ctx) => {
    if (!dbUp) return ctx.skip();
    expect((await browser().post('/api/register/step/password_setup', { password: 'x' })).status).toBe(410);
    // never stored: a cached 410 would hide the registration started after it (a reload resumed nothing)
    expect(await browser().get('/api/register').then((r) => [r.status, r.cache])).toEqual([410, 'no-store']);
    const b = browser();
    await b.post('/api/register/start', {});
    answer.registration_save_step = () => ({ code: 409, status: 'error', message: 'This phone number is already registered in this app.' });
    const r = await b.post('/api/register/signup', SIGNUP);
    expect([r.status, r.json.code]).toEqual([409, 'conflict']);
    expect(r.text).not.toContain('already registered');
  });

  it('lists the parent relations in the page language, only the options', async (ctx) => {
    if (!dbUp) return ctx.skip();
    answer.get_relation_options = () => ok({ options: [{ id: 1, code: 'father', name: 'الأب' }], internal: 'x' });
    const r = await browser().get('/api/lookups/relations?lang=ar');
    expect(r.json).toEqual({ options: [{ id: 1, code: 'father', name: 'الأب' }] });
    expect(last('get_relation_options')?.['lang']).toBe('ar_EG');
  });

  it('loads the education cascade one level at a time, refusing an unknown level or a stray key', async (ctx) => {
    if (!dbUp) return ctx.skip();
    answer.get_education_children = (d) => ok({ type: d['type'], items: [{ code: '7', name: 'Secondary' }] });
    const b = browser();
    expect((await b.get('/api/lookups/education/children?type=stages&system_code=3&language_code=ar&lang=en')).json).toEqual({ type: 'stages', items: [{ code: '7', name: 'Secondary' }] });
    expect(last('get_education_children')).toMatchObject({ type: 'stages', system_code: '3', language_code: 'ar', lang: 'en_US' });
    expect((await b.get('/api/lookups/education/children?type=grades&stage_code=7')).status).toBe(200);
    expect(last('get_education_children')).toMatchObject({ type: 'grades', stage_code: '7' });
    for (const q of ['type=classes&stage_code=7', 'type=grades&stage_code=x', 'type=grades&stage_code=7&moodle_user_id=1']) {
      expect((await b.get(`/api/lookups/education/children?${q}`)).status, q).toBe(422);
    }
  });
});

describe('login', () => {
  it('logs in, rotates the session, and never shows the Moodle password', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    const r = await b.post('/api/auth/login', { identifier: '01001234567', password: 'pw', mode: 'phone' });
    expect(r.json).toEqual({ status: 'ok', user: { id: 77, fullname: 'Student A' } });
    expect(r.text).not.toContain(MOODLE_PW);
    expect(last('resolve_moodle_credentials')).toEqual({
      identifier: '01001234567', password: 'pw', mode: 'phone', lang: 'ar_EG', schema_version: '1.0', platform: '', device_token: 'dev-1',
    });
  });

  it('gives one error for an unknown identifier and a wrong password, then Turnstile, then a lock', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    expect((await b.get('/api/auth/turnstile')).json).toEqual({ site_key: null }); // TURNSTILE_SITE_KEY unset here
    const try1 = (code: number) => {
      answer.resolve_moodle_credentials = () => ({ code, status: 'error', message: code === 404 ? 'no account' : 'wrong password' });
      return b.post('/api/auth/login', { identifier: '+20 100 123 4567', password: 'bad', mode: 'phone', turnstile: 'pass' });
    };
    const unknown = await try1(404);
    const wrong = await try1(401);
    expect([unknown.status, wrong.status]).toEqual([401, 401]);
    expect(unknown.json).toEqual(wrong.json);
    expect((await try1(401)).json.details).toEqual({ turnstile_required: true });
    // 3 failures on this phone (any spelling): Turnstile is now required
    const noCaptcha = await b.post('/api/auth/login', { identifier: '01001234567', password: 'bad', mode: 'phone' });
    expect([noCaptcha.status, noCaptcha.json.code]).toEqual([403, 'turnstile_required']);
    await try1(401);
    await try1(401);
    const locked = await try1(401);
    expect([locked.status, locked.json.code]).toEqual([429, 'too_many_attempts']);
    clock += 15 * 60_000 + 1000;
    answer.resolve_moodle_credentials = DEFAULTS.resolve_moodle_credentials!;
    expect((await b.post('/api/auth/login', { identifier: '01001234567', password: 'pw', mode: 'phone' })).json.status).toBe('ok');
  });

  it('lets the student pick one of several accounts; the selection token stays server-side', async (ctx) => {
    if (!dbUp) return ctx.skip();
    answer.resolve_moodle_credentials = () => ({
      code: 300, status: 'multi_account_required', selection_token: 'sel-secret',
      accounts: [{ id: 5, display_name: 'A', account_number: '1', avatar: '', initial: 'A', internal: 1 }, { id: 6, display_name: 'B', account_number: '2', avatar: '', initial: 'B' }],
    });
    const b = browser();
    const r = await b.post('/api/auth/login', { identifier: 'a@b.c', password: 'pw', mode: 'account_email' });
    expect(r.json).toEqual({ status: 'select_account', accounts: [
      { id: 5, display_name: 'A', account_number: '1', avatar: '', initial: 'A' },
      { id: 6, display_name: 'B', account_number: '2', avatar: '', initial: 'B' },
    ] });
    expect(r.text).not.toContain('sel-secret');
    expect((await b.get('/api/auth/me')).json).toEqual({ logged_in: false });
    expect((await b.post('/api/auth/login/select', { account_id: 6 })).json.status).toBe('ok');
    expect(last('finalize_moodle_credentials')).toMatchObject({ selection_token: 'sel-secret', account_selection_id: 6 });
  });

  it('turns a device refusal into device_not_allowed and never asks Odoo to move the binding', async (ctx) => {
    if (!dbUp) return ctx.skip();
    answer.resolve_moodle_credentials = () => ({ code: 403, status: 'error', error_key: 'device_change_otp_required', message: 'm' });
    const r = await browser().post('/api/auth/login', { identifier: '1000123', password: 'pw', mode: 'account_email' });
    expect([r.status, r.json.code]).toEqual([409, 'device_not_allowed']);
    expect(last('resolve_moodle_credentials')).not.toHaveProperty('supports_device_change_otp');
  });

  it('logout ends the web session only; a POST without the CSRF header is refused', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    await b.post('/api/auth/login', { identifier: '1000123', password: 'pw', mode: 'account_email' });
    expect((await b.post('/api/auth/logout', {}, false)).status).toBe(403);
    expect((await b.post('/api/auth/logout')).json).toEqual({ ok: true });
    expect((await b.get('/api/auth/me')).json).toEqual({ logged_in: false });
  });
});

describe('forgot password and change password', () => {
  it('follows the rotating fp_token through start → phones → send → verify → reset, and logs in', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    const start = await b.post('/api/auth/forgot/start', { identifier: '01001234567', mode: 'phone' });
    expect(start.json).toEqual({ single_account: true, accounts: [{ id: 9, display_name: 'A B', account_number: '1000123', avatar: '', initial: 'A' }] });
    expect((await b.post('/api/auth/forgot/phones', { account_id: 9 })).json).toEqual({ phones: [{ ref: 'ref:abc', masked: '+20 10x xxx x567' }] });
    expect(last('forgot_password_phones')).toMatchObject({ fp_token: 'fp-1', account_id: 9 });
    expect((await b.post('/api/auth/forgot/send', { phone_ref: 'ref:abc', turnstile: 'pass' })).json).toEqual({ otp_expires_in: 600, channel: 'whatsapp' });
    expect(last('forgot_password_send_otp')).toMatchObject({ fp_token: 'fp-2', phone_e164: 'ref:abc' });
    expect((await b.post('/api/auth/forgot/send', { phone_ref: 'ref:abc', turnstile: 'pass' })).status).toBe(429);
    await b.post('/api/auth/forgot/verify', { code: '654321' });
    expect(last('forgot_password_verify_otp')).toMatchObject({ fp_token: 'fp-3', otp_code: '654321' });
    const reset = await b.post('/api/auth/forgot/reset', { new_password: 'New#Secret1' });
    expect(last('forgot_password_reset')).toMatchObject({ fp_token: 'fp-4', new_password: 'New#Secret1' });
    expect(reset.json).toEqual({ status: 'ok', user: { id: 77, fullname: 'Student A' } });
    expect(reset.text).not.toContain(MOODLE_PW);
  });

  it('changes the password with the Moodle user id from the session, never from the body', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    expect((await b.post('/api/auth/password', { current_password: 'a', new_password: 'b' })).status).toBe(401);
    await b.post('/api/auth/login', { identifier: '1000123', password: 'pw', mode: 'account_email' });
    expect((await b.post('/api/auth/password', { current_password: 'a', new_password: 'b', moodle_user_id: 1 })).status).toBe(422);
    answer.change_password = () => ({ code: 401, status: 'error', error_key: 'invalid_password', message: 'm' });
    const wrong = await b.post('/api/auth/password', { current_password: 'bad', new_password: 'b' });
    expect([wrong.status, wrong.json.code, wrong.json.details]).toEqual([400, 'rejected', { reason: 'invalid_password' }]);
    answer = {};
    const r = await b.post('/api/auth/password', { current_password: 'a', new_password: 'b' });
    expect(r.json).toEqual({ ok: true, user: { id: 77, fullname: 'Student A' } });
    expect(last('change_password')).toMatchObject({ moodle_user_id: 77, current_password: 'a', new_password: 'b' });
    expect((await b.get('/api/auth/me')).json.logged_in).toBe(true);
  });
});

describe('profile', () => {
  const login = (b: ReturnType<typeof browser>) => b.post('/api/auth/login', { identifier: '1000123', password: 'pw', mode: 'account_email' });
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');

  it('shows a Moodle picture through the files proxy; the theme\'s default picture is none', async () => {
    const { filesPath } = await import('../src/moodle/moodle-client.js');
    expect(filesPath('https://m.test/webservice/pluginfile.php/5/user/icon/boost/f1?rev=2')).toBe('/api/files/5/user/icon/boost/f1?rev=2');
    expect(filesPath('https://m.test/theme/image.php/boost/core/1/u/f1')).toBeNull();
    expect(filesPath(undefined)).toBeNull();
  });

  it('reads and saves the Moodle profile of the session user, with Moodle\'s column limits', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    expect((await b.get('/api/account/profile')).status).toBe(401);
    await login(b);
    expect((await b.get('/api/account/profile')).json).toEqual({
      account_number: '1000123', firstname: 'Student', lastname: 'A', city: 'Giza', country: 'EG', address: 'x', picture: '/api/files/5/user/icon/boost/f1?rev=3',
    });
    const edit = { firstname: ' Sara ', lastname: 'Ali', city: 'Cairo', country: 'EG', address: '' };
    for (const bad of [{ ...edit, firstname: ' ' }, { ...edit, country: 'eg' }, { ...edit, city: 'x'.repeat(121) }, { ...edit, userid: 1 }]) {
      expect((await b.post('/api/account/profile', bad)).status, JSON.stringify(bad)).toBe(422);
    }
    expect((await b.post('/api/account/profile', edit)).json).toEqual({ ok: true, user: { id: 77, fullname: 'Sara Ali' } });
    expect(Object.fromEntries(lastWs('local_mediafish_odoo_update_own_profile')!)).toEqual({
      firstname: 'Sara', lastname: 'Ali', city: 'Cairo', country: 'EG', address: '', wstoken: 'mtok-1',
      moodlewssettingfilter: 'true', moodlewssettingfileurl: 'true', moodlewssettinglang: 'ar', // as the app sends them
    });
    expect((await b.get('/api/auth/me')).json).toEqual({ logged_in: true, user: { id: 77, fullname: 'Sara Ali' } });
  });

  it('sets the picture in Moodle, mirrors it into Odoo, and an expired Moodle token ends the web session', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    await login(b);
    expect((await b.post('/api/account/picture', { image_base64: Buffer.from('GIF89a').toString('base64') })).json.code).toBe('not_a_jpeg');
    expect(await b.post('/api/account/picture', { image_base64: JPEG }).then((r) => [r.status, r.json])).toEqual([200, { picture: '/api/files/5/user/icon/boost/f1?rev=4' }]);
    expect(uploads.at(-1)).toContain('name="filearea"\r\n\r\ndraft\r\n');
    expect(Object.fromEntries(lastWs('core_user_update_picture')!)).toMatchObject({ draftitemid: '555', delete: '0', userid: '77' });
    expect(last('update_profile_image')).toMatchObject({ moodle_user_id: 77, image_base64: JPEG });
    // Odoo refusing its copy does not undo the Moodle picture (as the app)
    answer.update_profile_image = () => ({ code: 403, status: 'error', error_key: 'device_binding_required', message: 'm' });
    expect((await b.post('/api/account/picture', { image_base64: JPEG })).status).toBe(200);
    tokenRevoked = true;
    expect(await b.get('/api/account/profile').then((r) => [r.status, r.json.code])).toEqual([401, 'login_required']);
    expect((await b.get('/api/auth/me')).json).toEqual({ logged_in: false });
  });
});

describe('phones', () => {
  const login = (b: ReturnType<typeof browser>) => b.post('/api/auth/login', { identifier: '1000123', password: 'pw', mode: 'account_email' });
  const ADD = { phone_e164: '+201112223334', phone_country_code: 'EG', turnstile: 'pass' };

  it('lists the session user\'s phones and adds one with its code, the Odoo token kept server-side', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    expect((await b.get('/api/account/phones')).status).toBe(401);
    await login(b);
    expect((await b.get('/api/account/phones')).json).toEqual({ phones: [{ id: 1, phone: '+201001234567', masked: '+2010****4567', is_primary: true, is_verified: true }] });
    expect(last('account_phones')).toMatchObject({ moodle_user_id: 77 });
    expect((await b.post('/api/account/phones/verify', { code: '123456' })).json.code).toBe('flow_expired');
    expect((await b.post('/api/account/phones/send', { ...ADD, moodle_user_id: 1 })).status).toBe(422);
    turnstileOk = false;
    expect((await b.post('/api/account/phones/send', ADD)).json.code).toBe('turnstile_failed');
    turnstileOk = true;
    const sent = await b.post('/api/account/phones/send', ADD);
    expect(sent.json).toEqual({ otp_expires_in: 600 });
    expect(last('account_add_phone_send_otp')).toMatchObject({ moodle_user_id: 77, phone_e164: ADD.phone_e164, phone_country_code: 'EG' });
    expect(last('account_add_phone_send_otp')).not.toHaveProperty('turnstile');
    expect((await b.post('/api/account/phones/send', ADD)).status).toBe(429); // 1 per 60 s per phone
    // a wrong code: Odoo's text stays upstream, its next token is kept for the next try (as the app)
    answer.account_add_phone_verify = (d) => (d['token'] === 'ap-2' ? ok() : { code: 400, status: 'error', message: 'Invalid OTP. 4 attempt(s) remaining.', token: 'ap-2' });
    const wrong = await b.post('/api/account/phones/verify', { code: '000000' });
    expect([wrong.status, wrong.json.code, wrong.text.includes('ap-2') || wrong.text.includes('attempt')]).toEqual([400, 'rejected', false]);
    expect((await b.post('/api/account/phones/verify', { code: '123456' })).json).toEqual({ ok: true });
    expect(last('account_add_phone_verify')).toMatchObject({ token: 'ap-2', otp_code: '123456' });
    expect((await b.post('/api/account/phones/verify', { code: '123456' })).json.code).toBe('flow_expired');
  });

  it('passes on Odoo\'s refusals as codes: a taken number, a send too soon, an expired token', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const b = browser();
    await login(b);
    answer.account_add_phone_send_otp = () => ({ code: 409, status: 'error', message: 'This phone number is already registered in this app.' });
    expect(await b.post('/api/account/phones/send', ADD).then((r) => [r.status, r.json.code])).toEqual([409, 'conflict']);
    clock += 61_000;
    answer.account_add_phone_send_otp = () => ({ code: 429, status: 'error', message: 'wait', retry_after: 42, last_channel: 'sms' });
    expect(await b.post('/api/account/phones/send', ADD).then((r) => [r.status, r.json.details?.['retry_after']])).toEqual([429, 42]);
    clock += 61_000;
    answer = {};
    await b.post('/api/account/phones/send', ADD);
    answer.account_add_phone_verify = () => ({ code: 401, status: 'error', message: 'Session expired. Please start over.' });
    expect((await b.post('/api/account/phones/verify', { code: '123456' })).json.code).toBe('flow_expired');
  });
});
