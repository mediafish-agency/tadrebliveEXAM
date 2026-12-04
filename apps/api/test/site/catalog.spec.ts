/**
 * exam-site's view of the BFF's public catalog (src/site/catalog.ts): fresh for 60 s, one request per language at a
 * time, the last answer for up to 24 h while the BFF fails (asked again at most every 10 s), malformed entries dropped;
 * the category tree (S6) parsed the same way, and none from a BFF without it.
 */
import { describe, expect, it } from 'vitest';
import { SiteCatalog } from '../../src/site/catalog.js';

const course = (slug: string, from: unknown = { amount: 250, currency_symbol: 'ج.م', currency_code: 'EGP' }) =>
  ({ moodle_id: 7, slug, title: `T ${slug}`, summary: 'S', category: 'Science', from });

function setup() {
  let clock = 1_000_000;
  const urls: string[] = [];
  const errors: string[] = [];
  let reply: () => Promise<Response> = async () => Response.json({ courses: [course('physics')] });
  const fetchImpl = (async (url: string) => { urls.push(url); return reply(); }) as unknown as typeof fetch;
  const cat = new SiteCatalog('http://127.0.0.1:3100', fetchImpl, () => clock, (e) => errors.push(e));
  return { cat, urls, errors, tick: (ms: number) => (clock += ms), reply: (r: () => Promise<Response>) => (reply = r) };
}

describe('SiteCatalog', () => {
  it('asks the BFF on loopback per language, and keeps an answer 60 s', async () => {
    const t = setup();
    const a = await t.cat.courses('en');
    expect(t.urls).toEqual(['http://127.0.0.1:3100/api/catalog?lang=en']);
    expect(a?.courses).toEqual([{ slug: 'physics', title: 'T physics', summary: 'S', category: 'Science', from: { amount: 250, currency_code: 'EGP' } }]);
    t.tick(59_000);
    expect(await t.cat.courses('en')).toBe(a);
    expect(t.urls).toHaveLength(1);
    t.tick(2_000);
    const b = await t.cat.courses('en');
    expect(t.urls).toHaveLength(2);
    expect(b?.at).toBeGreaterThan(a!.at);
  });

  it('one request in flight per language', async () => {
    const t = setup();
    const [a, b] = await Promise.all([t.cat.courses('ar'), t.cat.courses('ar')]);
    expect(a).toBe(b);
    expect(t.urls).toHaveLength(1);
  });

  it('drops a malformed course, never the others', async () => {
    const t = setup();
    t.reply(async () => Response.json({ courses: [course('ok'), course('Bad Slug'), course('no-price', null), { slug: 'x' }, course('cur', { amount: 1, currency_code: 'egp' })] }));
    expect((await t.cat.courses('ar'))?.courses.map((c) => c.slug)).toEqual(['ok', 'no-price']);
  });

  it('parses the category tree leniently (a malformed category dropped), none from a BFF without it; a course\'s category id', async () => {
    const t = setup();
    expect((await t.cat.courses('ar'))?.categories).toEqual([]);
    const cat = (id: number, over: Record<string, unknown> = {}) => ({ id, parent: 0, name: `K${id}`, description: '', courses: ['physics'], ...over });
    t.reply(async () => Response.json({
      courses: [{ ...course('physics'), category_id: 2 }, { ...course('chem'), category_id: null }, { ...course('bad'), category_id: 0 }],
      categories: [cat(1, { courses: [] }), cat(2, { parent: 1, extra: 'x' }), cat(0), cat(3, { courses: ['Bad Slug'] }), cat(4, { description: 'x'.repeat(2001) }), { id: 5 }],
    }));
    t.tick(61_000);
    const a = await t.cat.courses('ar');
    expect(a?.categories).toEqual([cat(1, { courses: [] }), cat(2, { parent: 1 })]);
    expect(a?.courses.map((c) => [c.slug, c.category_id])).toEqual([['physics', 2], ['chem', null]]);
  });

  it('when the BFF fails: the last answer (24 h at most), asked again after 10 s; null without one', async () => {
    const t = setup();
    t.reply(async () => new Response('no', { status: 503 }));
    expect(await t.cat.courses('ar')).toBeNull();
    expect(t.errors).toEqual(['catalog answered 503']);

    t.reply(async () => Response.json({ courses: [course('physics')] }));
    expect(await t.cat.courses('ar')).toBeNull(); // within 10 s of the failure: not asked
    t.tick(10_000);
    const good = await t.cat.courses('ar');
    expect(good?.courses).toHaveLength(1);

    t.reply(async () => { throw new Error('ECONNREFUSED'); });
    t.tick(61_000);
    expect(await t.cat.courses('ar')).toBe(good);
    expect(t.errors.at(-1)).toBe('ECONNREFUSED');
    const asked = t.urls.length;
    t.tick(5_000);
    expect(await t.cat.courses('ar')).toBe(good);
    expect(t.urls).toHaveLength(asked);

    t.reply(async () => Response.json({ nope: 1 }));
    t.tick(24 * 3_600_000);
    expect(await t.cat.courses('ar')).toBeNull();
    expect(t.errors.at(-1)).toBe('catalog answer without courses');
  });
});
