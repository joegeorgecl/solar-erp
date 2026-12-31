import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Footprints, PhoneCall, Target, TrendingUp, Trophy, XCircle } from 'lucide-react';
import { Card, PageHeader, Select, Spinner, Table, cx } from '../../components/ui';
import { get } from '../../lib/api';
import { lakh } from '../../lib/periods';

type Dash = {
  from: string;
  to: string;
  kpis: { created: number; won: number; lost: number; conversion: number; calls: number; visits: number; dueToday: number; overdue: number };
  funnel: { id: string; name: string; color: string; kind: string; count: number }[];
  bySource: { name: string; count: number }[];
  byUser: { name: string; leads: number; won: number }[];
  daily: { date: string; count: number }[];
  metrics: { leadToVisit: number | null; visitToQuote: number | null; quoteToWon: number | null; cycleDays: number | null; revenue: number; revenuePerSeller: number | null; sellers: number; referralRate: number | null };
  conversion: { key: string; label: string; count: number; ofPrevious: number | null; ofLeads: number | null }[];
};

const pctText = (n: number | null) => (n == null ? "—" : `${n}%`);

function range(preset: string): { from: Date; to: Date } {
  const now = new Date();
  const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === 'last-month') return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 1) };
  if (preset === '7d') return { from: new Date(d0.getTime() - 6 * 86_400_000), to: new Date(d0.getTime() + 86_400_000) };
  if (preset === '30d') return { from: new Date(d0.getTime() - 29 * 86_400_000), to: new Date(d0.getTime() + 86_400_000) };
  if (preset === 'year') return { from: new Date(now.getFullYear(), 0, 1), to: new Date(now.getFullYear() + 1, 0, 1) };
  return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
}

export default function SalesDashboardPage() {
  const [preset, setPreset] = useState('month');
  const r = range(preset);
  const q = `from=${r.from.toISOString()}&to=${r.to.toISOString()}`;
  const { data, isLoading } = useQuery({ queryKey: ['sales-dash', q], queryFn: () => get<Dash>(`/sales/dashboard?${q}`) });

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Sales dashboard"
        subtitle="How leads are coming in and moving forward. Counts only leads you can see."
        actions={
          <div className="w-44">
            <Select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Period">
              <option value="month">This month</option>
              <option value="last-month">Last month</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="year">This year</option>
            </Select>
          </div>
        }
      />
      {isLoading || !data ? <Spinner /> : <Body d={data} />}
    </div>
  );
}

function Body({ d }: { d: Dash }) {
  const k = d.kpis;
  const m = d.metrics;
  const maxFunnel = Math.max(1, ...d.funnel.map((f) => f.count));
  const maxDay = Math.max(1, ...d.daily.map((x) => x.count));
  const [hover, setHover] = useState<number | null>(null);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi icon={TrendingUp} label="New leads" value={k.created} />
        <Kpi icon={Trophy} label="Won" value={k.won} sub={`${k.conversion}% of new leads`} />
        <Kpi icon={XCircle} label="Lost" value={k.lost} />
        <Kpi icon={PhoneCall} label="Calls logged" value={k.calls} sub={`${k.visits} visit${k.visits === 1 ? '' : 's'}`} subIcon={Footprints} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Link to="/sales/leads?due=today">
          <Card className="flex items-center justify-between p-5 hover:border-amber-300">
            <div className="flex items-center gap-3"><CalendarClock className="size-5 text-amber-600" /><span className="font-medium">Follow-ups due today</span></div>
            <span className="text-2xl font-semibold">{k.dueToday}</span>
          </Card>
        </Link>
        <Link to="/sales/leads?due=overdue">
          <Card className={cx('flex items-center justify-between p-5', k.overdue ? 'border-red-200 hover:border-red-300' : 'hover:border-slate-300')}>
            <div className="flex items-center gap-3"><Target className="size-5 text-red-600" /><span className="font-medium">Overdue follow-ups</span></div>
            <span className={cx('text-2xl font-semibold', k.overdue > 0 && 'text-red-600')}>{k.overdue}</span>
          </Card>
        </Link>
      </div>

      <Card className="p-5">
        <h2 className="font-semibold">Sales metrics</h2>
        <p className="mb-4 text-sm text-slate-500">For the leads that came in this period. Sales cycle and revenue are for leads won in the period.</p>
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ["Lead → visit", pctText(m.leadToVisit), "leads with a site visit fixed"],
            ["Visit → quote", pctText(m.visitToQuote), "visited leads that got a quote"],
            ["Quote → won", pctText(m.quoteToWon), "quoted leads that were won"],
            ["Avg sales cycle", m.cycleDays == null ? "—" : `${m.cycleDays} days`, "from new lead to won"],
            ["Revenue per salesperson", m.revenuePerSeller == null ? "—" : lakh(m.revenuePerSeller), m.sellers ? `${lakh(m.revenue)} across ${m.sellers}` : "no orders yet"],
            ["Referral rate", pctText(m.referralRate), "new leads from referrals"],
          ].map(([l, v, sub]) => (
            <div key={l}>
              <div className="text-xs text-slate-500">{l}</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{v}</div>
              <div className="text-xs text-slate-400">{sub}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="font-semibold">Conversion funnel</h2>
        <p className="mb-4 text-sm text-slate-500">How far this period&apos;s new leads have got. The percentage is the share of the step before.</p>
        <div className="space-y-2">
          {d.conversion.map((c) => (
            <div key={c.key} className="grid grid-cols-[11rem_1fr_7rem] items-center gap-3 text-sm">
              <span className="truncate text-slate-700">{c.label}</span>
              <span className="h-6 rounded bg-slate-100">
                <span className="flex h-full items-center rounded bg-brand-500/85 px-2 text-xs font-medium text-white" style={{ width: `${Math.max(c.ofLeads ?? 0, c.count ? 4 : 0)}%` }}>{(c.ofLeads ?? 0) >= 12 ? c.count : ""}</span>
              </span>
              <span className="text-right tabular-nums"><b className="font-medium text-slate-800">{c.count}</b>{c.ofPrevious != null && <span className="ml-2 text-xs text-slate-500">{c.ofPrevious}%</span>}</span>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="p-5 lg:col-span-3">
          <h2 className="font-semibold">Leads by stage</h2>
          <p className="mb-4 text-sm text-slate-500">All leads right now, whatever the period.</p>
          <div className="space-y-2">
            {d.funnel.map((f) => (
              <Link key={f.id} to={`/sales/leads?stageId=${f.id}`} className="group grid grid-cols-[10rem_1fr_3rem] items-center gap-3 text-sm" title={`${f.name}: ${f.count}`}>
                <span className="truncate text-slate-700 group-hover:text-brand-700">{f.name}</span>
                <span className="h-5 rounded bg-slate-100">
                  <span className="block h-full rounded bg-brand-600 group-hover:bg-brand-700" style={{ width: `${(f.count / maxFunnel) * 100}%`, minWidth: f.count ? 4 : 0 }} />
                </span>
                <span className="text-right font-medium tabular-nums text-slate-800">{f.count}</span>
              </Link>
            ))}
          </div>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <h2 className="font-semibold">New leads per day</h2>
          <p className="mb-4 text-sm text-slate-500">
            {hover != null ? <>{new Date(d.daily[hover].date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}: <b className="text-slate-800">{d.daily[hover].count}</b></> : 'Point at a bar to see the day.'}
          </p>
          {d.daily.length ? (
            <div className="flex h-40 items-end gap-[2px] border-b border-slate-200" onMouseLeave={() => setHover(null)}>
              {d.daily.map((x, i) => (
                <div key={x.date} className="flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)} title={`${x.date}: ${x.count}`}>
                  <div className={cx('w-full rounded-t', hover === i ? 'bg-brand-700' : 'bg-brand-500')} style={{ height: `${(x.count / maxDay) * 100}%`, minHeight: x.count ? 3 : 0 }} />
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-slate-500">No days in this period yet.</p>}
          <div className="mt-1 flex justify-between text-xs text-slate-400">
            <span>{d.daily[0] && new Date(d.daily[0].date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
            <span>{d.daily.at(-1) && new Date(d.daily.at(-1)!.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h2 className="mb-3 font-semibold">New leads by source</h2>
          <Table head={['Source', 'Leads', 'Share']} empty={!d.bySource.length}>
            {d.bySource.map((s) => (
              <tr key={s.name}>
                <td className="px-4 py-2.5">{s.name}</td>
                <td className="px-4 py-2.5 tabular-nums">{s.count}</td>
                <td className="px-4 py-2.5 tabular-nums text-slate-500">{k.created ? Math.round((s.count / k.created) * 100) : 0}%</td>
              </tr>
            ))}
          </Table>
        </div>
        <div>
          <h2 className="mb-3 font-semibold">By person</h2>
          <Table head={['Assigned to', 'New leads', 'Won']} empty={!d.byUser.length}>
            {d.byUser.map((u) => (
              <tr key={u.name}>
                <td className="px-4 py-2.5">{u.name}</td>
                <td className="px-4 py-2.5 tabular-nums">{u.leads}</td>
                <td className="px-4 py-2.5 tabular-nums">{u.won}</td>
              </tr>
            ))}
          </Table>
        </div>
      </div>
    </div>
  );
}

function Kpi({ icon: Icon, label, value, sub, subIcon: SubIcon }: { icon: typeof Target; label: string; value: number; sub?: string; subIcon?: typeof Target }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 text-sm text-slate-500"><Icon className="size-4" />{label}</div>
      <div className="mt-2 text-3xl font-semibold tabular-nums text-slate-900">{value.toLocaleString('en-IN')}</div>
      {sub && <div className="mt-1 flex items-center gap-1 text-xs text-slate-500">{SubIcon && <SubIcon className="size-3.5" />}{sub}</div>}
    </Card>
  );
}
