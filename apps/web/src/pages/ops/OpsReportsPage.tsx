import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Badge, Button, Card, Input, PageHeader, Spinner, cx } from '../../components/ui';
import { get } from '../../lib/api';
import { addDaysKey, downloadCsv, PAY_MODES, PROJECT_STATUS, rupees, shortDate, todayKey, TRACK_LABEL, type ProjectStatus, type Ref, type Track } from '../../lib/ops';

type Kind = 'team' | 'delayed' | 'steps' | 'collections' | 'advances';
const TABS: [Kind, string, boolean][] = [['team', 'Team & KPI', true], ['delayed', 'Most delayed', false], ['steps', 'Step times', true], ['collections', 'Collections', true], ['advances', 'Advances & claims', true]];

export default function OpsReportsPage() {
  const [kind, setKind] = useState<Kind>('team');
  const first = todayKey().slice(0, 8) + '01';
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(todayKey());
  const dated = TABS.find((t) => t[0] === kind)![2];
  const qs = new URLSearchParams({ kind, ...(dated && { from, to }) });
  const { data, isLoading } = useQuery({ queryKey: ['ops-report', qs.toString()], queryFn: () => get(`/ops/reports?${qs}`) });

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Operations reports" subtitle="How the team is doing, where projects get stuck, and where the money is." />
      <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-slate-200">
        {TABS.map(([k, l]) => (
          <button key={k} onClick={() => setKind(k)} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', kind === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
        ))}
        {dated && (
          <div className="mb-1.5 ml-auto flex items-center gap-2 text-sm">
            <Input type="date" aria-label="From" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
            <span className="text-slate-400">to</span>
            <Input type="date" aria-label="To" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
            <Button variant="ghost" className="whitespace-nowrap" onClick={() => { setFrom(addDaysKey(todayKey(), -29)); setTo(todayKey()); }}>Last 30 days</Button>
          </div>
        )}
      </div>
      {isLoading || !data || data.kind !== kind ? <Spinner /> : (
        <>
          {kind === 'team' && <Team rows={data.rows} />}
          {kind === 'delayed' && <Delayed rows={data.rows} />}
          {kind === 'steps' && <Steps rows={data.rows} />}
          {kind === 'collections' && <Collections data={data} />}
          {kind === 'advances' && <Advances data={data} />}
        </>
      )}
    </div>
  );
}

function T({ head, children, empty, csv }: { head: string[]; children: React.ReactNode; empty: boolean; csv?: () => void }) {
  return (
    <Card className="overflow-x-auto">
      {csv && !empty && <div className="flex justify-end px-4 pt-3"><Button variant="ghost" onClick={csv}><Download className="size-4" /> CSV</Button></div>}
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>{head.map((h, i) => <th key={h} className={cx('px-4 py-3 font-medium', i > 0 && /^(#|Open|Overdue|Done|On time|Managing|Completed|Avg|Planned|Value|Paid|Balance|Waiting|Advances|Expenses|Held|Late|Days|Count|Pending|Approved|Rejected)/.test(h) && 'text-right')}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">{children}</tbody>
      </table>
      {empty && <p className="p-12 text-center text-sm text-slate-500">Nothing to show for this period.</p>}
    </Card>
  );
}

const R = ({ children, className }: { children: React.ReactNode; className?: string }) => <td className={cx('px-4 py-2.5 text-right', className)}>{children}</td>;
const onTime = (p: number | null) => (p == null ? '—' : <span className={cx(p >= 80 ? 'text-emerald-700' : p >= 50 ? 'text-amber-700' : 'text-red-600')}>{p}%</span>);

type TeamRow = { id: string; name: string; inactive: boolean; roles: string; openSteps: number; overdue: number; doneInPeriod: number; onTimePct: number | null; managingActive: number; managedCompleted: number };
function Team({ rows }: { rows: TeamRow[] }) {
  return (
    <T head={['Person', 'Open steps', 'Overdue', 'Done in period', 'On time', 'Managing now', 'Completed (managed)']} empty={!rows.length}
      csv={() => downloadCsv('team-kpi.csv', ['Person', 'Roles', 'Open steps', 'Overdue', 'Done in period', 'On time %', 'Managing', 'Completed'], rows.map((r) => [r.name, r.roles, r.openSteps, r.overdue, r.doneInPeriod, r.onTimePct, r.managingActive, r.managedCompleted]))}>
      {rows.map((r) => (
        <tr key={r.id}>
          <td className="px-4 py-2.5"><div className="font-medium">{r.name}{r.inactive && <span className="ml-1 text-xs font-normal text-slate-400">(inactive)</span>}</div><div className="text-xs text-slate-500">{r.roles}</div></td>
          <R>{r.openSteps}</R><R className={cx(r.overdue > 0 && 'font-medium text-red-600')}>{r.overdue}</R><R>{r.doneInPeriod}</R><R>{onTime(r.onTimePct)}</R><R>{r.managingActive}</R><R>{r.managedCompleted}</R>
        </tr>
      ))}
    </T>
  );
}

type DelayRow = { id: string; code: string; name: string; city: string | null; manager: Ref | null; targetDate: string | null; lateSteps: number; daysLate: number; pastTarget: boolean; waitingAt: { name: string; owner: Ref | null; late: boolean }[] };
function Delayed({ rows }: { rows: DelayRow[] }) {
  return (
    <T head={['Project', 'Manager', 'Waiting at', 'Late steps', 'Days late', 'Target']} empty={!rows.length}>
      {rows.map((r) => (
        <tr key={r.id}>
          <td className="px-4 py-2.5"><Link to={`/ops/projects/${r.id}`} className="font-medium hover:text-brand-700">{r.name}</Link><div className="text-xs text-slate-500">{r.code}{r.city && ` · ${r.city}`}</div></td>
          <td className="px-4 py-2.5 text-slate-600">{r.manager?.name ?? '—'}</td>
          <td className="px-4 py-2.5">{r.waitingAt.map((w, i) => <div key={i} className={cx('text-sm', w.late && 'text-red-600')}>{w.name}<span className="text-xs text-slate-500"> · {w.owner?.name ?? 'nobody'}</span></div>)}</td>
          <R>{r.lateSteps}</R><R className="font-semibold text-red-600">{r.daysLate}</R>
          <R className={cx(r.pastTarget && 'text-red-600')}>{shortDate(r.targetDate)}</R>
        </tr>
      ))}
    </T>
  );
}

type StepRow = { key: string; name: string; track: Track; count: number; avgDays: number; plannedDays: number; onTimePct: number | null };
function Steps({ rows }: { rows: StepRow[] }) {
  return (
    <>
      <p className="mb-3 text-sm text-slate-600">For steps finished in the period: average days from the project start until the step was done, against the days the workflow allows.</p>
      <T head={['Step', 'Track', 'Count', 'Avg days', 'Planned days', 'On time']} empty={!rows.length}>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="px-4 py-2.5 font-medium">{r.name}</td>
            <td className="px-4 py-2.5 text-slate-600">{TRACK_LABEL[r.track]}</td>
            <R>{r.count}</R><R className={cx(r.avgDays > r.plannedDays && 'text-red-600')}>{r.avgDays}</R><R>{r.plannedDays}</R><R>{onTime(r.onTimePct)}</R>
          </tr>
        ))}
      </T>
    </>
  );
}

type CollRow = { id: string; code: string; name: string; status: ProjectStatus; manager: Ref | null; value: number; paid: number; waiting: number; balance: number; paidPct: number | null };
function Collections({ data }: { data: { rows: CollRow[]; totals: { value: number; paid: number; balance: number; waiting: number; collectedInPeriod: number; byMode: Record<string, number> } } }) {
  const t = data.totals;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-5">
        {[['Collected in period', t.collectedInPeriod], ['Contract value (open + done)', t.value], ['Paid so far', t.paid], ['Waiting for accounts', t.waiting], ['Still to collect', t.balance]].map(([l, v]) => (
          <Card key={l as string} className="p-4"><div className="text-xs text-slate-500">{l}</div><div className="mt-1 text-xl font-semibold tabular-nums">{rupees(v as number)}</div></Card>
        ))}
      </div>
      {Object.keys(t.byMode).length > 0 && <p className="text-sm text-slate-600">In the period: {Object.entries(t.byMode).map(([m, v]) => `${PAY_MODES[m] ?? m} ${rupees(v)}`).join(' · ')}</p>}
      <T head={['Project', 'Status', 'Value', 'Paid', 'Waiting', 'Balance']} empty={!data.rows.length}
        csv={() => downloadCsv('collections.csv', ['Code', 'Customer', 'Status', 'Manager', 'Value', 'Paid', 'Waiting', 'Balance'], data.rows.map((r) => [r.code, r.name, r.status, r.manager?.name, r.value, r.paid, r.waiting, r.balance]))}>
        {data.rows.map((r) => (
          <tr key={r.id}>
            <td className="px-4 py-2.5"><Link to={`/ops/projects/${r.id}?tab=payments`} className="font-medium hover:text-brand-700">{r.name}</Link><div className="text-xs text-slate-500">{r.code}{r.manager && ` · ${r.manager.name}`}</div></td>
            <td className="px-4 py-2.5"><Badge color={PROJECT_STATUS[r.status].color}>{PROJECT_STATUS[r.status].label}</Badge></td>
            <R>{rupees(r.value)}</R><R>{rupees(r.paid)}{r.paidPct != null && <span className="ml-1 text-xs text-slate-500">({r.paidPct}%)</span>}</R><R className="text-amber-700">{r.waiting ? rupees(r.waiting) : '—'}</R>
            <R className={cx('font-medium', r.status === 'COMPLETED' && r.balance > 0 && 'text-red-600')}>{rupees(r.balance)}</R>
          </tr>
        ))}
      </T>
    </div>
  );
}

function Advances({ data }: { data: { rows: { id: string; name: string; advances: number; expenses: number; balance: number }[]; byKind: { kind: string; label: string; pending: number; approved: number; rejected: number; paid: number }[] } }) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="mb-2 text-sm font-semibold">Advances held (all time)</h2>
        <T head={['Person', 'Advances paid', 'Expenses approved', 'Held now']} empty={!data.rows.length}>
          {data.rows.map((r) => (
            <tr key={r.id}><td className="px-4 py-2.5 font-medium">{r.name}</td><R>{rupees(r.advances)}</R><R>{rupees(r.expenses)}</R><R className={cx('font-semibold', r.balance > 0 ? 'text-amber-700' : 'text-emerald-700')}>{r.balance >= 0 ? rupees(r.balance) : `owed ${rupees(-r.balance)}`}</R></tr>
          ))}
        </T>
      </div>
      <div>
        <h2 className="mb-2 text-sm font-semibold">Claims in the period, by type</h2>
        <T head={['Type', 'Pending', 'Approved (unpaid)', 'Paid', 'Rejected']} empty={false}>
          {data.byKind.map((k) => <tr key={k.kind}><td className="px-4 py-2.5 font-medium">{k.label}</td><R>{rupees(k.pending)}</R><R>{rupees(k.approved)}</R><R>{rupees(k.paid)}</R><R className="text-slate-500">{rupees(k.rejected)}</R></tr>)}
        </T>
      </div>
    </div>
  );
}
