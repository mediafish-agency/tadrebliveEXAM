/**
 * Fixed-window counters for the per-phone, per-identifier and per-IP limits of 05 §3 (Nest's ThrottlerGuard only
 * knows the route and the IP). One key may carry several windows: OTP send is 1 per 60 s, 3 per 15 min, 6 per day.
 * shortcut: in memory, so one process only (03 D9) and counters reset when the process restarts (a deploy); move
 * the map to a Postgres table if the BFF ever runs a second process.
 */
export interface Rule {
  key: string;
  limit: number;
  windowMs: number;
}

const SWEEP_AT = 50_000;

export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Seconds until every rule has room again; 0 = all have room now. Counts nothing. */
  retryAfter(rules: Rule[]): number {
    const t = this.now();
    let wait = 0;
    for (const r of rules) {
      const h = this.live(r, t);
      if (h && h.count >= r.limit) wait = Math.max(wait, Math.ceil((h.resetAt - t) / 1000));
    }
    return wait;
  }

  /** Count one hit on every rule. */
  hit(rules: Rule[]): void {
    const t = this.now();
    if (this.hits.size > SWEEP_AT) for (const [k, h] of this.hits) if (h.resetAt <= t) this.hits.delete(k);
    for (const r of rules) {
      const h = this.live(r, t);
      if (h) h.count += 1;
      else this.hits.set(id(r), { count: 1, resetAt: t + r.windowMs });
    }
  }

  /** Hits in the rule's current window. */
  count(r: Rule): number {
    return this.live(r, this.now())?.count ?? 0;
  }

  clear(rules: Rule[]): void {
    for (const r of rules) this.hits.delete(id(r));
  }

  private live(r: Rule, t: number): { count: number; resetAt: number } | undefined {
    const h = this.hits.get(id(r));
    return h && h.resetAt > t ? h : undefined;
  }
}

const id = (r: Rule): string => `${r.windowMs}|${r.key}`;
