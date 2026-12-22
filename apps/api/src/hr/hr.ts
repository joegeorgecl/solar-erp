// Calendar maths for HR: pay periods, holidays and weekly offs, company-local times.
import { dayStart } from '../common/dates';

/** "2026-12-22" as the Date stored in a DATE column. */
export const asDate = (key: string) => new Date(`${key}T00:00:00Z`);
export const keyOf = (d: Date) => d.toISOString().slice(0, 10);
export const addDaysKey = (key: string, n: number) => keyOf(new Date(asDate(key).getTime() + n * 86_400_000));
/** 0 = Sunday … 6 = Saturday. */
export const weekday = (key: string) => asDate(key).getUTCDay();

/** Days from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let k = from; k <= to; k = addDaysKey(k, 1)) out.push(k);
  return out;
}

/**
 * The pay period containing `today`, moved by `offset` periods. A period starts on day `start`
 * of a month and ends the day before that in the next month (start 1 = the calendar month).
 */
export function payPeriod(start: number, today: string, offset = 0) {
  let [y, m] = today.split('-').map(Number);
  const d = Number(today.slice(8, 10));
  if (d < start) m -= 1;
  m += offset;
  const first = new Date(Date.UTC(y, m - 1, start));
  const next = new Date(Date.UTC(y, m, start));
  return { from: keyOf(first), to: addDaysKey(keyOf(next), -1) };
}

/** Minutes past midnight for "09:30". */
export const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** The moment "09:30" happens on a company-local date. */
export const localTime = (tz: string, key: string, hhmm: string) => new Date(dayStart(tz, key).getTime() + minutesOf(hhmm) * 60_000);

/** "09:30" for a moment, in the company's zone. */
export const hhmmOf = (tz: string, at: Date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);

/** Late if the day started after the company's late mark. */
export const isLate = (lateAfter: string | null, tz: string, inAt: Date) => !!lateAfter && minutesOf(hhmmOf(tz, inAt)) > minutesOf(lateAfter);

export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const KIND_LABEL = {
  MISSED_DAY: 'Missed day',
  FIELD_DUTY: 'Field duty',
  MISSED_OUT: 'Missed check-out',
  WRONG_TIMES: 'Wrong times',
} as const;
