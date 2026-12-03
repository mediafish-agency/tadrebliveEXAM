// Copied from ECMS Pro apps/web/src/app/shared/site-editor/draft-saver.ts (commit 22554e87), changed: the error body type is local (exam shared has none).
/**
 * Autosave of a CMS draft with optimistic concurrency (docs/SAAS-DESIGN.md §1.4 item 2, §5.3 "Top bar"): every change
 * restarts an 800 ms timer (CMS_LIMITS.autosaveMs); the save sends the revision it started from as `If-Match: "<rev>"`
 * and keeps the new one the server answers. Used by the page editor, the post editor and every global editor.
 *
 *  - typing without a pause still saves at least every SAVE_MAX_WAIT_MS (the debounce alone would wait for one);
 *  - a change made while a save is in flight is saved right after it (nothing is ever sent twice at once);
 *  - 409 (cms_stale_draft): another editor saved in between → 'stale'; nothing is sent any more until the owner reloads
 *    («عدّل شخص آخر هذه الصفحة. أعد التحميل.»), so the other person's work is never overwritten;
 *  - 422 / 413: the server refused the content → 'invalid' with its issues; the next change tries again;
 *  - a local check (the zod schema) that fails keeps the save from being sent at all → 'invalid' with the paths;
 *  - a refusal the owner can fix by sending something else (recover(): a slug another page already has) → the owner
 *    changes what the next body carries and the rest of the changes are saved after the debounce;
 *  - network / 5xx / 429: 'error', retried automatically after 5 s, doubling up to 30 s;
 *  - anything else (403…): 'error', reported once through onFailed; the next change tries again.
 * Pure (signals + an injectable timer), unit-tested in draft-saver.spec.ts.
 */
import { computed, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import { CMS_LIMITS, type CmsPublishIssue, type CmsSaveDraftResponse } from '@exam/shared';

/** The BFF's error body (apps/api core/http/errors.ts apiError; ZodPipe adds `issues`). */
interface ApiError {
  code: string;
  details?: unknown;
  issues?: { path: string; code: string }[];
}

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'stale' | 'invalid';

/** A save's answer: the new revision, and the stored `draft` when the server filled something in (a page's video poster). */
export type SaveAnswer = CmsSaveDraftResponse & { draft?: unknown };

/** setTimeout / clearTimeout, replaced by a fake clock in tests. */
export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}
export const browserTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** continuous changes are saved at least this often (5 s), whatever the debounce */
export const SAVE_MAX_WAIT_MS = 5000;

/** first automatic retry after a transient failure; doubles up to RETRY_MAX_MS */
export const RETRY_MS = 5000;
export const RETRY_MAX_MS = 30_000;

/** The HTTP status of an HttpErrorResponse-like error (0 = network). */
export const httpStatus = (e: unknown): number | null => {
  const s = (e as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : null;
};
/** The ApiError body's `code`, if any. */
export const apiCode = (e: unknown): string | null => {
  const c = (e as { error?: Partial<ApiError> } | null)?.error?.code;
  return typeof c === 'string' ? c : null;
};
/** Worth retrying by itself: the network, a gateway, the server or a rate limit. */
export const isTransient = (e: unknown): boolean => {
  const s = httpStatus(e);
  return s === 0 || s === 408 || s === 429 || (s !== null && s >= 500);
};
/** 409 cms_stale_draft (or a bare 409: the only conflict a draft save has). */
export const isStale = (e: unknown): boolean => httpStatus(e) === 409 && (apiCode(e) ?? 'cms_stale_draft') === 'cms_stale_draft';

/**
 * The publish issues of a 422 answer: `details.issues` (CmsPublishIssue[]), `details` itself when it is the array, or the
 * generic `issues` (path + code) mapped onto page-level issues.
 */
export function publishIssuesOf(e: unknown): CmsPublishIssue[] {
  const body = (e as { error?: Partial<ApiError> & { details?: unknown } } | null)?.error;
  if (!body) return [];
  const d = body.details as unknown;
  const list = Array.isArray(d) ? d : Array.isArray((d as { issues?: unknown } | null)?.issues) ? (d as { issues: unknown[] }).issues : null;
  if (list) return list.filter(isIssue);
  return (body.issues ?? []).map((i) => ({ sectionId: null, path: i.path, lang: null, code: 'required' as const }));
}
const isIssue = (v: unknown): v is CmsPublishIssue =>
  !!v && typeof v === 'object' && typeof (v as CmsPublishIssue).path === 'string' && typeof (v as CmsPublishIssue).code === 'string';

export interface DraftSaverOptions<B> {
  /** PUT `body` with `If-Match: "<rev>"` */
  save: (rev: number, body: B) => Observable<SaveAnswer>;
  /** the body to send (read when the save starts) */
  body: () => B;
  /** local problems that keep the save from being sent (e.g. zod paths); empty = fine */
  check?: () => readonly string[];
  timers?: Timers;
  /** debounce (CMS_LIMITS.autosaveMs) */
  delayMs?: number;
  /** the longest a change waits while changes keep coming (SAVE_MAX_WAIT_MS) */
  maxWaitMs?: number;
  /** a save went through (the preview reloads) */
  onSaved?: (r: SaveAnswer) => void;
  /** a permanent failure (not stale, not invalid, not transient) */
  onFailed?: (err: unknown) => void;
  /**
   * A refused save the owner can work around by changing what `body()` sends next (a page / post address another one
   * already has: 409 cms_slug_taken, 422 cms_slug_invalid). Return true once the body changed: the pending changes
   * are saved again after the debounce, so nothing else typed is held back by the refused value.
   */
  recover?: (err: unknown) => boolean;
}

export class DraftSaver<B> {
  readonly state = signal<SaveState>('idle');
  /** the draft revision the next save starts from */
  readonly rev = signal(0);
  /** ISO timestamp of the last successful save */
  readonly savedAt = signal<string | null>(null);
  /** why the state is 'invalid': local check paths (strings) or the server's issues */
  readonly problems = signal<readonly (string | CmsPublishIssue)[]>([]);
  readonly lastError = signal<unknown>(null);
  /** changes that are not stored yet (dirty, saving, failed, refused or stale) */
  readonly unsaved = computed(() => {
    this.state();
    return this.seq() !== this.savedSeq();
  });

  private readonly seq = signal(0);
  private readonly savedSeq = signal(0);
  private readonly timers: Timers;
  private readonly delay: number;
  private readonly maxWait: number;
  private timer: unknown = null;
  /** started by the first change after a save: a save runs when it fires even if the changes never pause */
  private maxTimer: unknown = null;
  private inflight: Promise<boolean> | null = null;
  private retryMs = RETRY_MS;
  private disposed = false;
  /** hold(): no save is sent (a restore replaces the draft) until reset() or release() */
  private held = false;

  constructor(private readonly opts: DraftSaverOptions<B>) {
    this.timers = opts.timers ?? browserTimers;
    this.delay = opts.delayMs ?? CMS_LIMITS.autosaveMs;
    this.maxWait = opts.maxWaitMs ?? SAVE_MAX_WAIT_MS;
  }

  /** A freshly loaded draft: revision `rev`, nothing unsaved. */
  reset(rev: number, savedAt: string | null = null): void {
    this.cancel();
    this.cancelMax();
    this.held = false;
    this.seq.set(0);
    this.savedSeq.set(0);
    this.rev.set(rev);
    this.savedAt.set(savedAt);
    this.problems.set([]);
    this.lastError.set(null);
    this.retryMs = RETRY_MS;
    this.state.set('idle');
  }

  /** Something changed: save after the debounce. A stale draft only counts the change (it is never sent). */
  touch(): void {
    if (this.disposed) return;
    this.seq.update((n) => n + 1);
    if (this.state() === 'stale' || this.held) return;
    if (this.state() !== 'saving') this.state.set('dirty');
    this.schedule(this.delay);
    this.maxTimer ??= this.timers.set(() => {
      this.maxTimer = null;
      void this.run();
    }, this.maxWait);
  }

  /** Save now (before publishing, leaving the page…): true when nothing unsaved is left. */
  async flush(): Promise<boolean> {
    this.cancel();
    const ok = await this.run();
    // a refusal recover() worked around: the rest is saved now rather than after the debounce
    if (!ok && this.state() === 'dirty' && this.pending()) {
      this.cancel();
      return this.run();
    }
    return ok;
  }

  /** Send nothing until reset() (the draft is about to be replaced) or release(). */
  hold(): void {
    this.held = true;
    this.cancel();
    this.cancelMax();
  }

  /** Undo hold() (the replacement failed): pending changes are saved again. */
  release(): void {
    if (!this.held) return;
    this.held = false;
    if (this.pending() && this.state() !== 'stale') this.schedule(this.delay);
  }

  /** The page is gone: no more timers or saves. */
  dispose(): void {
    this.disposed = true;
    this.cancel();
    this.cancelMax();
  }

  private pending(): boolean {
    return this.seq() !== this.savedSeq();
  }

  private cancel(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  private cancelMax(): void {
    if (this.maxTimer !== null) this.timers.clear(this.maxTimer);
    this.maxTimer = null;
  }

  private schedule(ms: number): void {
    this.cancel();
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.run();
    }, ms);
  }

  private async run(): Promise<boolean> {
    // whatever this run decides, the next change starts a new longest wait
    this.cancelMax();
    if (this.disposed || this.held || this.state() === 'stale') return !this.pending();
    if (this.inflight) {
      await this.inflight;
      return this.pending() && this.state() !== 'stale' ? this.run() : !this.pending();
    }
    if (!this.pending()) {
      if (this.state() === 'dirty') this.state.set('saved');
      return true;
    }
    const local = this.opts.check?.() ?? [];
    if (local.length) {
      this.problems.set(local);
      this.state.set('invalid');
      return false;
    }
    const seq = this.seq();
    const body = this.opts.body();
    this.cancel();
    this.state.set('saving');
    const attempt = (async (): Promise<boolean> => {
      try {
        const r = await firstValueFrom(this.opts.save(this.rev(), body));
        this.rev.set(r.draftRev);
        this.savedAt.set(r.draftUpdatedAt);
        this.savedSeq.set(seq);
        this.problems.set([]);
        this.lastError.set(null);
        this.retryMs = RETRY_MS;
        if (this.pending()) {
          this.state.set('dirty');
          this.schedule(this.delay);
        } else this.state.set('saved');
        this.opts.onSaved?.(r);
        return true;
      } catch (e) {
        this.lastError.set(e);
        if (isStale(e)) {
          this.cancel();
          this.state.set('stale');
        } else if (this.opts.recover?.(e)) {
          this.state.set('dirty');
          this.schedule(this.delay);
        } else if (httpStatus(e) === 422 || httpStatus(e) === 413) {
          const issues = publishIssuesOf(e);
          this.problems.set(issues.length ? issues : [apiCode(e) ?? 'invalid']);
          this.state.set('invalid');
        } else if (isTransient(e)) {
          this.state.set('error');
          this.schedule(this.retryMs);
          this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
        } else {
          this.state.set('error');
          this.opts.onFailed?.(e);
        }
        return false;
      }
    })();
    this.inflight = attempt;
    try {
      return await attempt;
    } finally {
      this.inflight = null;
    }
  }
}
