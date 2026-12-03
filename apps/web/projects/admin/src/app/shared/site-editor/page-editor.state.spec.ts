// Copied from ECMS Pro apps/web/src/app/shared/site-editor/page-editor.state.spec.ts (commit 22554e87), unchanged.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { Subject, of, throwError } from 'rxjs';
import {
  emptyPageDoc, newSection, type CmsPageDto, type CmsPublishRequest, type CmsPublishResponse, type CmsSaveDraftResponse,
  type CmsSavePageDraftRequest, type SiteSection,
} from '@exam/shared';
import { normalizeDoc, PageEditorState, type PageEditorDeps } from './page-editor.state';
import { FakeTimers, flush, httpError } from './testing';

const L = (ar: string, en: string) => ({ ar, en });

function page(extra: Partial<CmsPageDto> = {}): CmsPageDto {
  const hero = newSection('hero', 'hero01') as SiteSection;
  const faq = { ...newSection('faq', 'faq001'), anchor: 'faq' } as SiteSection;
  return {
    id: 4, slug: 'pricing', kind: 'pricing', title: L('الأسعار', 'Pricing'), nav: { header: true, footer: false, order: 2 }, langs: ['ar', 'en'],
    draft: { ...emptyPageDoc(), sections: [hero, faq] }, draftRev: 7, draftUpdatedAt: '2026-10-08T10:00:00Z', draftUpdatedBy: 1,
    publishedVersionId: 30, publishedVersionNo: 3, publishAt: null, legalVersion: null, status: 'published', publishState: 'published', ...extra,
  };
}

function harness(start: CmsPageDto = page(), extra: Partial<PageEditorDeps> = {}) {
  const timers = new FakeTimers();
  const puts: { id: number; rev: number; body: CmsSavePageDraftRequest; res: Subject<CmsSaveDraftResponse> }[] = [];
  const publishes: { id: number; body: CmsPublishRequest; res: Subject<CmsPublishResponse> }[] = [];
  const restores: number[] = [];
  let server = start;
  let n = 0;
  const api: PageEditorDeps['api'] = {
    loadPage: () => of(structuredClone(server)),
    saveDraft: (id, rev, body) => {
      const res = new Subject<CmsSaveDraftResponse>();
      puts.push({ id, rev, body: structuredClone(body), res });
      return res;
    },
    publish: (id, body) => {
      const res = new Subject<CmsPublishResponse>();
      publishes.push({ id, body, res });
      return res;
    },
    restore: (_id, v) => {
      restores.push(v);
      return of(null);
    },
  };
  const failed: unknown[] = [];
  const state = new PageEditorState({ api, timers, delayMs: 800, newId: () => `new${String(++n).padStart(3, '0')}`, onSaveFailed: (e) => failed.push(e), ...extra });
  const ok = async (i: number, rev: number) => {
    puts[i]!.res.next({ draftRev: rev, draftUpdatedAt: `t${rev}` });
    puts[i]!.res.complete();
    await flush();
  };
  const tick = async () => {
    timers.advance(800);
    await flush();
  };
  return { state, timers, puts, publishes, restores, failed, ok, tick, setServer: (p: CmsPageDto) => (server = p) };
}

const ids = (s: PageEditorState) => s.doc().sections.map((x) => x.id);

describe('PageEditorState', () => {
  it('loads the page: meta, parsed draft (defaults filled), revision, preview reload', async () => {
    const h = harness();
    await h.state.load(4);
    expect(h.state.loading()).toBe(false);
    expect(h.state.meta()?.slug).toBe('pricing');
    expect(ids(h.state)).toEqual(['hero01', 'faq001']);
    expect(h.state.saver.rev()).toBe(7);
    expect(h.state.saveState()).toBe('idle');
    expect(h.state.publishState()).toBe('published');
    expect(h.state.baselineKind()).toBe('published');
    expect(h.state.previewReload()).toBe(1);
  });

  it('a load failure is kept for the page to show', async () => {
    const h = harness();
    const state = new PageEditorState({ api: { ...({} as PageEditorDeps['api']), loadPage: () => throwError(() => httpError(404, 'cms_not_found')) } });
    await state.load(9);
    expect(state.loadError()).toMatchObject({ status: 404 });
    expect(state.loading()).toBe(false);
    expect(h.puts).toHaveLength(0);
  });

  it('«إضافة قسم» inserts after the selection, selects it, and autosaves with If-Match', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.select('hero01');
    const id = h.state.addSection('steps', 'column');
    expect(id).toBe('new001');
    expect(ids(h.state)).toEqual(['hero01', 'new001', 'faq001']);
    expect(h.state.selectedId()).toBe('new001');
    expect(h.state.selected()?.variant).toBe('column');
    expect(h.state.saveState()).toBe('dirty');
    await h.tick();
    expect(h.puts).toHaveLength(1);
    const put = h.puts[0]!;
    expect(put.id).toBe(4);
    expect(put.rev).toBe(7);
    expect(put.body.draft.sections.map((s) => s.id)).toEqual(['hero01', 'new001', 'faq001']);
    expect(put.body).toMatchObject({ title: L('الأسعار', 'Pricing'), langs: ['ar', 'en'], nav: { header: true }, legalVersion: null });
    expect('slug' in put.body).toBe(false);
    await h.ok(0, 8);
    expect(h.state.saveState()).toBe('saved');
    // the first change to a published page turns the chip into «تعديلات غير منشورة»
    expect(h.state.publishState()).toBe('changed');
    expect(h.state.previewReload()).toBe(2);
  });

  it('without a selection a new section goes last; the page holds at most 40', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.addSection('rich-text');
    expect(ids(h.state).at(-1)).toBe('new001');
    for (let i = 0; i < 37; i++) h.state.addSection('rich-text');
    expect(h.state.doc().sections).toHaveLength(40);
    expect(h.state.sectionsFull()).toBe(true);
    expect(h.state.addSection('rich-text')).toBeNull();
    expect(h.state.duplicate('hero01')).toBeNull();
  });

  it('duplicate / move / remove', async () => {
    const h = harness();
    await h.state.load(4);
    const copy = h.state.duplicate('faq001')!;
    expect(ids(h.state)).toEqual(['hero01', 'faq001', copy]);
    expect(h.state.doc().sections[2]!.anchor).toBeUndefined();
    h.state.moveSection(2, 0);
    expect(ids(h.state)).toEqual([copy, 'hero01', 'faq001']);
    h.state.select('hero01');
    h.state.remove('hero01');
    expect(ids(h.state)).toEqual([copy, 'faq001']);
    expect(h.state.selectedId()).toBe('faq001');
    h.state.remove('faq001');
    expect(h.state.selectedId()).toBe(copy);
  });

  it('visibility: the eye hides everywhere; per language from the «الظهور» tab', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.toggleHidden('faq001');
    expect(h.state.doc().sections[1]!.hidden).toEqual({ ar: true, en: true });
    expect(h.state.isHiddenEverywhere(h.state.doc().sections[1]!)).toBe(true);
    h.state.toggleHidden('faq001');
    expect(h.state.doc().sections[1]!.hidden).toBeUndefined();
    h.state.setHidden('faq001', 'en', true);
    expect(h.state.doc().sections[1]!.hidden).toEqual({ ar: false, en: true });
    h.state.setHidden('faq001', 'en', false);
    expect(h.state.doc().sections[1]!.hidden).toBeUndefined();
  });

  it('fields, layout, design, anchor and SEO', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.setField('hero01', ['title'], L('عنوان', 'Title'));
    h.state.setField('hero01', ['badges'], [{ icon: 'check', text: L('بدون بيانات دفع', 'No card') }]);
    h.state.setVariant('hero01', 'centered');
    h.state.setDesign('hero01', { background: 'muted' });
    h.state.setAnchor('hero01', ' top ');
    h.state.setSeo({ noindex: true });
    const hero = h.state.doc().sections[0]!;
    expect((hero.data as { title: unknown }).title).toEqual(L('عنوان', 'Title'));
    expect(hero.variant).toBe('centered');
    expect(hero.design).toEqual({ background: 'muted', spacing: 'm' });
    expect(hero.anchor).toBe('top');
    expect(h.state.doc().seo.noindex).toBe(true);
    h.state.setAnchor('hero01', '');
    expect(h.state.doc().sections[0]!.anchor).toBeUndefined();
  });

  it('completeness per section and language follows the offered languages', async () => {
    const h = harness(page({ langs: ['ar'] }));
    await h.state.load(4);
    h.state.addSection('cta-band');
    const m = h.state.missing().get('new001')!;
    expect([...m.ar]).toEqual(['title']);
    expect(m.en.size).toBe(0);
  });

  it('an invalid section is not sent; fixing it saves', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.setField('hero01', ['badges'], [{ icon: 'NOT AN ICON', text: L('', '') }]);
    await h.tick();
    expect(h.puts).toHaveLength(0);
    expect(h.state.saveState()).toBe('invalid');
    expect(h.state.issues().get('hero01')!.has('badges.0.icon')).toBe(true);
    h.state.setField('hero01', ['badges', 0, 'icon'], 'check');
    await h.tick();
    expect(h.puts).toHaveLength(1);
  });

  it('a changed address is sent once', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.setMeta({ slug: 'prices' });
    await h.tick();
    expect(h.puts[0]!.body.slug).toBe('prices');
    await h.ok(0, 8);
    h.state.setTitle(L('الأسعار والباقات', 'Pricing'));
    await h.tick();
    expect('slug' in h.puts[1]!.body).toBe(false);
    expect(h.puts[1]!.body.title).toEqual(L('الأسعار والباقات', 'Pricing'));
  });

  it('an address another page has (409 cms_slug_taken): shown, never sent again, and the rest keeps saving', async () => {
    const refused: unknown[] = [];
    const h = harness(page(), { onSlugRefused: (e) => refused.push(e) });
    const state = h.state;
    await state.load(4);
    state.setMeta({ slug: 'features' });
    h.timers.advance(800);
    await flush();
    expect(h.puts[0]!.body.slug).toBe('features');
    h.puts[0]!.res.error(httpError(409, 'cms_slug_taken'));
    await flush();
    expect(state.slugError()).toEqual({ slug: 'features', code: 'cms_slug_taken' });
    expect(state.saveState()).toBe('dirty');
    expect(state.saver.state()).not.toBe('stale');
    expect(refused).toHaveLength(1);
    // the rest is saved without the refused address, after the debounce
    state.setTitle(L('الأسعار الجديدة', 'New pricing'));
    h.timers.advance(800);
    await flush();
    expect(h.puts).toHaveLength(2);
    expect('slug' in h.puts[1]!.body).toBe(false);
    expect(h.puts[1]!.body.title).toEqual(L('الأسعار الجديدة', 'New pricing'));
    h.puts[1]!.res.next({ draftRev: 8, draftUpdatedAt: 't8' });
    h.puts[1]!.res.complete();
    await flush();
    expect(state.saveState()).toBe('saved');
    expect(state.slugError()).not.toBeNull();
    // another address clears the error and is sent
    state.setMeta({ slug: 'plans' });
    expect(state.slugError()).toBeNull();
    h.timers.advance(800);
    await flush();
    expect(h.puts[2]!.body.slug).toBe('plans');
    expect(h.puts[2]!.rev).toBe(8);
  });

  it('a reserved address (422 cms_slug_invalid) is refused the same way; flush saves the rest at once', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.setMeta({ slug: 'admin' });
    h.state.setTitle(L('الأسعار ٢', 'Pricing 2'));
    const done = h.state.saver.flush();
    await flush();
    h.puts[0]!.res.error(httpError(422, 'cms_slug_invalid'));
    await flush();
    expect(h.state.slugError()?.code).toBe('cms_slug_invalid');
    expect(h.puts).toHaveLength(2);
    expect('slug' in h.puts[1]!.body).toBe(false);
    await h.ok(1, 8);
    expect(await done).toBe(true);
    expect(h.state.saver.unsaved()).toBe(false);
  });

  it('409 → stale; «إعادة التحميل» brings the other editor\'s draft', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.remove('faq001');
    await h.tick();
    h.puts[0]!.res.error(httpError(409, 'cms_stale_draft'));
    await flush();
    expect(h.state.saveState()).toBe('stale');
    h.setServer(page({ draftRev: 11, title: L('عنوان آخر', 'Other') }));
    await h.state.reload();
    expect(h.state.saveState()).toBe('idle');
    expect(h.state.saver.rev()).toBe(11);
    expect(ids(h.state)).toEqual(['hero01', 'faq001']);
    expect(h.state.meta()?.title.ar).toBe('عنوان آخر');
  });

  it('publish saves pending changes first, then publishes that revision', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.setSeo({ noindex: true });
    const done = h.state.publish({ note: 'n' });
    await flush();
    expect(h.puts).toHaveLength(1);
    expect(h.publishes).toHaveLength(0);
    await h.ok(0, 8);
    expect(h.publishes).toHaveLength(1);
    expect(h.publishes[0]!.body).toEqual({ draftRev: 8, publishAt: null, note: 'n' });
    h.publishes[0]!.res.next({ versionId: 31, versionNo: 4, publishedAt: '2026-10-08T11:00:00Z', publishAt: null, epoch: 12 });
    h.publishes[0]!.res.complete();
    const out = await done;
    expect(out.ok).toBe(true);
    expect(h.state.publishState()).toBe('published');
    expect(h.state.meta()?.publishedVersionNo).toBe(4);
    expect(h.state.baseline()?.seo.noindex).toBe(true);
  });

  it('a scheduled publish shows «مجدولة»', async () => {
    const h = harness();
    await h.state.load(4);
    const done = h.state.publish({ publishAt: '2026-10-10T07:00:00.000Z' });
    await flush();
    expect(h.publishes[0]!.body.publishAt).toBe('2026-10-10T07:00:00.000Z');
    h.publishes[0]!.res.next({ versionId: null, versionNo: null, publishedAt: null, publishAt: '2026-10-10T07:00:00.000Z', epoch: null });
    h.publishes[0]!.res.complete();
    await done;
    expect(h.state.publishState()).toBe('scheduled');
    expect(h.state.meta()?.publishAt).toBe('2026-10-10T07:00:00.000Z');
    expect(h.state.meta()?.publishedVersionNo).toBe(3);
  });

  it('publish: 422 answers the issues, 409 marks the draft stale', async () => {
    const h = harness();
    await h.state.load(4);
    const issue = { sectionId: 'hero01', path: 'title', lang: 'en', code: 'required' };
    const first = h.state.publish();
    await flush();
    h.publishes[0]!.res.error(httpError(422, 'cms_publish_invalid', { issues: [issue] }));
    expect(await first).toEqual({ ok: false, reason: 'issues', issues: [issue] });
    const second = h.state.publish();
    await flush();
    h.publishes[1]!.res.error(httpError(409, 'cms_stale_draft'));
    expect(await second).toEqual({ ok: false, reason: 'stale' });
    expect(h.state.saveState()).toBe('stale');
  });

  it('restore copies the version into the draft and shows it; unsaved edits are not sent', async () => {
    const h = harness();
    await h.state.load(4);
    h.state.remove('hero01');
    h.setServer(page({ draftRev: 9, draft: { ...emptyPageDoc(), sections: [newSection('faq', 'faq001') as SiteSection] } }));
    await h.state.restore(2);
    expect(h.restores).toEqual([2]);
    expect(ids(h.state)).toEqual(['faq001']);
    expect(h.state.saver.rev()).toBe(9);
    await h.tick();
    expect(h.puts).toHaveLength(0);
  });

  it('a page never published compares with nothing; a changed one with the draft as opened', async () => {
    const fresh = harness(page({ publishedVersionId: null, publishedVersionNo: null, status: 'draft', publishState: 'draft' }));
    await fresh.state.load(4);
    expect(fresh.state.baseline()).toBeNull();
    expect(fresh.state.baselineKind()).toBe('none');
    const changed = harness(page({ publishState: 'changed' }));
    await changed.state.load(4);
    expect(changed.state.baselineKind()).toBe('opened');
    // the proposed `published` field wins when the API sends it
    const withPublished = harness({ ...page({ publishState: 'changed' }), published: emptyPageDoc() } as CmsPageDto);
    await withPublished.state.load(4);
    expect(withPublished.state.baselineKind()).toBe('published');
    expect(withPublished.state.baseline()?.sections).toEqual([]);
  });

  it('takes the video poster a save answer filled in, without losing what was typed meanwhile', async () => {
    const video = { ...newSection('video', 'vid001'), data: { youtubeId: 'dQw4w9WgXcQ', title: L('جولة', 'Tour'), poster: null } } as SiteSection;
    const other = { ...newSection('video', 'vid002'), data: { youtubeId: 'aaaaaaaaaaa', title: L('', ''), poster: null } } as SiteSection;
    const h = harness(page({ draft: { ...emptyPageDoc(), sections: [video, other] } }));
    await h.state.load(4);
    h.state.setField('vid001', ['title'], L('جولة سريعة', 'Tour'));
    await h.tick();
    expect(h.puts).toHaveLength(1);
    // typed while the save is in flight; the second video's id changes meanwhile (its captured poster is stale)
    h.state.setField('vid001', ['title'], L('جولة سريعة جدًا', 'Tour'));
    h.state.setField('vid002', ['youtubeId'], 'bbbbbbbbbbb');
    const stored = structuredClone(h.puts[0]!.body.draft);
    (stored.sections[0]!.data as { poster: unknown }).poster = { mediaId: 41 };
    (stored.sections[1]!.data as { poster: unknown }).poster = { mediaId: 42 };
    h.puts[0]!.res.next({ draftRev: 8, draftUpdatedAt: 't8', draft: stored } as CmsSaveDraftResponse);
    h.puts[0]!.res.complete();
    await flush();
    const data = (id: string) => h.state.doc().sections.find((s) => s.id === id)!.data as { title: { ar: string }; poster: unknown; youtubeId: string };
    expect(data('vid001').poster).toEqual({ mediaId: 41 });
    expect(data('vid001').title.ar).toBe('جولة سريعة جدًا');
    expect(data('vid002').poster).toBeNull();
    expect(data('vid002').youtubeId).toBe('bbbbbbbbbbb');
    // the newer edits still go out, with the adopted poster
    await h.tick();
    expect(h.puts).toHaveLength(2);
    expect((h.puts[1]!.body.draft.sections[0]!.data as { poster: unknown }).poster).toEqual({ mediaId: 41 });
  });

  it('normalizeDoc keeps an invalid draft as it is (the editor shows the problems)', () => {
    const raw = { sections: [{ id: 'x', type: 'nope', data: {} }], seo: { noindex: true } };
    const d = normalizeDoc(raw);
    expect(d.sections).toHaveLength(1);
    expect(d.seo.noindex).toBe(true);
    expect(d.seo.title).toEqual(L('', ''));
    expect(normalizeDoc(null)).toEqual(emptyPageDoc());
  });
});
