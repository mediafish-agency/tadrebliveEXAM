/**
 * The CMS and media routes over HTTP (03 D10) on a throw-away database: only a logged-in admin on the admin origin,
 * If-Match on draft saves, and the request context the copied ECMS services rely on — the admin of the request is
 * the draft's editor, the version's publisher and the audit row's admin (AdminGuard → request-context.ts).
 */
import { openCmsDb, removeTestFilesDir } from './fixtures.js';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { cmsRevTag, emptyPageDoc, newSection, type L } from '@exam/shared';
import { issueCredentials } from '../../src/admin/accounts.js';
import { totpCode } from '../../src/admin/totp.js';
import { adminAudit } from '../../src/db/schema.js';
import { png } from '../helpers/images.js';

const cms = await openCmsDb();
const ADMIN = 'https://admin.exam.test';
const PUBLIC = 'https://exam.test';
let app: INestApplication;
let base = '';

const need = (t: TestContext) => { if (!cms.up) t.skip(); };
const L = (ar: string, en: string): L => ({ ar, en });

beforeAll(async () => {
  if (!cms.up) return;
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('../../src/app.module.js');
  const { configureApp } = await import('../../src/core/http/app-setup.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(mod.createNestApplication());
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  await cms.end();
  removeTestFilesDir();
});

/** A browser on `origin`: keeps its cookie, sends the CSRF header and Origin on writes. */
function browser(origin = ADMIN) {
  let cookie = '';
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const form = body instanceof FormData;
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(method !== 'GET' ? { 'x-exam': '1', origin, ...(form ? {} : { 'content-type': 'application/json' }) } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
    const set = r.headers.getSetCookie().at(-1);
    if (set !== undefined) cookie = set.split(';')[0]!;
    const t = await r.text();
    return { status: r.status, json: (t ? JSON.parse(t) : null) as Record<string, unknown> & { code?: string } };
  };
}

describe('CMS over HTTP', () => {
  it('lets only an admin on the admin origin edit; the request\'s admin edits, publishes and is audited', async (t) => {
    need(t);
    expect((await browser()('GET', '/api/admin/cms/pages')).status).toBe(401);

    const c = await issueCredentials(`cms-${randomBytes(4).toString('hex')}@exam.test`, 'create');
    const go = browser();
    expect((await go('POST', '/api/admin/auth/login', { email: c.email, password: c.password, code: totpCode(c.totpSecret) })).status).toBe(200);
    const adminId = (await cms.observer.query('select id from admin_user where email = $1', [c.email])).rows[0].id as number;

    const created = await go('POST', '/api/admin/cms/pages', { slug: 'about', kind: 'about', title: L('من نحن', 'About us') });
    expect(created.status).toBe(201);
    const id = created.json['id'] as number;
    const rich = newSection('rich-text', 'rich01');
    (rich.data as { body: L }).body = L('نص', 'Text');
    const draft = { ...emptyPageDoc(), sections: [rich] };
    expect((await go('PUT', `/api/admin/cms/pages/${id}/draft`, { draft })).json.code).toBe('cms_if_match_required');
    const saved = await go('PUT', `/api/admin/cms/pages/${id}/draft`, { draft }, { 'if-match': cmsRevTag(1) });
    expect(saved).toMatchObject({ status: 200, json: { draftRev: 2 } });
    expect((await go('GET', `/api/admin/cms/pages/${id}/draft`)).json).toMatchObject({ draftRev: 2, draftUpdatedBy: adminId });

    expect((await go('POST', `/api/admin/cms/pages/${id}/publish`, { draftRev: 2 })).json).toMatchObject({ versionNo: 1 });
    expect((await go('GET', `/api/admin/cms/pages/${id}/versions`)).json).toEqual([expect.objectContaining({ versionNo: 1, publishedBy: adminId, publishedByName: c.email })]);
    await expect.poll(async () => (await cms.db.select().from(adminAudit).where(and(eq(adminAudit.action, 'cms.page.publish'), eq(adminAudit.adminId, adminId)))).length).toBe(1);

    // the public site's origin cannot write here, even with the admin's cookie
    const publicTab = browser(PUBLIC);
    expect((await publicTab('POST', '/api/admin/cms/pages', { slug: 'x', kind: 'standard', title: L('س', 'x') })).json.code).toBe('bad_origin');

    // a multipart upload passes the CSRF guard and the admin guard
    const form = new FormData();
    form.append('original', new Blob([new Uint8Array(png(20, 10))], { type: 'image/png' }), 'logo.png');
    form.append('meta', JSON.stringify({ alt: L('شعار', 'Logo') }));
    const up = await go('POST', '/api/admin/cms/media', form);
    expect(up).toMatchObject({ status: 201, json: { mime: 'image/png', width: 20, height: 10 } });
    expect((await go('GET', '/api/admin/cms/globals/nav')).json).toMatchObject({ key: 'nav', draftRev: 0 });
    expect((await go('GET', '/api/admin/cms/globals/signup_texts')).json.code).toBe('cms_not_found');
  });
});
