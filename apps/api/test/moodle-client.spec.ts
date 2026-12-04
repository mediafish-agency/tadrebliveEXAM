import { describe, expect, it } from 'vitest';
import { filesHtml, flattenParams, MoodleClient, MoodleError, MoodleTransportError } from '../src/moodle/moodle-client.js';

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
    const e = await client(() => json({ exception: 'moodle_exception', errorcode: 'invalidtoken', message: 'x' })).call('t', 'core_course_get_categories').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MoodleError);
    expect((e as MoodleError).invalidToken).toBe(true);
  });

  it('REST: the app\'s settings on every call; a PHP Error without errorcode is a MoodleError too', async () => {
    const seen: { url: string; body: string }[] = [];
    await client(() => json([]), seen).call('tok', 'core_course_get_categories', { addsubcategories: true }, 'en');
    await client(() => json([]), seen).call('tok', 'core_course_get_categories');
    expect(Object.fromEntries(new URLSearchParams(seen[0]!.body))).toEqual({
      addsubcategories: '1', moodlewssettingfilter: 'true', moodlewssettingfileurl: 'true', moodlewssettinglang: 'en', wstoken: 'tok',
    });
    expect(new URLSearchParams(seen[1]!.body).has('moodlewssettinglang')).toBe(false);
    const e = await client(() => json({ exception: 'Error', message: 'Attempt to assign property on null' })).call('t', 'core_course_get_courses_by_field').catch((x: unknown) => x);
    expect([e instanceof MoodleError, (e as MoodleError).errorcode]).toEqual([true, 'Error']);
  });

  it('upload.php: multipart into the draft area; the draft item id, or MoodleError for a refusal', async () => {
    let form: FormData | null = null;
    const up = (reply: unknown) => new MoodleClient({
      url: 'https://moodle.test', service: 'moodle_mobile_app',
      fetch: (async (url: string, init: RequestInit) => {
        expect(url).toBe('https://moodle.test/webservice/upload.php');
        form = init.body as FormData;
        return json(reply);
      }) as typeof fetch,
    });
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 1]);
    expect(await up([{ itemid: 812, filename: 'me.jpg' }]).upload('tok', 'me.jpg', bytes, 'image/jpeg')).toBe(812);
    const f = form as unknown as FormData;
    expect([f.get('token'), f.get('filearea'), f.get('itemid')]).toEqual(['tok', 'draft', '0']);
    const file = f.get('file_1') as File;
    expect([file.name, file.type, new Uint8Array(await file.arrayBuffer())]).toEqual(['me.jpg', 'image/jpeg', bytes]);
    for (const [reply, code] of [[{ error: 'x', errorcode: 'invalidtoken' }, 'invalidtoken'], [[{ errortype: 'fileoversized', error: 'x' }], 'fileoversized']] as const) {
      const e = await up(reply).upload('tok', 'me.jpg', bytes, 'image/jpeg').catch((x: unknown) => x);
      expect([e instanceof MoodleError, (e as MoodleError).errorcode]).toEqual([true, code]);
    }
    expect(await up([]).upload('tok', 'me.jpg', bytes, 'image/jpeg').catch((x: unknown) => x)).toBeInstanceOf(MoodleTransportError);
  });

  it('refuses a wsfunction that is not on the list, before any request', async () => {
    const seen: { url: string; body: string }[] = [];
    for (const fn of ['x&wstoken=y', 'mod_quiz_start_attempt', 'core_course_get_categories_x']) {
      await expect(client(() => json({}), seen).call('t', fn as never)).rejects.toThrow(/not allowed/);
    }
    expect(seen).toEqual([]);
  });

  it('filesHtml puts both pluginfile forms on the files proxy and leaves other URLs', () => {
    const html = '<p><img src="https://m.test/webservice/pluginfile.php/9/coursecat/description/a.png"> <a href="http://m.test/pluginfile.php/9/x/b.pdf">b</a> <img src="https://cdn.test/c.png"></p>';
    expect(filesHtml(html)).toBe('<p><img src="/api/files/9/coursecat/description/a.png"> <a href="/api/files/9/x/b.pdf">b</a> <img src="https://cdn.test/c.png"></p>');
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
