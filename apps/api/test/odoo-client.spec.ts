/** OdooClient speaks the app's /api/call protocol (APP odoo-api.ts performCall) and is the callname allowlist. */
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { isWriteCall, OdooClient, OdooTransportError, type OdooCallName } from '../src/odoo/odoo-client.js';

const SECRET = 'sk-' + 'z'.repeat(30);

function client(reply: () => Response | Promise<Response>, seen: { url?: string; init?: RequestInit }[] = []) {
  return new OdooClient({
    url: 'https://odoo.test/', publicKey: 'pk-1', secretKey: SECRET,
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return reply();
    }) as typeof fetch,
  });
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ jsonrpc: '2.0', result: { code: 200, status: 'success', data } });
const err = (key: string) => json({ jsonrpc: '2.0', result: { code: 400, status: 'error', error_key: key, message: 'm' } });

describe('OdooClient', () => {
  it('sends the app request: raw secret header, keys in params, lang/schema/platform/device token injected', async () => {
    const seen: { url?: string; init?: RequestInit }[] = [];
    const r = await client(() => ok({ a: 1 }), seen).call('get_cart_summary', { moodle_user_id: 5 }, { lang: 'ar', deviceToken: 'dt-1' });
    expect(r).toMatchObject({ ok: true, code: 200, status: 'success', data: { a: 1 } });
    expect(seen[0]!.url).toBe('https://odoo.test/api/call');
    expect((seen[0]!.init!.headers as Record<string, string>)['authorization']).toBe(SECRET);
    expect(seen[0]!.init!.redirect).toBe('error');
    expect(JSON.parse(seen[0]!.init!.body as string)).toEqual({
      jsonrpc: '2.0',
      params: { publickey: 'pk-1', callname: 'get_cart_summary', data: { moodle_user_id: 5, lang: 'ar_EG', schema_version: '1.0', platform: '', device_token: 'dt-1' } },
    });
  });

  it('lets the caller keep its own platform and device token, and sends no token when the session has none', async () => {
    const seen: { url?: string; init?: RequestInit }[] = [];
    const c = client(() => ok(null), seen);
    await c.call('device_id', { platform: 'x', device_token: 'mine' }, { lang: 'en', deviceToken: 'dt-1' });
    await c.call('device_id', {}, { lang: 'en' });
    const d0 = JSON.parse(seen[0]!.init!.body as string).params.data;
    const d1 = JSON.parse(seen[1]!.init!.body as string).params.data;
    expect([d0.platform, d0.device_token, d0.lang]).toEqual(['x', 'mine', 'en_US']);
    expect('device_token' in d1).toBe(false);
  });

  it('keeps flat envelope fields, accepts a non-error status, and reads error_code as the key', async () => {
    const flat = await client(() => json({ result: { code: 200, status: 'success', registration_token: 't', current_step: 'x' } }))
      .call('registration_start', {}, { lang: 'ar' });
    expect(flat).toMatchObject({ ok: true, data: null, body: { registration_token: 't', current_step: 'x' } });
    const multi = await client(() => json({ result: { code: 300, status: 'multi_account_required', selection_token: 's', accounts: [] } }))
      .call('resolve_moodle_credentials', {}, { lang: 'ar' });
    expect(multi).toMatchObject({ ok: true, code: 300, status: 'multi_account_required', body: { selection_token: 's' } });
    const e = await client(() => json({ result: { code: 502, status: 'error', error_code: 'moodle_failed', message: 'm' } }))
      .call('registration_complete', {}, { lang: 'ar' });
    expect(e).toMatchObject({ ok: false, errorKey: 'moodle_failed', inDoubt: true });
  });

  it('refuses a callname outside the allowlist before any request', async () => {
    const seen: { url?: string; init?: RequestInit }[] = [];
    await expect(client(() => ok(null), seen).call('unlink_everything' as OdooCallName, {}, { lang: 'ar' })).rejects.toThrow(/not allowed/);
    expect(seen).toHaveLength(0);
  });

  it('marks an error envelope in doubt on a write (Odoo commits partial writes) and not on a read', async () => {
    const w = await client(() => err('cart_locked')).call('add_cart_line', {}, { lang: 'ar' });
    const r = await client(() => err('not_found')).call('get_cart_summary', {}, { lang: 'ar' });
    expect(w).toMatchObject({ ok: false, errorKey: 'cart_locked', inDoubt: true });
    expect(r).toMatchObject({ ok: false, errorKey: 'not_found', inDoubt: false });
  });

  it.each([
    ['http', () => json({}, 502)],
    ['rpc', () => json({ jsonrpc: '2.0', error: { message: 'boom' } })],
    ['json', () => new Response('<html>', { status: 200 })],
    ['envelope', () => json({ result: { nope: 1 } })],
    ['size', () => new Response('x'.repeat(10), { status: 200, headers: { 'content-length': String(6 * 1024 * 1024) } })],
  ])('throws a %s transport error, in doubt on a write, and never shows the secret', async (kind, reply) => {
    const e = await client(reply).call('init_cart_payment', {}, { lang: 'ar' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(OdooTransportError);
    expect(e).toMatchObject({ kind, inDoubt: true });
    expect(`${String(e)} ${JSON.stringify(e)}`).not.toContain(SECRET);
  });

  it('checkout_cart is a read (Odoo only reads in it); select_payment_method, poll_cart_payment and recreate_cart are writes', () => {
    expect(isWriteCall('checkout_cart')).toBe(false);
    expect(isWriteCall('select_payment_method')).toBe(true);
    expect(isWriteCall('poll_cart_payment')).toBe(true);
    expect(isWriteCall('recreate_cart')).toBe(true);
  });

  it('a network failure on a read is not in doubt', async () => {
    const e = await client(() => Promise.reject(new TypeError('fetch failed'))).call('get_cart', {}, { lang: 'ar' }).catch((x: unknown) => x);
    expect(e).toMatchObject({ kind: 'network', inDoubt: false });
  });

  it('keeps the secret out of JSON and inspect output', () => {
    const c = client(() => ok(null));
    expect(JSON.stringify(c)).not.toContain(SECRET);
    expect(inspect(c)).not.toContain(SECRET);
  });
});
