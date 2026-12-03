// Copied from ECMS Pro apps/web/src/app/shared/site-editor/page-editor.state.ts (commit 22554e87), unchanged.
/**
 * The page editor's state (docs/SAAS-DESIGN.md §5.3), free of the DOM so it is unit-tested like AttendanceSheetState:
 * the document being edited, the selection, every outline / inspector operation, the autosave with If-Match
 * (DraftSaver), the publish / restore / reload flows and what the top bar shows (status chip, completeness, size).
 * Components call its methods and read its signals; it never touches HttpClient (SiteEditorApi does).
 */
import { computed, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  SITE_DOC_LIMITS, emptyPageDoc, emptySeo, jsonBytes, newSection, newSectionId, parsePageDoc,
  type CmsPageDto, type CmsPageNav, type CmsPublishIssue, type CmsPublishResponse, type CmsPublishState, type CmsSavePageDraftRequest,
  type L, type Lang, type SitePageDoc, type SiteSection, type SiteBlockType, type SiteSeo,
} from '@exam/shared';
import { DraftSaver, apiCode, httpStatus, isStale, publishIssuesOf, type SaveAnswer, type Timers } from './draft-saver';
import {
  duplicateSection, freshSectionId, insertSection, moveSection, removeSection, sectionIndex, setAt, updateSection, type FieldPath,
} from './doc-ops';
import type { SiteEditorApi } from './editor-api';
import { missingByLang, sectionIssues } from './inspector-model';

/** A page without its draft (what the top bar and the page tab show). */
export type PageMeta = Omit<CmsPageDto, 'draft' | 'draftRev'>;

/** The fields of the page tab (sent with every save). */
export type PageMetaPatch = Partial<Pick<PageMeta, 'title' | 'slug' | 'langs' | 'nav' | 'legalVersion'>>;

export interface PageEditorDeps {
  api: Pick<SiteEditorApi, 'loadPage' | 'saveDraft' | 'publish' | 'restore'>;
  timers?: Timers;
  /** autosave debounce (CMS_LIMITS.autosaveMs) */
  delayMs?: number;
  /** a save failed for good (not stale, not refused, not transient): tell the user */
  onSaveFailed?: (err: unknown) => void;
  /** the address typed was refused (taken by another page, or reserved): the rest keeps saving; tell the user once */
  onSlugRefused?: (err: unknown) => void;
  /** new section ids (tests pass a counter) */
  newId?: () => string;
}

/** Why the server refused the page's new address (409 cms_slug_taken / 422 cms_slug_invalid). */
export const SLUG_ERROR_CODES = ['cms_slug_taken', 'cms_slug_invalid'] as const;
export type SlugErrorCode = (typeof SLUG_ERROR_CODES)[number];
export const slugErrorCode = (e: unknown): SlugErrorCode | null => {
  const c = apiCode(e);
  return (SLUG_ERROR_CODES as readonly (string | null)[]).includes(c) ? (c as SlugErrorCode) : null;
};

export type PublishOutcome =
  | { ok: true; result: CmsPublishResponse }
  | { ok: false; reason: 'issues'; issues: CmsPublishIssue[] }
  | { ok: false; reason: 'stale' }
  | { ok: false; reason: 'error'; error: unknown };

/** The draft as the editor holds it: parsed with the catalog (defaults filled) when valid, kept as is otherwise. */
export function normalizeDoc(raw: unknown): SitePageDoc {
  const r = parsePageDoc(raw);
  if (r.success) return r.data;
  const d = (raw && typeof raw === 'object' ? raw : {}) as Partial<SitePageDoc>;
  return { sections: Array.isArray(d.sections) ? d.sections : [], seo: d.seo && typeof d.seo === 'object' ? { ...emptySeo(), ...d.seo } : emptySeo() };
}

/** Optional on CmsPageDto (proposed contract addition): the doc of the published version, for the change summary. */
const publishedDocOf = (p: CmsPageDto): SitePageDoc | null => {
  const raw = (p as CmsPageDto & { published?: unknown }).published;
  return raw && typeof raw === 'object' ? normalizeDoc(raw) : null;
};

export class PageEditorState {
  readonly loading = signal(true);
  readonly loadError = signal<unknown>(null);
  readonly meta = signal<PageMeta | null>(null);
  readonly doc = signal<SitePageDoc>(emptyPageDoc());
  /**
   * What the change summary compares with: the published doc when the API sends it, else the draft as it was when
   * the editor opened it (`baselineKind` says which), or null for a page never published.
   */
  readonly baseline = signal<SitePageDoc | null>(null);
  readonly baselineKind = signal<'published' | 'opened' | 'none'>('none');
  readonly selectedId = signal<string | null>(null);
  /** bumped after every successful save / restore: the preview reloads */
  readonly previewReload = signal(0);
  /** the preview's scroll position (from the frame's `scroll` messages) for the next reload's #y= */
  readonly scrollY = signal(0);
  /**
   * The address the server refused (another page has it, or it is reserved): shown under the address field and never
   * sent again, so every other change keeps saving; typing another address clears it. Publish waits until it is fixed.
   */
  readonly slugError = signal<{ slug: string; code: SlugErrorCode } | null>(null);

  readonly saver: DraftSaver<CmsSavePageDraftRequest>;
  readonly saveState = computed(() => this.saver.state());

  readonly selected = computed<SiteSection | null>(() => this.doc().sections.find((s) => s.id === this.selectedId()) ?? null);
  readonly langs = computed<Lang[]>(() => this.meta()?.langs ?? ['ar']);
  /** required-but-empty paths of every section, per offered language */
  readonly missing = computed(() => {
    const langs = this.langs();
    return new Map(this.doc().sections.map((s) => [s.id, missingByLang(s, langs)] as const));
  });
  /** zod problems of every section (`dataPath → message`); empty maps for valid sections */
  readonly issues = computed(() => new Map(this.doc().sections.map((s) => [s.id, sectionIssues(s)] as const)));
  /** UTF-8 size of the document against the 256 KB limit */
  readonly docBytes = computed(() => jsonBytes(this.doc()));
  readonly docTooLarge = computed(() => this.docBytes() > SITE_DOC_LIMITS.maxBytes);
  readonly sectionsFull = computed(() => this.doc().sections.length >= SITE_DOC_LIMITS.maxSections);
  /** the status chip: «مسودة» / «منشورة» / «تعديلات غير منشورة» / «مجدولة» */
  readonly publishState = computed<CmsPublishState>(() => this.meta()?.publishState ?? 'draft');

  private readonly newId: () => string;
  /** the slug the server has; a different one is sent with the next save */
  private savedSlug = '';
  /** the slug the save in flight carries (null: none) */
  private sentSlug: string | null = null;
  /** the address the server has (the top bar shows it while a typed one is refused) */
  readonly storedSlug = (): string => this.savedSlug;
  private pageId = 0;

  constructor(private readonly deps: PageEditorDeps) {
    this.newId = deps.newId ?? newSectionId;
    this.saver = new DraftSaver<CmsSavePageDraftRequest>({
      save: (rev, body) => this.deps.api.saveDraft(this.pageId, rev, body),
      body: () => this.body(),
      check: () => this.localProblems(),
      timers: deps.timers,
      delayMs: deps.delayMs,
      onSaved: (r) => this.afterSave(r),
      onFailed: (e) => this.deps.onSaveFailed?.(e),
      recover: (e) => this.slugRefused(e),
    });
  }

  /* ------------------------------------------------------------------ loading */

  async load(id: number): Promise<void> {
    this.pageId = id;
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.apply(await firstValueFrom(this.deps.api.loadPage(id)), true);
    } catch (e) {
      this.loadError.set(e);
    } finally {
      this.loading.set(false);
    }
  }

  /** «إعادة التحميل»: the server's draft replaces what is on screen (after a conflict, or on request). */
  reload(): Promise<void> {
    return this.load(this.pageId);
  }

  private apply(p: CmsPageDto, fresh: boolean): void {
    const { draft, draftRev, ...meta } = p;
    this.meta.set(meta);
    const doc = normalizeDoc(draft);
    this.doc.set(doc);
    this.savedSlug = p.slug;
    this.sentSlug = null;
    this.slugError.set(null);
    const published = publishedDocOf(p);
    if (published) {
      this.baseline.set(published);
      this.baselineKind.set('published');
    } else if (p.publishedVersionId === null) {
      this.baseline.set(null);
      this.baselineKind.set('none');
    } else if (fresh || this.baselineKind() !== 'published') {
      // published, unchanged since: the draft IS the published doc; changed since: compare with what was opened
      this.baseline.set(doc);
      this.baselineKind.set(p.publishState === 'published' ? 'published' : 'opened');
    }
    this.saver.reset(draftRev, p.draftUpdatedAt);
    if (this.selectedId() && sectionIndex(doc, this.selectedId()!) < 0) this.selectedId.set(null);
    this.previewReload.update((n) => n + 1);
  }

  dispose(): void {
    this.saver.dispose();
  }

  /* ------------------------------------------------------------------ selection */

  select(id: string | null): void {
    this.selectedId.set(id && sectionIndex(this.doc(), id) >= 0 ? id : null);
  }

  /* ------------------------------------------------------------------ outline operations */

  private change(fn: (doc: SitePageDoc) => SitePageDoc): void {
    const before = this.doc();
    const next = fn(before);
    if (next === before) return;
    this.doc.set(next);
    this.saver.touch();
  }

  /** «إضافة قسم»: a new section of `type` (its defaults, the given layout) at `index` (after the selection, else last). */
  addSection(type: SiteBlockType, variant?: string, index?: number): string | null {
    const doc = this.doc();
    if (doc.sections.length >= SITE_DOC_LIMITS.maxSections) return null;
    const id = freshSectionId(doc, this.newId);
    const section = newSection(type, id);
    if (variant) section.variant = variant;
    const sel = this.selectedId() ? sectionIndex(doc, this.selectedId()!) : -1;
    const at = index ?? (sel >= 0 ? sel + 1 : doc.sections.length);
    this.change((d) => insertSection(d, section as SiteSection, at));
    this.selectedId.set(id);
    return id;
  }

  moveSection(from: number, to: number): void {
    this.change((d) => moveSection(d, from, to));
  }

  /** «تكرار»: a copy right after the original, selected. */
  duplicate(id: string): string | null {
    const doc = this.doc();
    const i = sectionIndex(doc, id);
    if (i < 0 || doc.sections.length >= SITE_DOC_LIMITS.maxSections) return null;
    const copy = duplicateSection(doc.sections[i]!, freshSectionId(doc, this.newId));
    this.change((d) => insertSection(d, copy, i + 1));
    this.selectedId.set(copy.id);
    return copy.id;
  }

  /** «حذف»: the section goes; the selection moves to its neighbour. */
  remove(id: string): void {
    const doc = this.doc();
    const i = sectionIndex(doc, id);
    if (i < 0) return;
    this.change((d) => removeSection(d, id));
    if (this.selectedId() === id) {
      const rest = this.doc().sections;
      this.selectedId.set(rest[Math.min(i, rest.length - 1)]?.id ?? null);
    }
  }

  /** «إخفاء» in one language (the «الظهور» tab; the outline's eye hides the section in every offered language). */
  setHidden(id: string, lang: Lang, hidden: boolean): void {
    this.change((d) => updateSection(d, id, (s) => {
      const h = { ar: s.hidden?.ar ?? false, en: s.hidden?.en ?? false, [lang]: hidden };
      const next: SiteSection = { ...s, hidden: h };
      if (!h.ar && !h.en) delete next.hidden;
      return next;
    }));
  }

  /** The outline's eye: hidden everywhere ↔ shown everywhere. */
  toggleHidden(id: string): void {
    const s = this.doc().sections.find((x) => x.id === id);
    if (!s) return;
    const hide = !this.isHiddenEverywhere(s);
    this.change((d) => updateSection(d, id, (x) => {
      const next = { ...x };
      if (hide) next.hidden = { ar: true, en: true };
      else delete next.hidden;
      return next;
    }));
  }

  isHiddenEverywhere(s: SiteSection): boolean {
    return this.langs().every((l) => !!s.hidden?.[l]);
  }

  setAnchor(id: string, anchor: string | null): void {
    const a = anchor?.trim() || null;
    this.change((d) => updateSection(d, id, (s) => {
      if ((s.anchor ?? null) === a) return s;
      const next = { ...s };
      if (a) next.anchor = a;
      else delete next.anchor;
      return next;
    }));
  }

  setVariant(id: string, variant: string): void {
    this.change((d) => updateSection(d, id, (s) => (s.variant === variant ? s : { ...s, variant })));
  }

  setDesign(id: string, patch: Partial<NonNullable<SiteSection['design']>>): void {
    this.change((d) => updateSection(d, id, (s) => ({ ...s, design: { background: 'default', spacing: 'm', ...s.design, ...patch } })));
  }

  /** One field of a section's data (`path` inside `data`). */
  setField(id: string, path: FieldPath, value: unknown): void {
    this.change((d) => updateSection(d, id, (s) => ({ ...s, data: setAt(s.data, path, value) })));
  }

  setSeo(patch: Partial<SiteSeo>): void {
    this.change((d) => ({ ...d, seo: { ...d.seo, ...patch } }));
  }

  /** The page tab (title, address, languages, menus, legal version): saved with the draft. */
  setMeta(patch: PageMetaPatch): void {
    const m = this.meta();
    if (!m) return;
    this.meta.set({ ...m, ...patch });
    if (patch.slug !== undefined && patch.slug !== this.slugError()?.slug) this.slugError.set(null);
    this.saver.touch();
  }

  setTitle(title: L): void {
    this.setMeta({ title });
  }

  setNav(nav: CmsPageNav): void {
    this.setMeta({ nav });
  }

  /* ------------------------------------------------------------------ saving */

  private body(): CmsSavePageDraftRequest {
    const m = this.meta()!;
    const body: CmsSavePageDraftRequest = { draft: this.doc(), title: m.title, nav: m.nav, langs: m.langs, legalVersion: m.legalVersion };
    // a new address, unless the server just refused that very one
    if (m.slug !== this.savedSlug && m.slug !== this.slugError()?.slug) body.slug = m.slug;
    this.sentSlug = body.slug ?? null;
    return body;
  }

  /** DraftSaver.recover: a refused address is kept out of the next saves (the rest saves); true when that changed the body. */
  private slugRefused(e: unknown): boolean {
    const code = slugErrorCode(e);
    if (!code || this.sentSlug === null) return false;
    this.slugError.set({ slug: this.sentSlug, code });
    this.sentSlug = null;
    this.deps.onSlugRefused?.(e);
    return true;
  }

  /** What keeps a save from being sent: the page doc fails its zod schema (paths, 'sections.3.data.items.0.icon'). */
  private localProblems(): string[] {
    const r = parsePageDoc(this.doc());
    return r.success ? [] : r.error.issues.map((i) => i.path.map(String).join('.') || i.message);
  }

  private afterSave(r: SaveAnswer): void {
    if (r.draft) this.adoptServerDraft(r.draft);
    if (this.sentSlug !== null) this.savedSlug = this.sentSlug;
    this.sentSlug = null;
    const m = this.meta();
    if (m) {
      if (m.publishState === 'published') this.meta.set({ ...m, publishState: 'changed' });
    }
    this.previewReload.update((n) => n + 1);
  }

  /**
   * A save may answer with the draft the server stored when it filled something in — the poster of a video section,
   * captured from YouTube (A2: `draft` beside the revision). The editor takes those posters into what is on screen
   * (only where the section still shows the same video without a poster), so nothing typed meanwhile is lost; the
   * server already stored them, so this is no new change to save.
   */
  private adoptServerDraft(raw: unknown): void {
    const server = new Map(normalizeDoc(raw).sections.map((s) => [s.id, s] as const));
    type Video = { youtubeId: string | null; poster: unknown };
    const doc = this.doc();
    let changed = false;
    const sections = doc.sections.map((s) => {
      const theirs = server.get(s.id);
      if (s.type !== 'video' || theirs?.type !== 'video') return s;
      const mine = s.data as Video;
      const filled = theirs.data as Video;
      if (mine.poster || !filled.poster || filled.youtubeId !== mine.youtubeId) return s;
      changed = true;
      return { ...s, data: { ...s.data, poster: filled.poster } } as SiteSection;
    });
    if (changed) this.doc.set({ ...doc, sections });
  }

  /* ------------------------------------------------------------------ publish / restore */

  /** «نشر الآن» (publishAt null) or «جدولة النشر» (an ISO time in the future): saves first, then publishes. */
  async publish(opts: { publishAt?: string | null; note?: string | null } = {}): Promise<PublishOutcome> {
    const saved = await this.saver.flush();
    if (!saved) {
      const st = this.saver.state();
      if (st === 'stale') return { ok: false, reason: 'stale' };
      if (st === 'invalid') {
        const issues = this.saver.problems().filter((p): p is CmsPublishIssue => typeof p === 'object');
        return { ok: false, reason: 'issues', issues };
      }
      return { ok: false, reason: 'error', error: this.saver.lastError() };
    }
    try {
      const result = await firstValueFrom(this.deps.api.publish(this.pageId, { draftRev: this.saver.rev(), publishAt: opts.publishAt ?? null, note: opts.note ?? null }));
      const m = this.meta()!;
      const scheduled = !!result.publishAt && !result.publishedAt;
      this.meta.set({
        ...m,
        status: scheduled ? 'scheduled' : 'published',
        publishState: scheduled ? 'scheduled' : 'published',
        publishAt: result.publishAt,
        publishedVersionId: result.versionId ?? m.publishedVersionId,
        publishedVersionNo: result.versionNo ?? m.publishedVersionNo,
      });
      if (!scheduled) {
        this.baseline.set(this.doc());
        this.baselineKind.set('published');
      }
      return { ok: true, result };
    } catch (e) {
      if (isStale(e)) {
        this.saver.state.set('stale');
        return { ok: false, reason: 'stale' };
      }
      if (httpStatus(e) === 422) return { ok: false, reason: 'issues', issues: publishIssuesOf(e) };
      return { ok: false, reason: 'error', error: e };
    }
  }

  /** «استعادة»: the version is copied into the draft on the server, then the editor shows it (not published yet). */
  async restore(versionNo: number): Promise<void> {
    // unsaved edits are replaced by the version: nothing more is sent until the restored draft is loaded
    this.saver.hold();
    try {
      await firstValueFrom(this.deps.api.restore(this.pageId, versionNo));
      this.apply(await firstValueFrom(this.deps.api.loadPage(this.pageId)), false);
    } catch (e) {
      this.saver.release();
      throw e;
    }
  }
}
