/** CSRF rule, Turnstile fail-closed, proxied-file headers, env checks. */
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import './test-env.js';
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
  it('has no default upstream (a dev box never reaches production by accident)', () => {
    expect(() => parseEnv({ ...base, ODOO_URL: undefined })).toThrow();
    expect(() => parseEnv({ ...base, MOODLE_URL: undefined })).toThrow();
  });
});
