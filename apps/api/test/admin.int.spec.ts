/**
 * The admin site's login over HTTP (M3, 03 D6, 05 §3) against the local Postgres: password AND a fresh authenticator
 * code, one answer for every failure, no replay of a code, the per-email lock, origin separation from the public
 * site, disable and reset ending sessions, and the audit trail. Skipped when the database is not running.
 */
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { RateLimiter } from '../src/core/rate-limit.js';
import { totpCode } from '../src/admin/totp.js';

type Body = Record<string, unknown>;
const ADMIN = 'https://admin.exam.test';
const PUBLIC = 'https://exam.test';

let app: INestApplication;
let base = '';
let dbUp = false;
let clock = Date.now();
const limiter = new RateLimiter(() => clock);
let accounts: typeof import('../src/admin/accounts.js');
let db: typeof import('../src/db/db.js');
let schema: typeof import('../src/db/schema.js');
let orm: typeof import('drizzle-orm');

beforeAll(async () => {
  const { dbReachable } = await import('./test-env.js');
  dbUp = await dbReachable();
  if (!dbUp) return;
  db = await import('../src/db/db.js');
  schema = await import('../src/db/schema.js');
  accounts = await import('../src/admin/accounts.js');
  orm = await import('drizzle-orm');
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('../src/app.module.js');
  const { configureApp } = await import('../src/core/http/app-setup.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(RateLimiter).useValue(limiter).compile();
  app = configureApp(mod.createNestApplication());
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
});

beforeEach(() => {
  clock += 2 * 86_400_000; // every limit window of the previous test has ended
});

/** The admin site in a browser: keeps its cookie, sends the CSRF header and its Origin on POST. */
function adminBrowser(origin = ADMIN) {
  let cookie = '';
  const go = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(method === 'POST' ? { 'content-type': 'application/json', 'x-exam': '1', origin } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.getSetCookie().at(-1);
    if (set !== undefined) cookie = set.split(';')[0]!.endsWith('=') ? '' : set.split(';')[0]!;
    const text = await r.text();
    return { status: r.status, setCookie: set ?? '', json: (text ? JSON.parse(text) : null) as Body & { code?: string } };
  };
  return { get: (p: string) => go('GET', p), post: (p: string, b: unknown = {}) => go('POST', p, b) };
}

const newEmail = () => `Admin-${randomBytes(4).toString('hex')}@Exam.Test`;
const auditOf = async (action: string, adminId: number | null) =>
  (await db.database().db.select().from(schema.adminAudit).where(orm.and(orm.eq(schema.adminAudit.action, action), adminId === null ? orm.isNull(schema.adminAudit.adminId) : orm.eq(schema.adminAudit.adminId, adminId)))).length;
const idOf = async (email: string) =>
  (await db.database().db.select({ id: schema.adminUser.id }).from(schema.adminUser).where(orm.eq(schema.adminUser.email, email.toLowerCase())))[0]!.id;

describe('admin login', () => {
  it('needs the password and a fresh code; the cookie is host-only and strict; me and logout work', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const c = await accounts.issueCredentials(newEmail(), 'create');
    expect(c.email).toBe(c.email.toLowerCase());
    const b = adminBrowser();
    expect((await b.get('/api/admin/auth/me')).status).toBe(401);

    for (const wrong of [{ password: 'nope', code: totpCode(c.totpSecret) }, { password: c.password, code: '000000' }, { password: c.password, code: '' }]) {
      const r = await b.post('/api/admin/auth/login', { email: c.email, ...wrong });
      expect([r.status, r.json.code]).toEqual(wrong.code === '' ? [422, 'validation'] : [401, 'invalid_credentials']);
    }

    const ok = await b.post('/api/admin/auth/login', { email: c.email.toUpperCase(), password: c.password, code: totpCode(c.totpSecret) });
    expect(ok.status).toBe(200);
    expect(ok.json).toEqual({ email: c.email });
    expect(ok.setCookie).toMatch(/^exam_admin=[A-Za-z0-9_-]{43};/);
    expect(ok.setCookie).toMatch(/HttpOnly/);
    expect(ok.setCookie).toMatch(/SameSite=Strict/);
    expect(ok.setCookie).not.toMatch(/Domain=/i);
    expect((await b.get('/api/admin/auth/me')).json).toEqual({ email: c.email });

    const id = await idOf(c.email);
    expect(await auditOf('login', id)).toBe(1);
    expect(await auditOf('login_failed', id)).toBe(2);

    expect((await b.post('/api/admin/auth/logout')).status).toBe(200);
    expect((await b.get('/api/admin/auth/me')).status).toBe(401);
    expect(await auditOf('logout', id)).toBe(1);
  });

  it('refuses a code that was already used, and accepts the next one', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const c = await accounts.issueCredentials(newEmail(), 'create');
    const code = totpCode(c.totpSecret);
    expect((await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: c.password, code })).status).toBe(200);
    expect((await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: c.password, code })).status).toBe(401);
    const next = totpCode(c.totpSecret, Date.now() + 30_000);
    expect((await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: c.password, code: next })).status).toBe(200);
  });

  it('accepts a code typed in Arabic digits', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const c = await accounts.issueCredentials(newEmail(), 'create');
    const arabic = totpCode(c.totpSecret).replace(/\d/g, (d) => String.fromCharCode(0x660 + Number(d)));
    expect((await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: c.password, code: arabic })).status).toBe(200);
  });

  it('answers an unknown email exactly like a wrong password, and locks an email after 5 failures', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const unknown = await adminBrowser().post('/api/admin/auth/login', { email: newEmail(), password: 'x', code: '123456' });
    expect([unknown.status, unknown.json.code]).toEqual([401, 'invalid_credentials']);
    expect(await auditOf('login_failed', null)).toBeGreaterThan(0);

    const c = await accounts.issueCredentials(newEmail(), 'create');
    for (let i = 0; i < 5; i++) {
      expect((await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: 'wrong', code: '123456' })).status).toBe(401);
    }
    const locked = await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: c.password, code: totpCode(c.totpSecret) });
    expect([locked.status, locked.json.code]).toEqual([429, 'too_many_attempts']);
    clock += 15 * 60_000 + 1;
    expect((await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: c.password, code: totpCode(c.totpSecret) })).status).toBe(200);
  });

  it('is refused from the public site, and the public routes are refused from the admin site', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const c = await accounts.issueCredentials(newEmail(), 'create');
    const fromPublic = await adminBrowser(PUBLIC).post('/api/admin/auth/login', { email: c.email, password: c.password, code: totpCode(c.totpSecret) });
    expect([fromPublic.status, fromPublic.json.code]).toEqual([403, 'bad_origin']);
    const studentFromAdmin = await adminBrowser(ADMIN).post('/api/auth/logout');
    expect([studentFromAdmin.status, studentFromAdmin.json.code]).toEqual([403, 'bad_origin']);
  });

  it('disable and reset end the admin\'s sessions; reset issues working new credentials', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const c = await accounts.issueCredentials(newEmail(), 'create');
    await expect(accounts.issueCredentials(c.email, 'create')).rejects.toThrow(/already exists/);
    const b = adminBrowser();
    expect((await b.post('/api/admin/auth/login', { email: c.email, password: c.password, code: totpCode(c.totpSecret) })).status).toBe(200);

    expect(await accounts.disableAdmin(c.email)).toBe(true);
    expect((await b.get('/api/admin/auth/me')).status).toBe(401);
    expect((await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: c.password, code: totpCode(c.totpSecret, Date.now() + 30_000) })).status).toBe(401);

    const r = await accounts.issueCredentials(c.email, 'reset');
    expect(r.password).not.toBe(c.password);
    expect((await adminBrowser().post('/api/admin/auth/login', { email: c.email, password: c.password, code: totpCode(r.totpSecret) })).status).toBe(401);
    expect((await b.post('/api/admin/auth/login', { email: c.email, password: r.password, code: totpCode(r.totpSecret) })).status).toBe(200);
    const id = await idOf(c.email);
    expect(await auditOf('admin_disabled', id)).toBe(1);
    expect(await auditOf('admin_reset', id)).toBe(1);
    await expect(accounts.issueCredentials(newEmail(), 'reset')).rejects.toThrow(/no admin/);
  });
});
