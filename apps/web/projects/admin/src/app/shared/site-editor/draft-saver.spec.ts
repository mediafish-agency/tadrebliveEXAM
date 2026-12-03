// Copied from ECMS Pro apps/web/src/app/shared/site-editor/draft-saver.spec.ts (commit 22554e87), unchanged.
import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { Subject } from 'rxjs';
import type { CmsSaveDraftResponse } from '@exam/shared';
import { DraftSaver, RETRY_MAX_MS, RETRY_MS, SAVE_MAX_WAIT_MS, isStale, isTransient, publishIssuesOf } from './draft-saver';
import { FakeTimers, flush, httpError } from './testing';

interface Put {
  rev: number;
  body: { v: number };
  res: Subject<CmsSaveDraftResponse>;
}

function harness(opts: { check?: () => string[] } = {}) {
  const timers = new FakeTimers();
  const puts: Put[] = [];
  let value = 0;
  const failed: unknown[] = [];
  const saved: number[] = [];
  const saver = new DraftSaver<{ v: number }>({
    save: (rev, body) => {
      const res = new Subject<CmsSaveDraftResponse>();
      puts.push({ rev, body, res });
      return res;
    },
    body: () => ({ v: value }),
    check: opts.check,
    timers,
    delayMs: 800,
    onSaved: (r) => saved.push(r.draftRev),
    onFailed: (e) => failed.push(e),
  });
  saver.reset(7, '2026-10-08T10:00:00Z');
  const edit = (v: number) => {
    value = v;
    saver.touch();
  };
  const ok = async (i: number, rev: number) => {
    puts[i]!.res.next({ draftRev: rev, draftUpdatedAt: `t${rev}` });
    puts[i]!.res.complete();
    await flush();
  };
  const fail = async (i: number, e: unknown) => {
    puts[i]!.res.error(e);
    await flush();
  };
  return { saver, timers, puts, edit, ok, fail, failed, saved };
}

describe('DraftSaver (autosave with If-Match)', () => {
  it('debounces changes: one PUT 800 ms after the last change, with the loaded revision', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(500);
    h.edit(2);
    h.timers.advance(799);
    expect(h.puts).toHaveLength(0);
    expect(h.saver.state()).toBe('dirty');
    h.timers.advance(1);
    await flush();
    expect(h.puts).toHaveLength(1);
    expect(h.puts[0]).toMatchObject({ rev: 7, body: { v: 2 } });
    expect(h.saver.state()).toBe('saving');
    await h.ok(0, 8);
    expect(h.saver.state()).toBe('saved');
    expect(h.saver.rev()).toBe(8);
    expect(h.saver.savedAt()).toBe('t8');
    expect(h.saver.unsaved()).toBe(false);
    expect(h.saved).toEqual([8]);
  });

  it('typing without a pause is still saved every 5 s (the debounce alone would wait for a pause)', async () => {
    const h = harness();
    for (let t = 0; t < SAVE_MAX_WAIT_MS + 1500; t += 300) {
      h.edit(t);
      h.timers.advance(300);
    }
    await flush();
    expect(h.puts.length).toBe(1);
    expect(h.puts[0]!.body.v).toBe(4800);
    await h.ok(0, 8);
    // the changes that kept coming are saved after their own debounce, or the next longest wait
    h.timers.advance(800);
    await flush();
    expect(h.puts.length).toBe(2);
    expect(h.puts[1]!.rev).toBe(8);
  });

  it('a change during a save is saved right after it, from the new revision (never two PUTs at once)', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(800);
    await flush();
    h.edit(2);
    h.timers.advance(800);
    await flush();
    expect(h.puts).toHaveLength(1); // still waiting for the first answer
    expect(h.saver.unsaved()).toBe(true);
    // the debounce already ran out: the next PUT leaves as soon as the first is answered, with its revision
    await h.ok(0, 8);
    expect(h.puts).toHaveLength(2);
    expect(h.puts[1]).toMatchObject({ rev: 8, body: { v: 2 } });
    expect(h.timers.delays).toEqual([]);
    await h.ok(1, 9);
    expect(h.saver.state()).toBe('saved');
    expect(h.saver.unsaved()).toBe(false);
  });

  it('a change just before the answer waits for its own debounce', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(800);
    await flush();
    h.edit(2);
    await h.ok(0, 8);
    expect(h.saver.state()).toBe('dirty');
    expect(h.puts).toHaveLength(1);
    h.timers.advance(800);
    await flush();
    expect(h.puts[1]).toMatchObject({ rev: 8, body: { v: 2 } });
  });

  it('409 cms_stale_draft → stale: nothing more is sent, changes are only counted', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(800);
    await flush();
    await h.fail(0, httpError(409, 'cms_stale_draft'));
    expect(h.saver.state()).toBe('stale');
    h.edit(2);
    h.timers.advance(60_000);
    await flush();
    expect(h.puts).toHaveLength(1);
    expect(h.saver.unsaved()).toBe(true);
    expect(await h.saver.flush()).toBe(false);
    expect(h.failed).toEqual([]);
    // reloading the server's draft starts over
    h.saver.reset(12);
    expect(h.saver.state()).toBe('idle');
    expect(h.saver.unsaved()).toBe(false);
    h.edit(3);
    h.timers.advance(800);
    await flush();
    expect(h.puts[1]).toMatchObject({ rev: 12, body: { v: 3 } });
  });

  it('422 → invalid with the server issues; the next change tries again', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(800);
    await flush();
    const issue = { sectionId: 'abcdef1', path: 'items.0.icon', lang: null, code: 'required' };
    await h.fail(0, httpError(422, 'cms_invalid_section', { issues: [issue] }));
    expect(h.saver.state()).toBe('invalid');
    expect(h.saver.problems()).toEqual([issue]);
    h.timers.advance(60_000);
    expect(h.puts).toHaveLength(1); // no automatic retry of refused content
    h.edit(2);
    h.timers.advance(800);
    await flush();
    expect(h.puts).toHaveLength(2);
    await h.ok(1, 8);
    expect(h.saver.state()).toBe('saved');
    expect(h.saver.problems()).toEqual([]);
  });

  it('a failing local check keeps the save from being sent', async () => {
    let problems = ['sections.0.data.items.0.icon'];
    const h = harness({ check: () => problems });
    h.edit(1);
    h.timers.advance(800);
    await flush();
    expect(h.puts).toHaveLength(0);
    expect(h.saver.state()).toBe('invalid');
    expect(h.saver.problems()).toEqual(problems);
    problems = [];
    h.edit(2);
    h.timers.advance(800);
    await flush();
    expect(h.puts).toHaveLength(1);
  });

  it('network and 5xx errors retry after 5 s, doubling up to 30 s; then a success resets the delay', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(800);
    await flush();
    await h.fail(0, httpError(0));
    expect(h.saver.state()).toBe('error');
    expect(h.timers.delays).toEqual([RETRY_MS]);
    h.timers.advance(RETRY_MS);
    await flush();
    await h.fail(1, httpError(503));
    expect(h.timers.delays).toEqual([RETRY_MS * 2]);
    for (let i = 2; i < 6; i++) {
      h.timers.advance(h.timers.delays[0]!);
      await flush();
      await h.fail(i, httpError(502));
    }
    expect(h.timers.delays).toEqual([RETRY_MAX_MS]);
    h.timers.advance(RETRY_MAX_MS);
    await flush();
    await h.ok(6, 8);
    expect(h.saver.state()).toBe('saved');
    expect(h.failed).toEqual([]);
  });

  it('a permanent error (403) is reported once and not retried by itself', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(800);
    await flush();
    await h.fail(0, httpError(403, 'forbidden'));
    expect(h.saver.state()).toBe('error');
    expect(h.failed).toHaveLength(1);
    h.timers.advance(120_000);
    expect(h.puts).toHaveLength(1);
  });

  it('flush() saves at once and resolves true when nothing is left unsaved', async () => {
    const h = harness();
    expect(await h.saver.flush()).toBe(true);
    h.edit(1);
    const done = h.saver.flush();
    await flush();
    expect(h.puts).toHaveLength(1);
    await h.ok(0, 8);
    expect(await done).toBe(true);
    expect(h.timers.delays).toEqual([]);
  });

  it('flush() waits for a save in flight and then sends what changed during it', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(800);
    await flush();
    h.edit(2);
    const done = h.saver.flush();
    await h.ok(0, 8);
    expect(h.puts).toHaveLength(2);
    await h.ok(1, 9);
    expect(await done).toBe(true);
  });

  it('hold() sends nothing until reset(); release() resumes the pending save', async () => {
    const h = harness();
    h.saver.hold();
    h.edit(1);
    h.timers.advance(5000);
    await flush();
    expect(h.puts).toHaveLength(0);
    h.saver.release();
    h.timers.advance(800);
    await flush();
    expect(h.puts).toHaveLength(1);
  });

  it('dispose() stops the timers', async () => {
    const h = harness();
    const spy = vi.fn();
    h.edit(1);
    h.saver.dispose();
    h.timers.advance(5000);
    await flush();
    expect(h.puts).toHaveLength(0);
    spy();
    expect(h.timers.delays).toEqual([]);
  });
});

describe('error helpers', () => {
  it('stale = 409 cms_stale_draft (or a bare 409)', () => {
    expect(isStale(httpError(409, 'cms_stale_draft'))).toBe(true);
    expect(isStale(httpError(409))).toBe(true);
    expect(isStale(httpError(409, 'cms_slug_taken'))).toBe(false);
    expect(isStale(httpError(422, 'cms_stale_draft'))).toBe(false);
  });

  it('transient = network, 408, 429, 5xx', () => {
    expect([0, 408, 429, 500, 503].map((s) => isTransient(httpError(s)))).toEqual([true, true, true, true, true]);
    expect([400, 401, 403, 404, 409, 422].map((s) => isTransient(httpError(s)))).toEqual([false, false, false, false, false, false]);
    expect(isTransient(new Error('x'))).toBe(false);
  });

  it('publishIssuesOf reads details.issues, a details array, or the generic issues', () => {
    const issue = { sectionId: 's1abcd', path: 'title', lang: 'en', code: 'required' };
    expect(publishIssuesOf(httpError(422, 'cms_publish_invalid', { issues: [issue, { junk: 1 }] }))).toEqual([issue]);
    expect(publishIssuesOf(httpError(422, 'cms_publish_invalid', [issue]))).toEqual([issue]);
    expect(publishIssuesOf({ status: 422, error: { code: 'validation', issues: [{ path: 'slug', code: 'invalid' }] } }))
      .toEqual([{ sectionId: null, path: 'slug', lang: null, code: 'required' }]);
    expect(publishIssuesOf(new Error('x'))).toEqual([]);
  });
  it('recover(): a refusal the owner works around is retried after the debounce with the new body, without a toast', async () => {
    const timers = new FakeTimers();
    const bodies: string[] = [];
    const results: Subject<CmsSaveDraftResponse>[] = [];
    let slug = 'taken';
    const failed: unknown[] = [];
    const saver = new DraftSaver<{ slug: string }>({
      save: (_rev, body) => {
        bodies.push(body.slug);
        const res = new Subject<CmsSaveDraftResponse>();
        results.push(res);
        return res;
      },
      body: () => ({ slug }),
      timers,
      delayMs: 800,
      onFailed: (e) => failed.push(e),
      recover: () => {
        if (slug !== 'taken') return false;
        slug = 'old';
        return true;
      },
    });
    saver.reset(3);
    saver.touch();
    timers.advance(800);
    await flush();
    results[0]!.error(httpError(409, 'cms_slug_taken'));
    await flush();
    expect(saver.state()).toBe('dirty');
    expect(failed).toHaveLength(0);
    expect(timers.delays).toEqual([800]);
    timers.advance(800);
    await flush();
    expect(bodies).toEqual(['taken', 'old']);
    results[1]!.next({ draftRev: 4, draftUpdatedAt: 't4' });
    results[1]!.complete();
    await flush();
    expect(saver.state()).toBe('saved');
    expect(saver.rev()).toBe(4);
  });

  it('a refusal recover() does not handle is reported as before', async () => {
    const h = harness();
    h.edit(1);
    h.timers.advance(800);
    await flush();
    await h.fail(0, httpError(409, 'cms_slug_taken'));
    expect(h.saver.state()).toBe('error');
    expect(h.failed).toHaveLength(1);
  });
});
