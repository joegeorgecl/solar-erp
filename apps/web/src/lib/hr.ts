// HR: calendar (holidays, weekly offs, pay period), corrections and employee records.
import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import { useMe } from './auth';

export type CorrectionKind = 'MISSED_DAY' | 'FIELD_DUTY' | 'MISSED_OUT' | 'WRONG_TIMES';
export type CorrectionStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';

export const KIND: Record<CorrectionKind, { label: string; hint: string }> = {
  MISSED_DAY: { label: 'Missed day', hint: 'I worked but forgot to start my day in the app' },
  FIELD_DUTY: { label: 'Field duty', hint: 'I was out on duty and could not use the app' },
  MISSED_OUT: { label: 'Missed check-out', hint: 'I started my day but forgot to end it' },
  WRONG_TIMES: { label: 'Wrong times', hint: 'My start or end time is wrong' },
};

export const CORRECTION_STATUS: Record<CorrectionStatus, { label: string; color: 'amber' | 'green' | 'red' | 'gray' }> = {
  PENDING: { label: 'Waiting', color: 'amber' },
  APPROVED: { label: 'Approved', color: 'green' },
  REJECTED: { label: 'Rejected', color: 'red' },
  WITHDRAWN: { label: 'Withdrawn', color: 'gray' },
};

export interface Correction {
  id: string; date: string; kind: CorrectionKind; inTime: string | null; outTime: string | null;
  recordedIn: string | null; recordedOut: string | null; reason: string; status: CorrectionStatus;
  decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string;
}

export interface Calendar {
  year: number; weeklyOffs: number[]; payPeriodStart: number; currentPeriod: { from: string; to: string };
  holidays: { id: string; name: string; date: string }[]; can: { edit: boolean };
}

export interface Department { id: string; name: string; active: boolean; people: number }

export interface Person { id: string; name: string; code: string | null; department: { id: string; name: string } | null; role: string }

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const useCalendar = (year?: number) =>
  useQuery({ queryKey: ['attendance-calendar', year ?? 'now'], queryFn: () => get<Calendar>(`/attendance/calendar${year ? `?year=${year}` : ''}`) });

/** Departments, when the plan has HR (otherwise there are none to filter by). */
export function useDepartments() {
  const { data: me } = useMe();
  const on = !!me?.modules?.includes('hr');
  const q = useQuery({ queryKey: ['departments'], queryFn: () => get<Department[]>('/hr/departments'), enabled: on });
  return { on, list: q.data ?? [] };
}

/** "Tue, 22 Dec" for a YYYY-MM-DD day. */
export const dayText = (key: string, withYear = false) =>
  new Date(`${key}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', ...(withYear && { year: 'numeric' }) });

/** "8h 05m" for minutes. */
export const hoursText = (min: number | null) => (min == null ? '—' : min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`);

export const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—');

/** "9:30 am" for "09:30". */
export const timeText = (hhmm: string | null) => {
  if (!hhmm) return '—';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
