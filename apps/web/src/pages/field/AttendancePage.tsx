// Attendance: the daily view, the pay-period report (with day by day) and the settings
// (work locations, late mark, weekly offs, pay period, holidays).
import { useCallback, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Circle, CircleMarker } from 'react-leaflet';
import { ChevronLeft, ChevronRight, Crosshair, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { del, get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { getPosition, LOCATION_KIND, parseLatLng, type AttendanceDay, type WorkLocation } from '../../lib/field';
import { addDaysKey, downloadCsv, todayKey } from '../../lib/ops';
import { clock, dayText, hoursText, useCalendar, useDepartments, WEEKDAYS, type Person } from '../../lib/hr';
import { MapEvents, MapView } from '../../components/Map';
import { Badge, Button, Card, cx, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, useToast } from '../../components/ui';

type Tab = 'daily' | 'report' | 'corrections' | 'settings';

export default function AttendancePage({ tab = 'daily', body }: { tab?: Tab; body?: React.ReactNode }) {
  const can = useCan();
  const team = can('attendance.view_team', 'attendance.view_all');
  const shown: Tab = tab === 'corrections' || team ? tab : 'settings';
  const tabCls = ({ isActive }: { isActive: boolean }) => cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', isActive ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800');
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Attendance" subtitle="Day start and end with location, holidays and weekly offs, and the pay-period report." />
      <div className="mb-5 flex gap-1 border-b border-slate-200">
        {team && <NavLink to="/attendance" end className={tabCls}>Daily</NavLink>}
        {team && <NavLink to="/attendance/report" className={tabCls}>Report</NavLink>}
        {can('attendance.approve') && <NavLink to="/attendance/corrections" className={tabCls}>Corrections</NavLink>}
        <NavLink to="/attendance/settings" className={tabCls}>Settings</NavLink>
      </div>
      {shown === 'corrections' ? body : shown === 'daily' ? <Daily /> : shown === 'report' ? <Report /> : <Settings />}
    </div>
  );
}

// ── Daily ──

type DailyStatus = 'PRESENT' | 'WORKING' | 'MISSED_OUT' | 'NOT_IN' | 'ABSENT' | 'HOLIDAY' | 'OFF';
const DAILY: Record<DailyStatus, { label: string; color: 'green' | 'brand' | 'amber' | 'gray' | 'red' }> = {
  PRESENT: { label: 'Present', color: 'green' },
  WORKING: { label: 'Working', color: 'brand' },
  MISSED_OUT: { label: 'Missed check-out', color: 'amber' },
  NOT_IN: { label: 'Not in yet', color: 'gray' },
  ABSENT: { label: 'Absent', color: 'red' },
  HOLIDAY: { label: 'Holiday', color: 'gray' },
  OFF: { label: 'Weekly off', color: 'gray' },
};

interface DailyRow {
  user: Person; status: DailyStatus; late: boolean; inAt: string | null; outAt: string | null; minutes: number | null; part: 'full' | 'half' | 'short' | null;
  via: string | null; regularized: boolean; km: number | null; visits: number; note: string | null; pendingCorrections: number;
}
interface DailyData {
  date: string; today: string; holiday: string | null; weeklyOff: boolean;
  counts: { all: number; present: number; late: number; working: number; notIn: number }; rows: DailyRow[];
}

function Daily() {
  const [date, setDate] = useState(todayKey());
  const [filter, setFilter] = useState<'all' | 'present' | 'late' | 'working' | 'notIn'>('all');
  const [dep, setDep] = useState('');
  const deps = useDepartments();
  const q = useQuery({
    queryKey: ['attendance-daily', date, dep],
    queryFn: () => get<DailyData>(`/attendance/daily?date=${date}${dep ? `&departmentId=${dep}` : ''}`),
    refetchInterval: date === todayKey() ? 60_000 : false,
  });
  const d = q.data;
  const rows = (d?.rows ?? []).filter((r) =>
    filter === 'all' ? true : filter === 'present' ? ['PRESENT', 'WORKING', 'MISSED_OUT'].includes(r.status)
      : filter === 'late' ? r.late : filter === 'working' ? r.status === 'WORKING' : ['NOT_IN', 'ABSENT'].includes(r.status));
  const chips: [typeof filter, string, number | undefined][] = [
    ['all', 'All', d?.counts.all], ['present', 'Present', d?.counts.present], ['late', 'Late', d?.counts.late],
    ['working', 'Working', d?.counts.working], ['notIn', date === todayKey() ? 'Not checked in' : 'Absent', d?.counts.notIn],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <Button variant="ghost" title="Day before" onClick={() => setDate(addDaysKey(date, -1))}><ChevronLeft className="size-4" /></Button>
          <Input type="date" className="w-40" value={date} max={todayKey()} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <Button variant="ghost" title="Next day" disabled={date >= todayKey()} onClick={() => setDate(addDaysKey(date, 1))}><ChevronRight className="size-4" /></Button>
        </div>
        <span className="text-sm text-slate-500">{dayText(date, true)}{date === todayKey() && ' · today, refreshes every minute'}</span>
        {deps.on && !!deps.list.length && (
          <div className="ml-auto w-48"><Select value={dep} onChange={(e) => setDep(e.target.value)}>
            <option value="">All departments</option>
            {deps.list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            <option value="none">No department</option>
          </Select></div>
        )}
      </div>
      {d && (d.holiday || d.weeklyOff) && (
        <p className="rounded-lg bg-slate-100 px-4 py-2 text-sm text-slate-700">{d.holiday ? `Holiday: ${d.holiday}` : 'Weekly off'}. Nobody is expected at work; anyone who worked is counted as working on an off day.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {chips.map(([k, label, n]) => (
          <button key={k} onClick={() => setFilter(k)} className={cx('rounded-full border px-3 py-1 text-sm', filter === k ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600 hover:border-slate-300')}>
            {label} <span className="ml-1 tabular-nums text-slate-500">{n ?? '…'}</span>
          </button>
        ))}
      </div>
      <ErrorText error={q.error} />
      {q.isLoading ? <Spinner /> : (
        <Table head={['Employee', 'Role', ...(deps.on && deps.list.length ? ['Department'] : []), 'Status', 'In', 'Out', 'Hours', 'Started at', 'Visits', 'Km', 'Notes']} empty={!rows.length}>
          {rows.map((r) => (
            <tr key={r.user.id}>
              <td className="whitespace-nowrap px-4 py-2.5"><div className="font-medium">{r.user.name}</div>{r.user.code && <div className="text-xs text-slate-500">{r.user.code}</div>}</td>
              <td className="px-4 py-2.5 text-slate-600">{r.user.role || '—'}</td>
              {deps.on && !!deps.list.length && <td className="px-4 py-2.5 text-slate-600">{r.user.department?.name ?? '—'}</td>}
              <td className="whitespace-nowrap px-4 py-2.5">
                <Badge color={DAILY[r.status].color}>{DAILY[r.status].label}</Badge> {r.late && <Badge color="amber">Late</Badge>} {r.regularized && <Badge color="gray">Regularised</Badge>} {r.part === 'half' && <Badge color="amber">Half day</Badge>} {r.part === 'short' && <Badge color="red">Too short</Badge>}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{clock(r.inAt)}</td>
              <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{clock(r.outAt)}</td>
              <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{hoursText(r.minutes)}</td>
              <td className="px-4 py-2.5 text-slate-600">{r.via ?? '—'}</td>
              <td className="px-4 py-2.5 tabular-nums">{r.visits || '—'}</td>
              <td className="px-4 py-2.5 tabular-nums">{r.km ?? '—'}</td>
              <td className="px-4 py-2.5 text-xs text-slate-500">
                {r.note}
                {r.pendingCorrections > 0 && <Link to="/attendance/corrections" className="ml-1 text-amber-700 hover:underline">Correction waiting</Link>}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

// ── Report ──

interface PeriodRow {
  user: Person; workingDays: number; attended: number; halfDays: number; shortDays: number; paidDays: number; late: number; absent: number; missedOut: number; regularized: number;
  holidays: number; weeklyOffs: number; workedOff: number; minutes: number; visits: number; km: number; pendingCorrections: number;
}
interface PeriodData { from: string; to: string; today: string; isPayPeriod: boolean; offset: number; rows: PeriodRow[] }

interface DayReport {
  from: string; to: string;
  users: { id: string; name: string; email: string }[];
  days: (AttendanceDay & { hours: number | null; odometerKm: number | null; location: { name: string } | null; regularized: boolean; fieldDuty: boolean; inLat: number | null })[];
}

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—');

function Report() {
  const [offset, setOffset] = useState(0);
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const [dep, setDep] = useState('');
  const [person, setPerson] = useState('');
  const deps = useDepartments();
  const qs = custom ? `from=${custom.from}&to=${custom.to}` : `offset=${offset}`;
  const q = useQuery({
    queryKey: ['attendance-period', qs, dep],
    queryFn: () => get<PeriodData>(`/attendance/period?${qs}${dep ? `&departmentId=${dep}` : ''}`),
    enabled: !custom || (!!custom.from && !!custom.to && custom.from <= custom.to),
  });
  const d = q.data;
  const days = useQuery({
    queryKey: ['attendance-report', d?.from, d?.to, person],
    queryFn: () => get<DayReport>(`/attendance/report?from=${d!.from}&to=${d!.to}${person ? `&userId=${person}` : ''}`),
    enabled: !!d && !!person,
  });

  const exportCsv = () => d && downloadCsv(`attendance-${d.from}-to-${d.to}.csv`,
    ['Employee', 'Code', 'Role', 'Department', 'Working days', 'Attended', 'Half days', 'Too short', 'Days to pay', 'Late', 'Absent', 'Missed check-out', 'Regularised', 'Holidays', 'Weekly offs', 'Worked on holiday/off', 'Hours', 'Visits', 'Km', 'Pending corrections'],
    d.rows.map((r) => [r.user.name, r.user.code, r.user.role, r.user.department?.name, r.workingDays, r.attended, r.halfDays, r.shortDays, r.paidDays, r.late, r.absent, r.missedOut, r.regularized, r.holidays, r.weeklyOffs, r.workedOff, Math.round(r.minutes / 6) / 10, r.visits, r.km, r.pendingCorrections]));

  async function exportDays() {
    if (!d) return;
    const all = await get<DayReport>(`/attendance/report?from=${d.from}&to=${d.to}`);
    const name = (id: string) => all.users.find((u) => u.id === id);
    downloadCsv(`attendance-days-${d.from}-to-${d.to}.csv`,
      ['Date', 'Name', 'Email', 'In', 'Out', 'Hours', 'Started at', 'Late', 'Regularised', 'Odometer start', 'Odometer end', 'Odometer km', 'GPS km'],
      all.days.map((x) => [x.date, name(x.userId)?.name, name(x.userId)?.email, time(x.inAt), time(x.outAt), x.hours, x.fieldDuty ? 'Field duty' : x.location?.name ?? 'Field', x.late ? 'Yes' : '', x.regularized ? 'Yes' : '', x.startOdometer, x.endOdometer, x.odometerKm, x.routeKm]));
  }

  const n = (v: number, warn = false) => <span className={cx('tabular-nums', !v ? 'text-slate-400' : warn && 'font-medium text-red-600')}>{v || '—'}</span>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        {!custom ? (
          <div className="flex items-center gap-1">
            <Button variant="ghost" title="Previous period" onClick={() => setOffset(offset - 1)}><ChevronLeft className="size-4" /></Button>
            <div className="min-w-52 text-center">
              <div className="font-medium">{d ? `${dayText(d.from)} – ${dayText(d.to, true)}` : '…'}</div>
              <div className="text-xs text-slate-500">{offset === 0 ? 'Current pay period' : 'Pay period'}</div>
            </div>
            <Button variant="ghost" title="Next period" disabled={offset >= 0} onClick={() => setOffset(offset + 1)}><ChevronRight className="size-4" /></Button>
          </div>
        ) : (
          <>
            <div className="w-40"><Field label="From"><Input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></Field></div>
            <div className="w-40"><Field label="To"><Input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></Field></div>
          </>
        )}
        <Button variant="ghost" onClick={() => setCustom(custom ? null : { from: d?.from ?? todayKey(), to: d?.to ?? todayKey() })}>{custom ? 'Back to pay periods' : 'Pick dates'}</Button>
        {deps.on && !!deps.list.length && (
          <div className="w-48"><Select value={dep} onChange={(e) => setDep(e.target.value)}>
            <option value="">All departments</option>
            {deps.list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            <option value="none">No department</option>
          </Select></div>
        )}
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" disabled={!d?.rows.length} onClick={exportCsv}><Download className="size-4" /> Summary</Button>
          <Button variant="secondary" disabled={!d?.rows.length} onClick={exportDays}><Download className="size-4" /> Day by day</Button>
        </div>
      </div>
      <ErrorText error={q.error} />
      {q.isLoading ? <Spinner /> : d && (
        <>
          <Table head={['Employee', ...(deps.on && deps.list.length ? ['Department'] : []), 'Work days', 'Present', 'Half days', 'Days to pay', 'Late', 'Absent', 'No check-out', 'Fixed', 'Holidays', 'Offs', 'Worked off day', 'Hours', 'Visits', 'Km', 'Waiting fixes']} empty={!d.rows.length}>
            {d.rows.map((r) => (
              <tr key={r.user.id} className={cx('cursor-pointer hover:bg-slate-50', person === r.user.id && 'bg-brand-50/60')} onClick={() => setPerson(person === r.user.id ? '' : r.user.id)}>
                <td className="whitespace-nowrap px-4 py-2.5"><div className="font-medium">{r.user.name}</div><div className="text-xs text-slate-500">{[r.user.code, r.user.role].filter(Boolean).join(' · ')}</div></td>
                {deps.on && !!deps.list.length && <td className="px-4 py-2.5 text-slate-600">{r.user.department?.name ?? '—'}</td>}
                <td className="px-4 py-2.5">{n(r.workingDays)}</td>
                <td className="px-4 py-2.5">{n(r.attended)}</td>
                <td className="px-4 py-2.5" title={r.shortDays ? `${r.shortDays} too short to count` : undefined}>{n(r.halfDays)}{r.shortDays > 0 && <span className="text-xs text-red-600"> +{r.shortDays}</span>}</td>
                <td className="px-4 py-2.5 font-medium">{n(r.paidDays)}</td>
                <td className="px-4 py-2.5">{n(r.late)}</td>
                <td className="px-4 py-2.5">{n(r.absent, true)}</td>
                <td className="px-4 py-2.5">{n(r.missedOut)}</td>
                <td className="px-4 py-2.5">{n(r.regularized)}</td>
                <td className="px-4 py-2.5">{n(r.holidays)}</td>
                <td className="px-4 py-2.5">{n(r.weeklyOffs)}</td>
                <td className="px-4 py-2.5">{n(r.workedOff)}</td>
                <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{r.minutes ? hoursText(r.minutes) : '—'}</td>
                <td className="px-4 py-2.5">{n(r.visits)}</td>
                <td className="px-4 py-2.5">{n(r.km)}</td>
                <td className="px-4 py-2.5">{r.pendingCorrections ? <Link to="/attendance/corrections" onClick={(e) => e.stopPropagation()} className="font-medium text-amber-700 hover:underline">{r.pendingCorrections}</Link> : n(0)}</td>
              </tr>
            ))}
          </Table>
          <p className="-mt-3 text-xs text-slate-500">
            Days are counted from each person's joining date (or the day they were added) up to today. Today is not an absence until it is over.
            "Fixed" days were set by an approved correction. Holidays and weekly offs are set under Settings. Click a person to see their days.
          </p>

          {person && (
            <div>
              <h2 className="mb-3 font-semibold">{d.rows.find((r) => r.user.id === person)?.user.name}: day by day</h2>
              {days.isLoading ? <Spinner /> : (
                <Table head={['Date', 'In', 'Out', 'Hours', 'Started at', 'Odometer', 'GPS km']} empty={!days.data?.days.length}>
                  {[...(days.data?.days ?? [])].reverse().map((x) => (
                    <tr key={x.id}>
                      <td className="whitespace-nowrap px-4 py-2.5">{dayText(x.date)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{time(x.inAt)} {x.late && <Badge color="amber">Late</Badge>} {x.regularized && <Badge color="gray">Regularised</Badge>}</td>
                      <td className="px-4 py-2.5 tabular-nums">{x.outAt ? time(x.outAt) : <span className="text-amber-700">{x.date < d.today ? 'missed check-out' : 'not ended'}</span>}</td>
                      <td className="px-4 py-2.5 tabular-nums">{x.hours ?? '—'}</td>
                      <td className="px-4 py-2.5">{x.fieldDuty ? 'Field duty' : x.location?.name ?? <span className="text-slate-600">{x.inLat == null ? '—' : <>Field{x.inDistance != null && ` (${x.inDistance >= 1000 ? `${(x.inDistance / 1000).toFixed(1)} km` : `${x.inDistance} m`} from office)`}</>}</span>}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{x.startOdometer != null ? `${x.startOdometer} → ${x.endOdometer ?? '…'}${x.odometerKm != null ? ` (${x.odometerKm} km)` : ''}` : '—'}</td>
                      <td className="px-4 py-2.5 tabular-nums">{x.routeKm ?? '—'}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Settings: weekly offs, pay period, holidays ──

function WorkWeek() {
  const qc = useQueryClient();
  const toast = useToast();
  const cal = useCalendar();
  const [offs, setOffs] = useState<number[] | null>(null);
  const [start, setStart] = useState<number | null>(null);
  const save = useMutation({
    mutationFn: () => patch('/attendance/calendar', { ...(offs && { weeklyOffs: offs }), ...(start && { payPeriodStart: start }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['attendance-calendar'] }); qc.invalidateQueries({ queryKey: ['attendance-period'] }); setOffs(null); setStart(null); toast('ok', 'Saved'); },
  });
  if (!cal.data) return <Spinner />;
  const edit = cal.data.can.edit;
  const shownOffs = offs ?? cal.data.weeklyOffs;
  const shownStart = start ?? cal.data.payPeriodStart;
  const ord = (n: number) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
  return (
    <Card className="grid gap-6 p-5 md:grid-cols-2">
      <div>
        <h2 className="font-semibold">Weekly offs</h2>
        <p className="mb-3 text-sm text-slate-500">Days nobody is expected to work. A day off is never an absence.</p>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((w, i) => (
            <label key={w} className={cx('flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm', shownOffs.includes(i) ? 'border-brand-300 bg-brand-50' : 'border-slate-200')}>
              <input type="checkbox" disabled={!edit} checked={shownOffs.includes(i)}
                onChange={(e) => setOffs(e.target.checked ? [...shownOffs, i] : shownOffs.filter((x) => x !== i))} />
              {w}
            </label>
          ))}
        </div>
        {shownOffs.length === 7 && <p className="mt-2 text-sm text-red-600">Leave at least one working day.</p>}
      </div>
      <div>
        <h2 className="font-semibold">Pay period</h2>
        <p className="mb-3 text-sm text-slate-500">
          The day of the month a pay period starts; it ends the day before that in the next month. The 1st means calendar months.
          Current period: {dayText(cal.data.currentPeriod.from)} – {dayText(cal.data.currentPeriod.to, true)}.
        </p>
        <div className="w-48"><Select disabled={!edit} value={shownStart} onChange={(e) => setStart(Number(e.target.value))}>
          {Array.from({ length: 28 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Starts on the {ord(n)}</option>)}
        </Select></div>
      </div>
      {edit && (
        <div className="md:col-span-2">
          <Button disabled={(offs === null && start === null) || shownOffs.length === 7} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
          <ErrorText error={save.error} />
        </div>
      )}
    </Card>
  );
}

function Holidays() {
  const qc = useQueryClient();
  const toast = useToast();
  const [year, setYear] = useState(new Date().getFullYear());
  const cal = useCalendar(year);
  const [editing, setEditing] = useState<{ id?: string; name: string; date: string } | null>(null);
  const done = (msg: string) => { qc.invalidateQueries({ queryKey: ['attendance-calendar'] }); qc.invalidateQueries({ queryKey: ['attendance-period'] }); qc.invalidateQueries({ queryKey: ['attendance-daily'] }); toast('ok', msg); };
  const save = useMutation({
    mutationFn: (h: { id?: string; name: string; date: string }) => (h.id ? patch(`/attendance/holidays/${h.id}`, { name: h.name, date: h.date }) : post('/attendance/holidays', { name: h.name, date: h.date })),
    onSuccess: () => { setEditing(null); done('Holiday saved'); },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/attendance/holidays/${id}`), onSuccess: () => done('Holiday removed') });
  const edit = cal.data?.can.edit;
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Holidays</h2>
          <p className="text-sm text-slate-500">A holiday applies to everyone and is never counted as an absence.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setYear(year - 1)}><ChevronLeft className="size-4" /></Button>
          <span className="w-12 text-center font-medium tabular-nums">{year}</span>
          <Button variant="ghost" onClick={() => setYear(year + 1)}><ChevronRight className="size-4" /></Button>
          {edit && <Button onClick={() => { save.reset(); setEditing({ name: '', date: `${year}-` + (year === new Date().getFullYear() ? todayKey().slice(5) : '01-01') }); }}><Plus className="size-4" /> Add holiday</Button>}
        </div>
      </div>
      {!cal.data ? <Spinner /> : !cal.data.holidays.length ? <p className="py-4 text-sm text-slate-500">No holidays in {year}.</p> : (
        <ul className="divide-y divide-slate-100">
          {cal.data.holidays.map((h) => (
            <li key={h.id} className="flex items-center gap-3 py-2.5">
              <span className="w-36 text-sm tabular-nums text-slate-600">{dayText(h.date, true)}</span>
              <span className="flex-1 font-medium">{h.name}</span>
              {h.date < todayKey() && <Badge>Past</Badge>}
              {edit && <>
                <Button variant="ghost" title="Edit" onClick={() => { save.reset(); setEditing(h); }}><Pencil className="size-4" /></Button>
                <Button variant="ghost" title="Remove" onClick={() => confirm(`Remove ${h.name}?`) && remove.mutate(h.id)}><Trash2 className="size-4" /></Button>
              </>}
            </li>
          ))}
        </ul>
      )}
      <Modal open={!!editing} title={editing?.id ? 'Edit holiday' : 'Add holiday'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} disabled={!editing?.name.trim() || !editing?.date} onClick={() => editing && save.mutate(editing)}>Save</Button></>}>
        {editing && (
          <div className="space-y-4">
            <Field label="Date"><Input type="date" value={editing.date} onChange={(e) => setEditing({ ...editing, date: e.target.value })} /></Field>
            <Field label="Name"><Input autoFocus placeholder="e.g. Onam" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <ErrorText error={save.error} />
          </div>
        )}
      </Modal>
    </Card>
  );
}

function Settings() {
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const edit = can('attendance.settings');
  const locs = useQuery({ queryKey: ['work-locations'], queryFn: () => get<WorkLocation[]>('/attendance/locations') });
  const settings = useQuery({ queryKey: ['attendance-settings'], queryFn: () => get<{ lateAfter: string | null; fullDayHours: number; halfDayHours: number; autoCloseAt: string | null }>('/attendance/settings') });
  const [late, setLate] = useState<string | null>(null);
  const [policy, setPolicy] = useState<{ fullDayHours: string; halfDayHours: string; autoCloseAt: string } | null>(null);
  const [editing, setEditing] = useState<WorkLocation | 'new' | null>(null);

  const saveLate = useMutation({
    mutationFn: () => {
      const p = policy ?? pol!;
      return patch('/attendance/settings', { lateAfter: (late ?? settings.data?.lateAfter) || null, fullDayHours: Number(p.fullDayHours), halfDayHours: Number(p.halfDayHours), autoCloseAt: p.autoCloseAt || null });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['attendance-settings'] }); setLate(null); setPolicy(null); toast('ok', 'Saved'); },
  });
  const remove = useMutation({
    mutationFn: (l: WorkLocation) => del(`/attendance/locations/${l.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-locations'] }); toast('ok', 'Location removed'); },
  });

  const pol = settings.data && { fullDayHours: String(settings.data.fullDayHours), halfDayHours: String(settings.data.halfDayHours), autoCloseAt: settings.data.autoCloseAt ?? '' };
  if (!locs.data || !settings.data || !pol) return <Spinner />;
  const p = policy ?? pol;
  return (
    <div className="space-y-6">
      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold">Work locations</h2>
            <p className="text-sm text-slate-500">Office staff can only start their day inside one of these circles. Field staff can start anywhere. With no locations, anyone can start anywhere.</p>
          </div>
          {edit && <Button onClick={() => setEditing('new')}><Plus className="size-4" /> Add location</Button>}
        </div>
        {locs.data.length > 0 && (
          <div className="grid gap-4 lg:grid-cols-2">
            <ul className="divide-y divide-slate-100">
              {locs.data.map((l) => (
                <li key={l.id} className={cx('flex items-center gap-3 py-3', !l.active && 'opacity-60')}>
                  <div className="flex-1">
                    <div className="font-medium">{l.name} <span className="text-xs font-normal text-slate-500">{LOCATION_KIND[l.kind] ?? l.kind}</span> {!l.active && <Badge>off</Badge>}</div>
                    {l.address && <div className="text-xs text-slate-600">{l.address}</div>}
                    <div className="text-xs text-slate-500">{l.lat.toFixed(5)}, {l.lng.toFixed(5)} · within {l.radius} m</div>
                  </div>
                  {edit && <>
                    <Button variant="ghost" title="Edit" onClick={() => setEditing(l)}><Pencil className="size-4" /></Button>
                    <Button variant="ghost" title="Remove" onClick={() => confirm(`Remove ${l.name}? Past attendance keeps its records.`) && remove.mutate(l)}><Trash2 className="size-4" /></Button>
                  </>}
                </li>
              ))}
            </ul>
            <MapView points={locs.data.map((l) => [l.lat, l.lng])} className="h-64">
              {locs.data.map((l) => <Circle key={l.id} center={[l.lat, l.lng]} radius={l.radius} pathOptions={{ color: '#4f46e5', weight: 2, fillOpacity: 0.15 }} />)}
            </MapView>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="font-semibold">Working hours</h2>
        <p className="mb-3 text-sm text-slate-500">How a day is counted. A day started after the late mark is marked late. Fewer hours than a full day counts as a half day; fewer than a half day counts for nothing.</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-36"><Field label="Late after" hint="Empty = off"><Input type="time" disabled={!edit} value={late ?? settings.data.lateAfter ?? ''} onChange={(e) => setLate(e.target.value)} /></Field></div>
          <div className="w-32"><Field label="Full day (hours)"><Input type="number" step="0.5" min={1} max={24} disabled={!edit} value={p.fullDayHours} onChange={(e) => setPolicy({ ...p, fullDayHours: e.target.value })} /></Field></div>
          <div className="w-32"><Field label="Half day (hours)"><Input type="number" step="0.5" min={0.5} max={24} disabled={!edit} value={p.halfDayHours} onChange={(e) => setPolicy({ ...p, halfDayHours: e.target.value })} /></Field></div>
          <div className="w-40"><Field label="Close open days at" hint="Empty = never"><Input type="time" disabled={!edit} value={p.autoCloseAt} onChange={(e) => setPolicy({ ...p, autoCloseAt: e.target.value })} /></Field></div>
          {edit && <Button disabled={late === null && policy === null} loading={saveLate.isPending} onClick={() => saveLate.mutate()}>Save</Button>}
        </div>
        <p className="mt-2 text-xs text-slate-500">A day nobody ended is closed at the close time, with a note, so it shows the hours up to then.</p>
        <ErrorText error={saveLate.error} />
      </Card>

      <WorkWeek />
      <Holidays />

      <p className="text-sm text-slate-500">Who counts as field staff is set per role (permission “Start the day away from a work location”), under Settings → Roles.</p>

      {editing && <LocationModal loc={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function LocationModal({ loc, onClose }: { loc: WorkLocation | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ name: loc?.name ?? '', kind: loc?.kind ?? 'office', address: loc?.address ?? '', lat: loc?.lat ?? null as number | null, lng: loc?.lng ?? null as number | null, radius: loc?.radius ?? 200, active: loc?.active ?? true });
  const [locating, setLocating] = useState(false);
  const [gpsErr, setGpsErr] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const body = { name: form.name, kind: form.kind, address: form.address.trim() || null, lat: form.lat, lng: form.lng, radius: Number(form.radius), active: form.active };
      return loc ? patch(`/attendance/locations/${loc.id}`, body) : post('/attendance/locations', body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-locations'] }); toast('ok', 'Location saved'); onClose(); },
  });
  const here = async () => {
    setLocating(true); setGpsErr('');
    try { const p = await getPosition(); setForm((f) => ({ ...f, lat: p.lat, lng: p.lng })); } catch (e) { setGpsErr((e as Error).message); } finally { setLocating(false); }
  };
  const pick = useCallback((lat: number, lng: number) => setForm((f) => ({ ...f, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 })), []);
  const has = form.lat != null && form.lng != null;
  const [paste, setPaste] = useState('');
  const pasted = paste.trim() ? parseLatLng(paste) : null;

  return (
    <Modal open title={loc ? 'Edit work location' : 'New work location'} onClose={onClose} wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!form.name.trim() || !has} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2"><Field label="Name"><Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Head office" /></Field></div>
        <Field label="Radius (metres)"><Input type="number" min={25} max={5000} value={form.radius} onChange={(e) => setForm({ ...form, radius: Number(e.target.value) })} /></Field>
        <Field label="Type"><Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{Object.entries(LOCATION_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <div className="sm:col-span-2"><Field label="Address"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field></div>
      </div>
      <Field label="Paste a Google Maps link or “lat, lng”" hint={paste.trim() && !pasted ? 'No position found. Short links (maps.app.goo.gl) hide it: open the link and copy the long address from the browser.' : undefined}>
        <div className="flex gap-2">
          <Input value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="https://www.google.com/maps/@10.0159,76.3419,17z" />
          <Button variant="secondary" disabled={!pasted} onClick={() => { setForm({ ...form, ...pasted! }); setPaste(''); }}>Use</Button>
        </div>
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40"><Field label="Latitude"><Input type="number" step="any" value={form.lat ?? ''} onChange={(e) => setForm({ ...form, lat: e.target.value === '' ? null : Number(e.target.value) })} /></Field></div>
        <div className="w-40"><Field label="Longitude"><Input type="number" step="any" value={form.lng ?? ''} onChange={(e) => setForm({ ...form, lng: e.target.value === '' ? null : Number(e.target.value) })} /></Field></div>
        <Button variant="secondary" loading={locating} onClick={here}><Crosshair className="size-4" /> Use where I am</Button>
      </div>
      {gpsErr && <p className="text-sm text-red-600">{gpsErr}</p>}
      <p className="text-xs text-slate-500">Or click the map to place it.</p>
      <MapView points={has ? [[form.lat!, form.lng!]] : []} className="h-72" single={16}>
        <MapEvents onClick={pick} />
        {has && <>
          <Circle center={[form.lat!, form.lng!]} radius={Number(form.radius) || 0} pathOptions={{ color: '#4f46e5', weight: 2, fillOpacity: 0.15 }} />
          <CircleMarker center={[form.lat!, form.lng!]} radius={5} pathOptions={{ color: '#fff', weight: 2, fillColor: '#4f46e5', fillOpacity: 1 }} />
        </>}
      </MapView>
      {loc && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> In use</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}
