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

/** "2026-12": the calendar month of a moment in zone `tz`. */
export function monthKey(tz: string, at: Date): string {
  return dayKey(tz, at).slice(0, 7);
}

/** Start of a calendar month ("2026-12") and of the next one, in zone `tz`. */
export function monthRange(tz: string, month: string) {
  const [y, m] = month.split('-').map(Number);
  return { start: startOfDay(tz, new Date(Date.UTC(y, m - 1, 1, 12))), end: startOfDay(tz, new Date(Date.UTC(y, m, 1, 12))) };
}

/** The 12 months of an Indian financial year (April to March) that starts in `fy`. */
export function fyMonths(fy: number): string[] {
  return Array.from({ length: 12 }, (_, i) => {
    const m = 4 + i;
    return `${m > 12 ? fy + 1 : fy}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;
  });
}

/** The moment a calendar date ("2026-12-22", or a @db.Date value) starts in zone `tz`. */
export function dayStart(tz: string, date: string | Date): Date {
  const key = typeof date === 'string' ? date : date.toISOString().slice(0, 10);
  return startOfDay(tz, new Date(key + 'T12:00:00Z'));
}

/** True if a moment falls on or before the given calendar date (in zone `tz`): "done on time". */
export function byEndOf(tz: string, at: Date, date: Date) {
  return at < dayStart(tz, new Date(date.getTime() + 86_400_000));
}
