// Copied from ECMS Pro apps/web/src/app/shared/site-editor/schedule.ts (commit 22554e87), unchanged.
/**
 * «جدولة النشر» is typed as a date and a 12-hour time in Egypt's own clock (Africa/Cairo, which has summer time again
 * since 2023) whatever the browser's time zone is; the API receives an ISO instant. Pure; schedule.spec.ts.
 */

const PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** The Cairo wall-clock time of an instant, as if it were UTC (ms). */
function cairoWallMs(utcMs: number): number {
  const p = Object.fromEntries(PARTS.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p['year']), Number(p['month']) - 1, Number(p['day']), Number(p['hour']) % 24, Number(p['minute']), Number(p['second']));
}

/** 'YYYY-MM-DD' + 'HH:mm' in Cairo → an ISO instant (UTC); null when either is malformed. */
export function cairoToIso(date: string | null | undefined, time: string | null | undefined): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  const tm = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(time ?? '');
  if (!dm || !tm) return null;
  const target = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]));
  let guess = target - 2 * 3_600_000;
  for (let i = 0; i < 3; i++) guess += target - cairoWallMs(guess);
  return new Date(guess).toISOString();
}

/** An ISO instant → its Cairo date and 'HH:mm'. */
export function isoToCairo(iso: string): { date: string; time: string } | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const wall = new Date(cairoWallMs(ms)).toISOString();
  return { date: wall.slice(0, 10), time: wall.slice(11, 16) };
}

/** A scheduled time must be at least this far ahead (the API's scheduler runs every minute). */
export const SCHEDULE_MIN_AHEAD_MS = 2 * 60_000;

export const isFutureEnough = (iso: string | null, now: number = Date.now()): boolean =>
  !!iso && Date.parse(iso) - now >= SCHEDULE_MIN_AHEAD_MS;
