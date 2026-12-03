// Copied from ECMS Pro apps/web/src/app/shared/site-editor/testing.ts (commit 22554e87), unchanged.
/**
 * Test helpers of the site editor's specs (imported by *.spec.ts only; never by app code): a fake clock for the
 * Timers seam and a microtask flush.
 */
import type { Timers } from './draft-saver';

interface Pending {
  id: number;
  at: number;
  fn: () => void;
}

/** A manual clock: `advance(ms)` runs every timer that falls due, in order. */
export class FakeTimers implements Timers {
  now = 0;
  private seq = 0;
  private pending: Pending[] = [];

  set(fn: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.pending.push({ id, at: this.now + ms, fn });
    return id;
  }

  clear(handle: unknown): void {
    this.pending = this.pending.filter((p) => p.id !== handle);
  }

  /** timers still waiting (their delays from now) */
  get delays(): number[] {
    return this.pending.map((p) => p.at - this.now).sort((a, b) => a - b);
  }

  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const due = this.pending.filter((p) => p.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      this.pending = this.pending.filter((p) => p !== due);
      this.now = due.at;
      due.fn();
    }
    this.now = end;
  }
}

/** Let pending promise callbacks run (several turns: firstValueFrom → async function → finally). */
export async function flush(turns = 10): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve();
}

/** An HttpErrorResponse-like error with an ApiError body. */
export const httpError = (status: number, code?: string, details?: unknown) => ({
  status,
  error: code ? { statusCode: status, code, message: { ar: 'x', en: 'x' }, ...(details !== undefined ? { details } : {}) } : null,
});
