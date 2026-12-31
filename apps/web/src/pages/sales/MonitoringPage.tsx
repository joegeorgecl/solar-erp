import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlarmClock, CalendarCheck, CalendarX, Footprints, MapPin, Phone, Repeat, PhoneCall, PhoneIncoming, UserPlus, RefreshCw } from 'lucide-react';
import { Badge, Button, Card, Input, PageHeader, Spinner, cx } from '../../components/ui';
import { ago } from '../../components/Notifications';
import { get } from '../../lib/api';
import { INTENT_STYLE, stageColor, type Intent } from '../../lib/sales';

type Mon = {
  kpis: { pending: number; overdue: number; calls: number; connected: number; qualified: number; newLeads: number };
  hours: number[];
  outcomes: { outcome: string; count: number }[];
  people: { userId: string; name: string; inactive: boolean; openLeads: number; due: number; calls: number; connected: number; qualified: number; lastCallAt: string | null }[];
  newLeads: { id: string; code: string; name: string; phone: string; createdAt: string; intent: Intent; source: { name: string } | null; assignedTo: { name: string } | null; stage: { name: string; color: string }; attempts: number }[];
  recent: { id: string; outcome: string | null; remark: string | null; createdAt: string; user: { name: string } | null; lead: { id: string; code: string; name: string; nextFollowUpAt: string | null; intent: Intent } }[];
};

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');

export default function MonitoringPage() {
  const [tab, setTab] = useState<'calls' | 'field'>('calls');
  const tabs = (
    <div className="flex w-fit rounded-lg border border-slate-300 bg-white p-0.5">
      {([['calls', 'Calling'], ['field', 'Field visits']] as const).map(([k, l]) => (
        <button key={k} onClick={() => setTab(k)} className={cx('rounded-md px-3 py-1.5 text-sm font-medium', tab === k ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-50')}>{l}</button>
      ))}
    </div>
  );
  return tab === 'calls' ? <CallingView tabs={tabs} /> : <FieldView tabs={tabs} />;
}

function CallingView({ tabs }: { tabs: ReactNode }) {
  const { data, isLoading, refetch, isFetching } = useQuery({ queryKey: ['monitoring'], queryFn: () => get<Mon>('/sales/performance/monitoring'), refetchInterval: 60_000 });
  if (isLoading || !data) return <Spinner />;
  const k = data.kpis;
  const cards = [
    { label: 'Calls due now', value: k.pending, sub: k.overdue ? `${k.overdue} overdue` : 'none overdue', icon: AlarmClock, warn: k.overdue > 0 },
    { label: 'Calls made today', value: k.calls, icon: Phone },
    { label: 'Connected', value: k.connected, sub: k.calls ? `${Math.round((k.connected / k.calls) * 100)}% of calls` : undefined, icon: PhoneCall },
    { label: 'Visits fixed today', value: k.qualified, icon: CalendarCheck },
    { label: 'New leads today', value: k.newLeads, icon: UserPlus },
  ];
  const hours = data.hours.map((n, h) => ({ h, n })).filter((x) => x.h >= 8 && x.h <= 20);
  const max = Math.max(1, ...hours.map((x) => x.n));

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader title="Monitoring" subtitle="Today's calling: what is waiting, what got done, and by whom. Updates every minute."
        actions={<Button variant="secondary" onClick={() => refetch()} loading={isFetching}><RefreshCw className="size-4" /> Refresh</Button>} />
      {tabs}

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map((c) => (
          <Card key={c.label} className="p-4">
            <div className="flex items-center gap-2 text-sm text-slate-500"><c.icon className="size-4" /> {c.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{c.value}</div>
            {c.sub && <div className={cx('text-xs', c.warn ? 'text-red-600' : 'text-slate-500')}>{c.sub}</div>}
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-2">
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold">Calls by hour</h2>
          <div className="flex h-40 items-end gap-1.5">
            {hours.map((x) => (
              <div key={x.h} className="group flex flex-1 flex-col items-center gap-1">
                <span className="text-[11px] tabular-nums text-slate-500 opacity-0 group-hover:opacity-100">{x.n}</span>
                <div className="w-full rounded-t bg-brand-500" style={{ height: `${(x.n / max) * 120}px`, minHeight: x.n ? 4 : 1, opacity: x.n ? 1 : 0.15 }} title={`${x.n} calls at ${x.h}:00`} />
                <span className="text-[10px] text-slate-400">{x.h > 12 ? x.h - 12 : x.h}{x.h >= 12 ? 'p' : 'a'}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card className="p-5">
          <h2 className="text-sm font-semibold">Call results today</h2>
          <p className="mb-3 text-xs text-slate-500">How today's calls ended.</p>
          {data.outcomes.length ? (
            <div className="space-y-2">
              {data.outcomes.map((o) => (
                <div key={o.outcome} className="text-sm">
                  <div className="mb-0.5 flex justify-between"><span className="text-slate-700">{o.outcome}</span><span className="tabular-nums text-slate-500">{o.count} · {Math.round((o.count / k.calls) * 100)}%</span></div>
                  <div className="h-1.5 rounded-full bg-slate-100"><div className={cx('h-full rounded-full', o.outcome === 'Connected' ? 'bg-emerald-500' : 'bg-slate-400')} style={{ width: `${(o.count / k.calls) * 100}%` }} /></div>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-slate-500">No calls logged yet today.</p>}
        </Card>
        </div>

        <Card className="overflow-x-auto lg:col-span-3">
          <h2 className="px-5 pt-4 text-sm font-semibold">People today</h2>
          <table className="mt-2 w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-xs text-slate-500">
              <tr>{['Name', 'Open leads', 'Due now', 'Calls', 'Connected', 'Visits fixed', 'Last call'].map((h, i) => <th key={h} className={cx('px-4 py-2 font-medium', i > 0 && 'text-right')}>{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {data.people.map((p) => (
                <tr key={p.userId}>
                  <td className="px-4 py-2 font-medium">{p.name}{p.inactive && <span className="ml-1.5 text-xs font-normal text-slate-400">(inactive)</span>}</td>
                  <td className="px-4 py-2 text-right">{p.openLeads}</td>
                  <td className={cx('px-4 py-2 text-right', p.due > 0 && 'font-medium text-amber-700')}>{p.due}</td>
                  <td className="px-4 py-2 text-right">{p.calls}</td>
                  <td className="px-4 py-2 text-right">{p.connected}</td>
                  <td className="px-4 py-2 text-right">{p.qualified}</td>
                  <td className="px-4 py-2 text-right text-slate-500">{p.lastCallAt ? time(p.lastCallAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.people.length && <p className="p-8 text-center text-sm text-slate-500">Nobody has leads or calls today.</p>}
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="overflow-x-auto">
          <h2 className="flex items-center gap-2 px-5 pt-4 text-sm font-semibold"><PhoneIncoming className="size-4" /> Recent call outcomes</h2>
          <ul className="mt-2 divide-y divide-slate-100">
            {data.recent.map((c) => (
              <li key={c.id} className="px-5 py-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/sales/leads/${c.lead.id}`} className="font-medium hover:text-brand-700">{c.lead.name}</Link>
                  <span className="text-xs text-slate-400">{c.lead.code}</span>
                  {c.outcome && <Badge color={c.outcome === 'Connected' ? 'green' : 'gray'}>{c.outcome}</Badge>}
                  <span className="ml-auto text-xs text-slate-500">{c.user?.name} · {ago(c.createdAt)}</span>
                </div>
                {(c.remark || c.lead.nextFollowUpAt) && (
                  <div className="mt-0.5 text-xs text-slate-500">{c.remark}{c.remark && c.lead.nextFollowUpAt && ' · '}{c.lead.nextFollowUpAt && `Next call ${when(c.lead.nextFollowUpAt)}`}</div>
                )}
              </li>
            ))}
            {!data.recent.length && <li className="p-8 text-center text-sm text-slate-500">No calls logged yet.</li>}
          </ul>
        </Card>

        <Card className="overflow-x-auto">
          <h2 className="flex items-center gap-2 px-5 pt-4 text-sm font-semibold"><UserPlus className="size-4" /> New leads today</h2>
          <table className="mt-2 w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-xs text-slate-500">
              <tr>{['Lead', 'Source', 'Given to', 'Stage', 'Attempts'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.newLeads.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2">
                    <Link to={`/sales/leads/${l.id}`} className="font-medium hover:text-brand-700">{l.name}</Link>
                    <span className={cx('ml-2 rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset', INTENT_STYLE[l.intent])}>{l.intent}</span>
                    <div className="text-xs text-slate-500">{l.code} · {time(l.createdAt)}</div>
                  </td>
                  <td className="px-4 py-2 text-slate-600">{l.source?.name ?? '—'}</td>
                  <td className="px-4 py-2 text-slate-600">{l.assignedTo?.name ?? <span className="text-amber-700">Nobody</span>}</td>
                  <td className="px-4 py-2"><span className={cx('rounded px-2 py-0.5 text-xs', stageColor(l.stage.color).badge)}>{l.stage.name}</span></td>
                  <td className={cx('px-4 py-2 tabular-nums', !l.attempts && 'text-amber-700')}>{l.attempts}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.newLeads.length && <p className="p-8 text-center text-sm text-slate-500">No new leads today.</p>}
        </Card>
      </div>
    </div>
  );
}

type Field = {
  purposes: string[];
  totals: { planned: number; completed: number; missed: number; rescheduled: number; trackedKm: number };
  rows: { userId: string; name: string; planned: number; completed: number; missed: number; cancelled: number; rescheduled: number; routeKm: number; trackedKm: number; gapKm: number; orders: number; conversion: number | null; byPurpose: Record<string, number> }[];
};

const dayStartIso = (key: string) => new Date(`${key}T00:00:00`).toISOString();
const todayKeyLocal = () => new Date().toLocaleDateString('en-CA');

/** Field visits per person: planned, done, missed, moved, distance, and what kind of visits they were. */
function FieldView({ tabs }: { tabs: ReactNode }) {
  const [range, setRange] = useState({ from: todayKeyLocal(), to: todayKeyLocal() });
  const to = new Date(`${range.to}T00:00:00`);
  to.setDate(to.getDate() + 1);
  const q = `from=${dayStartIso(range.from)}&to=${to.toISOString()}`;
  const { data, isLoading, refetch, isFetching } = useQuery({ queryKey: ['monitoring-field', q], queryFn: () => get<Field>(`/sales/performance/field?${q}`), refetchInterval: 60_000 });
  const t = data?.totals;
  const cards = t ? [
    { label: 'Visits planned', value: t.planned, icon: CalendarCheck },
    { label: 'Done', value: t.completed, icon: Footprints, sub: t.planned ? `${Math.round((t.completed / t.planned) * 100)}% of planned` : undefined },
    { label: 'Missed', value: t.missed, icon: CalendarX, warn: t.missed > 0, sub: 'time passed, no check-in' },
    { label: 'Rescheduled', value: t.rescheduled, icon: Repeat },
    { label: 'Distance tracked', value: `${t.trackedKm} km`, icon: MapPin },
  ] : [];
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader title="Monitoring" subtitle="Field visits: what was planned, what got done, and how far people went."
        actions={<Button variant="secondary" onClick={() => refetch()} loading={isFetching}><RefreshCw className="size-4" /> Refresh</Button>} />
      <div className="flex flex-wrap items-center gap-3">
        {tabs}
        <div className="flex items-center gap-2 text-sm">
          <Input type="date" aria-label="From" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
          <span className="text-slate-400">to</span>
          <Input type="date" aria-label="To" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
        </div>
      </div>
      {isLoading || !data ? <Spinner /> : <>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {cards.map((c) => (
            <Card key={c.label} className="p-4">
              <div className="flex items-center gap-2 text-sm text-slate-500"><c.icon className="size-4" /> {c.label}</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{c.value}</div>
              {c.sub && <div className={cx('text-xs', c.warn ? 'text-red-600' : 'text-slate-500')}>{c.sub}</div>}
            </Card>
          ))}
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-left text-xs text-slate-500">
              <tr>
                {['Name', 'Planned', 'Done', 'Missed', 'Rescheduled', 'Route km', 'Tracked km', 'Difference', 'Orders', 'Conversion'].map((h, i) => <th key={h} className={cx('whitespace-nowrap px-4 py-3 font-medium', i > 0 && 'text-right')}>{h}</th>)}
                {data.purposes.map((p) => <th key={p} className="whitespace-nowrap border-l border-slate-200 px-3 py-3 text-right font-medium">{p}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {data.rows.map((r) => (
                <tr key={r.userId}>
                  <td className="whitespace-nowrap px-4 py-2.5 font-medium">{r.name}</td>
                  <td className="px-4 py-2.5 text-right">{r.planned}</td>
                  <td className="px-4 py-2.5 text-right font-medium">{r.completed}</td>
                  <td className={cx('px-4 py-2.5 text-right', r.missed > 0 && 'font-medium text-red-600')}>{r.missed}</td>
                  <td className="px-4 py-2.5 text-right">{r.rescheduled}</td>
                  <td className="px-4 py-2.5 text-right">{r.routeKm}</td>
                  <td className="px-4 py-2.5 text-right">{r.trackedKm}</td>
                  <td className={cx('px-4 py-2.5 text-right', Math.abs(r.gapKm) >= 10 ? 'font-medium text-amber-700' : 'text-slate-500')} title="Tracked minus route: a large gap means travel between visits that the check-ins don't explain">{r.gapKm > 0 ? '+' : ''}{r.gapKm}</td>
                  <td className="px-4 py-2.5 text-right">{r.orders}</td>
                  <td className="px-4 py-2.5 text-right">{r.conversion == null ? '—' : `${r.conversion}%`}</td>
                  {data.purposes.map((p) => <td key={p} className={cx('border-l border-slate-100 px-3 py-2.5 text-right', !r.byPurpose[p] && 'text-slate-300')}>{r.byPurpose[p] || '—'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {!data.rows.length && <p className="p-8 text-center text-sm text-slate-500">No visits planned in this period.</p>}
        </Card>
        <p className="text-xs text-slate-500">Route km is the straight line from one check-in to the next. Tracked km is the phone's GPS trail during the day. The visit-type columns count completed visits.</p>
      </>}
    </div>
  );
}
