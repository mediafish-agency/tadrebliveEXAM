/**
 * The whole app over HTTP against the local Postgres (docker compose, port 5434) and fake Odoo / Moodle servers:
 * health, readiness, the session cookie (12 h idle end) and the file proxy (token added server-side, sandboxed).
 * Skipped when the database is not running.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';

const seen: string[] = [];
let odooUp = true;
const upstream: Server = createServer((req, res) => {
  seen.push(req.url ?? '');
  if (req.url === '/web/health') return void res.writeHead(odooUp ? 200 : 500).end('{"status":"pass"}');
  if (req.url?.startsWith('/login/token.php')) return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"errorcode":"missingparam"}');
  if (req.url?.startsWith('/webservice/pluginfile.php/12/')) {
    const ok = new URL(req.url, 'http://x').searchParams.get('token') === 'tok-1';
    return void res.writeHead(ok ? 200 : 403, { 'content-type': 'text/html' }).end(ok ? '<script>alert(1)</script>' : 'no');
  }
  res.writeHead(404).end();
});

let app: INestApplication;
let base = '';
let dbUp = false;
let db: typeof import('../src/db/db.js');
let schema: typeof import('../src/db/schema.js');
let box: typeof import('../src/core/crypto/secret-box.js');
let sess: typeof import('../src/session/session.service.js');

beforeAll(async () => {
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  process.env.ODOO_URL = url;
  process.env.MOODLE_URL = url;
  const { dbReachable } = await import('./test-env.js');
  dbUp = await dbReachable();
  if (!dbUp) return;
  db = await import('../src/db/db.js');
  schema = await import('../src/db/schema.js');
  box = await import('../src/core/crypto/secret-box.js');
  sess = await import('../src/session/session.service.js');
  const { migrate } = await import('drizzle-orm/node-postgres/migrator');
  await migrate(db.database().db, { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('../src/app.module.js');
  const { configureApp } = await import('../src/core/http/app-setup.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(mod.createNestApplication());
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  await new Promise((r) => upstream.close(r));
});

/** A logged-in session row, as login (M2) will write it; returns the cookie value. */
async function seedSession(lastSeenAt = new Date()): Promise<string> {
  const sid = randomBytes(32).toString('base64url');
  const idHash = sess.hashSessionId(sid);
  await db.database().db.insert(schema.session).values({
    idHash, moodleUserId: 41, lang: 'ar', lastSeenAt,
    moodleToken: box.secretBox().seal('tok-1', box.sessionAad(idHash, 'moodle_token')),
  });
  return sid;
}

describe('app over HTTP', () => {
  it('health and readiness', async (ctx) => {
    if (!dbUp) return ctx.skip();
    expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ ok: true });
    const r = await fetch(`${base}/api/ready`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, db: true, odoo: true, moodle: true });
    odooUp = false;
    const { checkReadiness } = await import('../src/health/health.module.js');
    expect(await checkReadiness()).toEqual({ ok: false, db: true, odoo: false, moodle: true });
    odooUp = true;
  });

  it('file proxy: login required, token added server-side, active content downloaded and sandboxed', async (ctx) => {
    if (!dbUp) return ctx.skip();
    expect((await fetch(`${base}/api/files/12/q/a.html`)).status).toBe(401);
    const sid = await seedSession();
    const r = await fetch(`${base}/api/files/12/q/a.html?token=stolen&forcedownload=1`, { headers: { cookie: `exam_sid=${sid}` } });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-disposition')).toBe('attachment');
    expect(r.headers.get('content-security-policy')).toContain('sandbox');
    expect(await r.text()).toBe('<script>alert(1)</script>');
    expect(seen.at(-1)).toBe('/webservice/pluginfile.php/12/q/a.html?forcedownload=1&token=tok-1');
    expect((await fetch(`${base}/api/files/..%2F..%2Flogin/token.php`, { headers: { cookie: `exam_sid=${sid}` } })).status).toBe(404);
  });

  it('a session idle for 12 h is ended and its row deleted', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const sid = await seedSession(new Date(Date.now() - sess.SESSION_IDLE_MS - 1000));
    expect((await fetch(`${base}/api/files/12/q/a.png`, { headers: { cookie: `exam_sid=${sid}` } })).status).toBe(401);
    const { eq } = await import('drizzle-orm');
    expect(await db.database().db.select().from(schema.session).where(eq(schema.session.idHash, sess.hashSessionId(sid)))).toEqual([]);
  });

  it('a session sealed with a key that is no longer configured is ended, not a 500', async (ctx) => {
    if (!dbUp) return ctx.skip();
    const sid = randomBytes(32).toString('base64url');
    const idHash = sess.hashSessionId(sid);
    const gone = box.createSecretBox(randomBytes(32).toString('base64')); // e.g. dropped from EXAM_SECRET_KEYS_OLD
    await db.database().db.insert(schema.session).values({
      idHash, moodleUserId: 41, lang: 'ar', moodleToken: gone.seal('tok-1', box.sessionAad(idHash, 'moodle_token')),
    });
    expect((await fetch(`${base}/api/files/12/q/a.png`, { headers: { cookie: `exam_sid=${sid}` } })).status).toBe(401);
    const { eq } = await import('drizzle-orm');
    expect(await db.database().db.select().from(schema.session).where(eq(schema.session.idHash, idHash))).toEqual([]);
  });
});
