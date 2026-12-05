/** CSRF rule, Turnstile fail-closed, proxied-file headers, env checks, the payment URL, QR, deep link and expiry checks. */
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import './test-env.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deepLinkOk, expiryMs, payUrlOk, pngDataUri } from '../src/cart/cart.controller.js';
import { parseEnv } from '../src/config/env.js';
import { assertSameOrigin } from '../src/core/http/csrf.guard.js';
import { verifyTurnstile } from '../src/core/turnstile.js';
import { fileHeaders } from '../src/files/files.controller.js';

const req = (method: string, headers: Record<string, string>) => ({ method, header: (n: string) => headers[n.toLowerCase()] }) as unknown as Request;
const status = (fn: () => void): number | null => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as { getStatus(): number }).getStatus();
  }
};

describe('CSRF', () => {
  const O = 'https://exam.test';
  it('lets safe methods through without the header', () => {
    expect(status(() => assertSameOrigin(req('GET', {}), O))).toBeNull();
  });
  it('requires X-Exam: 1 on writes and a matching Origin when one is sent', () => {
    expect(status(() => assertSameOrigin(req('POST', {}), O))).toBe(403);
    expect(status(() => assertSameOrigin(req('POST', { 'x-exam': '1', origin: 'https://evil.test' }), O))).toBe(403);
    expect(status(() => assertSameOrigin(req('POST', { 'x-exam': '1', origin: O }), O))).toBeNull();
    expect(status(() => assertSameOrigin(req('DELETE', { 'x-exam': '1' }), O))).toBeNull();
  });
});

describe('Turnstile', () => {
  const reply = (body: unknown, s = 200) => (async () => new Response(JSON.stringify(body), { status: s })) as unknown as typeof fetch;
  it('fails closed: no secret, empty token, error status, timeout-like rejection, success not true', async () => {
    expect(await verifyTurnstile('t', '1.2.3.4', { secret: undefined, fetch: reply({ success: true }) })).toBe(false);
    expect(await verifyTurnstile('', undefined, { secret: 's', fetch: reply({ success: true }) })).toBe(false);
    expect(await verifyTurnstile('t', undefined, { secret: 's', fetch: reply({ success: true }, 500) })).toBe(false);
    expect(await verifyTurnstile('t', undefined, { secret: 's', fetch: (async () => { throw new Error('x'); }) as unknown as typeof fetch })).toBe(false);
    expect(await verifyTurnstile('t', undefined, { secret: 's', fetch: reply({ success: 'yes' }) })).toBe(false);
  });
  it('passes on success: true', async () => {
    expect(await verifyTurnstile('t', '1.2.3.4', { secret: 's', fetch: reply({ success: true }) })).toBe(true);
  });
});

describe('proxied file headers', () => {
  it('sandboxes every file and downloads the types that could run script', () => {
    const png = fileHeaders('image/png', '12');
    expect(png).toMatchObject({ 'content-type': 'image/png', 'content-length': '12', 'x-content-type-options': 'nosniff' });
    expect(png['content-security-policy']).toContain('sandbox');
    expect(png['content-disposition']).toBeUndefined();
    for (const t of ['text/html; charset=utf-8', 'image/svg+xml', 'application/xhtml+xml']) expect(fileHeaders(t, null)['content-disposition']).toBe('attachment');
    expect(fileHeaders(null, 'x')).toEqual(expect.objectContaining({ 'content-type': 'application/octet-stream' }));
    expect(fileHeaders(null, 'x')['content-length']).toBeUndefined();
  });
});

describe('env', () => {
  const base = { ...process.env, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://exam.test', ODOO_URL: 'https://odoo.test', MOODLE_URL: 'https://moodle.test' };
  it('needs https upstreams in production and a 32-byte key', () => {
    expect(() => parseEnv(base)).not.toThrow();
    expect(() => parseEnv({ ...base, ODOO_URL: 'http://odoo.test' })).toThrow(/https/);
    expect(() => parseEnv({ ...base, EXAM_SECRET_KEY: 'short' })).toThrow(/32 bytes/);
  });
  it('PAY_HOSTS is optional, in production too (the live hosted-page host is seen only at the first payment)', () => {
    expect(parseEnv({ ...base, PAY_HOSTS: undefined }).PAY_HOSTS).toBeUndefined();
    expect(parseEnv({ ...base, PAY_HOSTS: '' }).PAY_HOSTS).toBeUndefined();
    expect(parseEnv({ ...base, PAY_HOSTS: 'pay.test' }).PAY_HOSTS).toBe('pay.test');
  });
  it('the payment URL the browser opens: http(s) only, https in production, and only PAY_HOSTS once set', () => {
    for (const prod of [true, false]) {
      expect(payUrlOk('https://pay.test/x', prod, [])).toBe(true);
      expect(payUrlOk('http://pay.test/x', prod, [])).toBe(!prod);
      for (const u of ['javascript:alert(1)', 'data:text/html,x', '']) expect(payUrlOk(u, prod, []), u).toBe(false);
    }
    expect(payUrlOk('https://evil.test/x', true, ['pay.test'])).toBe(false);
    expect(payUrlOk('https://pay.test/x', true, ['pay.test'])).toBe(true);
    expect(payUrlOk('https://evil.test/x', true, [])).toBe(true);
  });
  it('WEB_RAILS: unset or blank is the card only; a list of page rails; any other name is refused at boot', () => {
    for (const v of [undefined, '', '  ']) expect(parseEnv({ ...base, WEB_RAILS: v }).WEB_RAILS, String(v)).toEqual(['creditcard']);
    expect(parseEnv({ ...base, WEB_RAILS: 'refcode, mobilewallet' }).WEB_RAILS).toEqual(['refcode', 'mobilewallet']);
    for (const v of ['tadrebwallet', 'creditcard,applepay', 'refcod']) expect(() => parseEnv({ ...base, WEB_RAILS: v }), v).toThrow(/WEB_RAILS/);
  });
  it('has no default upstream (a dev box never reaches production by accident)', () => {
    expect(() => parseEnv({ ...base, ODOO_URL: undefined })).toThrow();
    expect(() => parseEnv({ ...base, MOODLE_URL: undefined })).toThrow();
  });
  it("reads Odoo from the app's moodle.config.json as the app does, and never live outside production", () => {
    const dir = mkdtempSync(join(tmpdir(), 'exam-env-'));
    const file = join(dir, 'moodle.config.json');
    writeFileSync(file, JSON.stringify({
      odooenv: 'live', testodooserverurl: 'https://odoo-test.example', testodooapppublickey: 'tpk', testodooappsecretkey: 'tsk',
      liveodooserverurl: 'https://odoo-live.example', liveodooapppublickey: 'lpk', liveodooappsecretkey: 'lsk',
    }));
    const dev = { ...base, NODE_ENV: 'development', ODOO_URL: undefined, ODOO_PUBLIC_KEY: undefined, ODOO_SECRET_KEY: undefined, ODOO_APP_CONFIG: file };
    expect(parseEnv({ ...dev, ODOO_ENV: 'test' })).toMatchObject({ ODOO_URL: 'https://odoo-test.example', ODOO_PUBLIC_KEY: 'tpk', ODOO_SECRET_KEY: 'tsk' });
    expect(() => parseEnv(dev)).toThrow(/ODOO_ENV/); // no default: the app's own file says live
    expect(() => parseEnv({ ...dev, ODOO_ENV: 'live' })).toThrow(/production only/);
    expect(parseEnv({ ...dev, NODE_ENV: 'production', ODOO_ENV: 'live' })).toMatchObject({ ODOO_URL: 'https://odoo-live.example', ODOO_SECRET_KEY: 'lsk' });
    expect(parseEnv({ ...dev, ODOO_ENV: 'test', ODOO_URL: 'https://mine.example' }).ODOO_URL).toBe('https://mine.example');
    writeFileSync(file, '{"testodooappsecretkey": "tsk-in-a-broken-file"');
    expect(() => parseEnv({ ...dev, ODOO_ENV: 'test' })).toThrow(/cannot read/);
    expect(String((() => { try { parseEnv({ ...dev, ODOO_ENV: 'test' }); } catch (e) { return e; } })())).not.toContain('tsk-in');
    rmSync(dir, { recursive: true });
  });
});

describe('the pay pages\' values (P4)', () => {
  const SIG = 'iVBORw0KGgo='; // the 8-byte PNG signature
  it('pngDataUri: a base64 PNG data URI only, whitespace removed, up to 64 KiB of base64', () => {
    expect(pngDataUri(`data:image/png;base64,${SIG}`)).toBe(`data:image/png;base64,${SIG}`);
    expect(pngDataUri(`data:image/PNG;base64,${SIG}`)).toBe(`data:image/PNG;base64,${SIG}`);
    expect(pngDataUri(`data:image/png;base64,iVBO\nRw0K Ggo=`)).toBe(`data:image/png;base64,${SIG}`);
    expect(pngDataUri(`data:image/png;base64,iVBORw0KGgo${'A'.repeat(65_525)}`)).not.toBeNull(); // 65 536 characters
    for (const bad of [
      'data:image/svg+xml;base64,PHN2Zz4=', 'https://pay.test/qr.png', `data:image/png;base64,iVBORw0K*Ggo=`,
      `data:image/png;base64,iVBORw0KGgo${'A'.repeat(65_526)}`, 'data:image/png;base64,R0lGODlhAQABAA==', '',
    ]) expect(pngDataUri(bad), bad.slice(0, 40)).toBeNull();
  });
  it('deepLinkOk: https as payUrlOk (prod, PAY_HOSTS), or the myfawry: scheme; nothing else, nothing over 2048', () => {
    for (const prod of [true, false]) {
      expect(deepLinkOk('http://pay.test/x', prod, [])).toBe(!prod);
      expect(deepLinkOk('https://pay.test/x', prod, [])).toBe(true);
    }
    expect(deepLinkOk('https://evil.test/x', true, ['pay.test'])).toBe(false);
    expect(deepLinkOk('https://pay.test/x', true, ['pay.test'])).toBe(true);
    expect(deepLinkOk('myfawry://pay?ref=1', true, ['pay.test'])).toBe(true);
    for (const u of ['javascript:alert(1)', 'data:text/html,x', 'intent://x', `myfawry://pay?ref=${'1'.repeat(2031)}`]) expect(deepLinkOk(u, false, []), u.slice(0, 30)).toBe(false);
  });
  it('expiryMs: 13 digits as ms, 10 as seconds, a zone-free datetime as UTC; anything else is null', () => {
    for (const v of ['1893456000000', '1893456000', '2030-01-01 00:00:00', '2030-01-01 00:00:00.123456']) expect(expiryMs(v), v).toBe(1893456000000);
    for (const v of ['', 'soon', '18934560000', '2030-01-01T00:00:00+02:00', '2030-01-01T00:00:00Z', '2030-01-01 00:00:00x']) expect(expiryMs(v), v).toBeNull();
  });
});
