/**
 * Calendar-day maths in a company's own time zone, so "today" and "overdue" are right
 * wherever the server runs (a VPS is usually on UTC, the customer is usually in India).
 */

/** How far the zone is ahead of UTC at the given moment, in ms. */
function offsetMs(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The moment the day containing `at` starts, in zone `tz`. */
export function startOfDay(tz: string, at = new Date()): Date {
  const local = new Date(at.getTime() + offsetMs(tz, at));
  local.setUTCHours(0, 0, 0, 0);
  const guess = new Date(local.getTime() - offsetMs(tz, local));
  // Re-check once in case a daylight-saving change falls between midnight and `at`.
  return new Date(local.getTime() - offsetMs(tz, guess));
}

/** Start of today and of tomorrow in zone `tz`. */
export function todayRange(tz: string, at = new Date()) {
  const start = startOfDay(tz, at);
  const end = startOfDay(tz, new Date(start.getTime() + 36 * 3_600_000)); // +36h always lands in the next day
  return { start, end };
}

/** "2026-12-22": the calendar date of a moment in zone `tz`. */
export function dayKey(tz: string, at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}
