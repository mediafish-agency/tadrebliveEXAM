import { describe, expect, it } from 'vitest';
import { flattenParams, MoodleClient, MoodleError, MoodleTransportError } from '../src/moodle/moodle-client.js';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function client(reply: () => Response, seen: { url: string; body: string }[] = []) {
  return new MoodleClient({
    url: 'https://moodle.test/', service: 'moodle_mobile_app',
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), body: String(init?.body ?? '') });
      return reply();
    }) as typeof fetch,
  });
}

describe('flattenParams', () => {
  it('writes PHP form arrays, skips null, sends booleans as 1/0', () => {
    const p = flattenParams({ courseids: [3, 4], options: [{ name: 'a', value: true }], none: null, q: 'x y' });
    expect(p.toString()).toBe('courseids%5B0%5D=3&courseids%5B1%5D=4&options%5B0%5D%5Bname%5D=a&options%5B0%5D%5Bvalue%5D=1&q=x+y');
  });
});

describe('MoodleClient', () => {
  it('token.php: service moodle_mobile_app, token or errorcode', async () => {
    const seen: { url: string; body: string }[] = [];
    expect(await client(() => json({ token: 't1', privatetoken: 'p' }), seen).token('u', 'p w')).toEqual({ ok: true, token: 't1' });
    expect(seen[0]!.url).toBe('https://moodle.test/login/token.php');
    expect(new URLSearchParams(seen[0]!.body).get('service')).toBe('moodle_mobile_app');
    expect(await client(() => json({ error: 'Invalid login', errorcode: 'invalidlogin' })).token('u', 'x')).toEqual({ ok: false, errorcode: 'invalidlogin' });
  });

  it('REST: wstoken in the body, an exception becomes MoodleError (invalidtoken flagged)', async () => {
    const seen: { url: string; body: string }[] = [];
    expect(await client(() => json({ sitename: 's', userid: 9 }), seen).call('tok', 'core_webservice_get_site_info')).toEqual({ sitename: 's', userid: 9 });
    expect(seen[0]!.url).toBe('https://moodle.test/webservice/rest/server.php?moodlewsrestformat=json&wsfunction=core_webservice_get_site_info');
    expect(new URLSearchParams(seen[0]!.body).get('wstoken')).toBe('tok');
    const e = await client(() => json({ exception: 'moodle_exception', errorcode: 'invalidtoken', message: 'x' })).call('t', 'mod_quiz_start_attempt').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MoodleError);
    expect((e as MoodleError).invalidToken).toBe(true);
  });

  it('refuses a wsfunction that is not a plain name', async () => {
    await expect(client(() => json({})).call('t', 'x&wstoken=y')).rejects.toThrow(/bad wsfunction/);
  });

  it('non-JSON answer is a transport error', async () => {
    await expect(client(() => new Response('<html>')).call('t', 'core_webservice_get_site_info')).rejects.toBeInstanceOf(MoodleTransportError);
  });

  describe('fileUrl', () => {
    const c = client(() => json({}));
    const q = (s = '') => new URLSearchParams(s);
    it('maps to webservice/pluginfile.php with the token and only allowed query keys', () => {
      const u = c.fileUrl('12/question/questiontext/1/2/a%20b.png', q('preview=thumb&token=evil&x=1'), 'tok')!;
      expect(u.toString()).toBe('https://moodle.test/webservice/pluginfile.php/12/question/questiontext/1/2/a%20b.png?preview=thumb&token=tok');
    });
    it.each(['../../login/token.php', '%2e%2e/%2e%2e/login/token.php', '', '/', '..'])('refuses %j (no escape from pluginfile)', (p) => {
      expect(c.fileUrl(p, q(), 'tok')).toBeNull();
    });
    it('cannot change the host', () => {
      expect(c.fileUrl('//evil.test/x', q(), 'tok')?.host).toBe('moodle.test');
    });
  });
});
