// Copied from ECMS Pro apps/web/src/app/shared/site-editor/schedule.spec.ts (commit 22554e87), unchanged.
import { describe, expect, it } from 'vitest';
import { SCHEDULE_MIN_AHEAD_MS, cairoToIso, isFutureEnough, isoToCairo } from './schedule';

describe('schedule (Africa/Cairo)', () => {
  it('winter: Cairo is UTC+2', () => {
    expect(cairoToIso('2026-01-15', '09:30')).toBe('2026-01-15T07:30:00.000Z');
    expect(isoToCairo('2026-01-15T07:30:00.000Z')).toEqual({ date: '2026-01-15', time: '09:30' });
  });

  it('summer time: Cairo is UTC+3', () => {
    expect(cairoToIso('2026-07-01', '00:15')).toBe('2026-06-30T21:15:00.000Z');
    expect(isoToCairo('2026-06-30T21:15:00.000Z')).toEqual({ date: '2026-07-01', time: '00:15' });
  });

  it('round-trips across the year', () => {
    for (const d of ['2026-03-01', '2026-04-30', '2026-05-01', '2026-10-29', '2026-10-31', '2026-12-31']) {
      const iso = cairoToIso(d, '18:45')!;
      expect(isoToCairo(iso), d).toEqual({ date: d, time: '18:45' });
    }
  });

  it('malformed input → null', () => {
    expect(cairoToIso('2026-1-5', '09:30')).toBeNull();
    expect(cairoToIso('2026-01-05', '9:30')).toBeNull();
    expect(cairoToIso(null, '09:30')).toBeNull();
    expect(isoToCairo('nope')).toBeNull();
  });

  it('isFutureEnough', () => {
    const now = Date.parse('2026-10-08T10:00:00Z');
    expect(isFutureEnough(new Date(now + SCHEDULE_MIN_AHEAD_MS).toISOString(), now)).toBe(true);
    expect(isFutureEnough(new Date(now + 60_000).toISOString(), now)).toBe(false);
    expect(isFutureEnough(null, now)).toBe(false);
  });
});
