// Copied from ECMS Pro apps/web/src/app/features/admin/content/global-editor.state.ts (commit 22554e87), unchanged.
/**
 * Editing one `cms_globals` key (navigation, footer, SEO defaults, announcement, consent texts, contact, social, signup
 * texts): the draft autosaves with If-Match exactly like a page (DraftSaver), «نشر» publishes the saved revision, and
 * the status chip compares the draft with what is live. Pure; global-editor.state.spec.ts.
 */
import { computed, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import type { CmsGlobalDto, CmsGlobalKey, CmsPublishState, CmsSaveDraftResponse } from '@exam/shared';
import { DraftSaver, httpStatus, isStale, type Timers } from '../../../shared/site-editor/draft-saver';
import { globalProblems, missingGlobalTexts, normalizeGlobal, type GlobalShapes } from './globals';

export interface GlobalEditorDeps<K extends CmsGlobalKey> {
  key: K;
  load: () => Observable<CmsGlobalDto<unknown>>;
  save: (rev: number, draft: GlobalShapes[K]) => Observable<CmsSaveDraftResponse>;
  publish: (draftRev: number) => Observable<unknown>;
  timers?: Timers;
  delayMs?: number;
  onSaveFailed?: (err: unknown) => void;
}

export type GlobalPublishOutcome = { ok: true } | { ok: false; reason: 'stale' | 'invalid' | 'incomplete' | 'error'; error?: unknown };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class GlobalEditorState<K extends CmsGlobalKey> {
  readonly loading = signal(true);
  readonly loadError = signal<unknown>(null);
  readonly value = signal<GlobalShapes[K] | null>(null);
  readonly published = signal<GlobalShapes[K] | null>(null);
  readonly publishedAt = signal<string | null>(null);
  readonly publishing = signal(false);
  readonly saver: DraftSaver<GlobalShapes[K]>;
  /** the values the API would refuse (paths), shown next to their fields */
  readonly problems = computed(() => {
    const v = this.value();
    return v ? globalProblems(this.deps.key, v) : [];
  });
  /** `<path>:<lang>` of the required texts still empty: publish is refused until they are filled */
  readonly missing = computed(() => {
    const v = this.value();
    return v ? missingGlobalTexts(this.deps.key, v) : new Set<string>();
  });
  readonly publishState = computed<CmsPublishState>(() => {
    const p = this.published();
    if (!p) return 'draft';
    return same(p, this.value()) && !this.saver.unsaved() ? 'published' : 'changed';
  });

  constructor(private readonly deps: GlobalEditorDeps<K>) {
    this.saver = new DraftSaver<GlobalShapes[K]>({
      save: (rev, body) => deps.save(rev, body),
      body: () => this.value()!,
      check: () => this.problems(),
      timers: deps.timers,
      delayMs: deps.delayMs,
      onFailed: (e) => deps.onSaveFailed?.(e),
    });
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const dto = await firstValueFrom(this.deps.load());
      this.value.set(normalizeGlobal(this.deps.key, dto.draft ?? dto.published));
      this.published.set(dto.published === null || dto.published === undefined ? null : normalizeGlobal(this.deps.key, dto.published));
      this.publishedAt.set(dto.publishedAt);
      this.saver.reset(dto.draftRev, null);
    } catch (e) {
      this.loadError.set(e);
    } finally {
      this.loading.set(false);
    }
  }

  /** A new value (the screen's form): autosaved. */
  set(v: GlobalShapes[K]): void {
    if (same(v, this.value())) return;
    this.value.set(v);
    this.saver.touch();
  }

  update(fn: (v: GlobalShapes[K]) => GlobalShapes[K]): void {
    const v = this.value();
    if (v) this.set(fn(v));
  }

  /** «نشر»: the pending changes are saved, then that revision is published. */
  async publish(): Promise<GlobalPublishOutcome> {
    if (this.publishing()) return { ok: false, reason: 'error' };
    if (this.missing().size) return { ok: false, reason: 'incomplete' };
    this.publishing.set(true);
    try {
      if (!(await this.saver.flush())) {
        const st = this.saver.state();
        return { ok: false, reason: st === 'stale' ? 'stale' : st === 'invalid' ? 'invalid' : 'error', error: this.saver.lastError() };
      }
      await firstValueFrom(this.deps.publish(this.saver.rev()));
      this.published.set(structuredClone(this.value()));
      this.publishedAt.set(new Date().toISOString());
      return { ok: true };
    } catch (e) {
      if (isStale(e)) {
        this.saver.state.set('stale');
        return { ok: false, reason: 'stale' };
      }
      return { ok: false, reason: httpStatus(e) === 422 ? 'invalid' : 'error', error: e };
    } finally {
      this.publishing.set(false);
    }
  }

  dispose(): void {
    this.saver.dispose();
  }
}

/** The completeness marks of a bilingual text at `path` (BilingualText `[missing]`). */
export function missingMarks(missing: ReadonlySet<string>, path: string): { ar: boolean; en: boolean } {
  return { ar: missing.has(`${path}:ar`), en: missing.has(`${path}:en`) };
}
