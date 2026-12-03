// Copied from ECMS Pro apps/web/src/app/features/admin/content/global-editor.state.spec.ts (commit 22554e87), unchanged.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { of, throwError, type Observable } from 'rxjs';
import type { AnnouncementGlobal, CmsGlobalDto, CmsSaveDraftResponse } from '@exam/shared';
import { FakeTimers, flush, httpError } from '../../../shared/site-editor/testing';
import { GlobalEditorState } from './global-editor.state';

const L = (ar: string, en: string) => ({ ar, en });
const live: AnnouncementGlobal = { enabled: true, text: L('خبر', 'News'), link: null, startsAt: null, endsAt: null };

function harness(opts: { published?: AnnouncementGlobal | null; save?: (rev: number) => Observable<CmsSaveDraftResponse>; publish?: () => Observable<unknown> } = {}) {
  const timers = new FakeTimers();
  const saves: { rev: number; draft: AnnouncementGlobal }[] = [];
  const publishes: number[] = [];
  const published = opts.published === undefined ? live : opts.published;
  const dto = { key: 'announcement', draft: null, draftRev: 3, published, publishedAt: published ? '2026-10-01T10:00:00.000Z' : null } as unknown as CmsGlobalDto<unknown>;
  const state = new GlobalEditorState<'announcement'>({
    key: 'announcement',
    load: () => of(dto),
    save: (rev, draft) => {
      saves.push({ rev, draft });
      return opts.save ? opts.save(rev) : of({ draftRev: rev + 1, draftUpdatedAt: '2026-10-09T10:00:00.000Z' });
    },
    publish: (rev) => {
      publishes.push(rev);
      return opts.publish ? opts.publish() : of({});
    },
    timers,
  });
  return { state, timers, saves, publishes };
}

describe('GlobalEditorState (a site-wide text: autosave with If-Match, then «نشر»)', () => {
  it('opens the live value when there is no draft; the chip compares the draft with what is live', async () => {
    const { state } = harness();
    await state.load();
    expect(state.value()).toEqual(live);
    expect(state.publishState()).toBe('published');
    state.set({ ...live, text: L('خبر جديد', 'News') });
    expect(state.publishState()).toBe('changed');
    const fresh = harness({ published: null });
    await fresh.state.load();
    expect(fresh.state.publishState()).toBe('draft');
  });

  it('a change is saved after the debounce with the revision it started from', async () => {
    const { state, timers, saves } = harness();
    await state.load();
    state.set({ ...live, text: L('خبر جديد', 'News') });
    state.set({ ...live, text: L('خبر جديد', 'New') });
    timers.advance(799);
    expect(saves).toEqual([]);
    timers.advance(1);
    await flush();
    expect(saves.map((s) => s.rev)).toEqual([3]);
    expect(saves[0]!.draft.text).toEqual(L('خبر جديد', 'New'));
    expect(state.saver.rev()).toBe(4);
  });

  it('«نشر» with a required text still empty is refused before anything is sent', async () => {
    const { state, saves, publishes } = harness();
    await state.load();
    state.set({ ...live, text: L('خبر', '') });
    expect(await state.publish()).toEqual({ ok: false, reason: 'incomplete' });
    expect(saves).toEqual([]);
    expect(publishes).toEqual([]);
  });

  it('«نشر» saves what is pending first, then publishes THAT revision; the chip turns «منشورة»', async () => {
    const { state, saves, publishes } = harness();
    await state.load();
    state.set({ ...live, text: L('خبر جديد', 'Fresh news') });
    const out = await state.publish();
    expect(out).toEqual({ ok: true });
    expect(saves.map((s) => s.rev)).toEqual([3]);
    expect(publishes).toEqual([4]);
    expect(state.publishState()).toBe('published');
  });

  it('someone else saved in between: the save answers 409 and nothing is published', async () => {
    const { state, publishes } = harness({ save: () => throwError(() => httpError(409, 'cms_stale_draft')) });
    await state.load();
    state.set({ ...live, text: L('خبر جديد', 'Fresh news') });
    expect(await state.publish()).toMatchObject({ ok: false, reason: 'stale' });
    expect(state.saver.state()).toBe('stale');
    expect(publishes).toEqual([]);
  });

  it('the publish itself refused: 409 → stale, 422 → invalid, anything else → error', async () => {
    for (const [status, reason] of [[409, 'stale'], [422, 'invalid'], [500, 'error']] as const) {
      const { state } = harness({ publish: () => throwError(() => httpError(status, status === 409 ? 'cms_stale_draft' : 'x')) });
      await state.load();
      expect(await state.publish(), String(status)).toMatchObject({ ok: false, reason });
    }
  });
});
