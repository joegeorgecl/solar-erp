import { Link, Navigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Briefcase, CheckCircle2, CircleDollarSign, PauseCircle, Receipt, Sparkles, Wrench } from 'lucide-react';
import { Card, PageHeader, Spinner, cx } from '../../components/ui';
import { ago } from '../../components/Notifications';
import { get } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { rupees, TRACK_LABEL, type Ref, type Track } from '../../lib/ops';

interface Dash {
  kpis: { active: number; onHold: number; delayed: number; completedMonth: number; newMonth: number; openIssues: number; claimsPending: number; paymentsPending: { count: number; amount: number } };
  byStep: { key: string; name: string; track: Track; waiting: number; late: number }[];
  attention: { projectId: string; code: string; project: string; step: string; owner: Ref | null; daysLate: number }[];
  tomorrow: { user: Ref; jobs: number }[];
  recent: { id: string; text: string; createdAt: string; user: Ref | null; project: { id: string; code: string; name: string } }[];
}

export default function OpsDashboardPage() {
  const can = useCan();
  const boss = can('ops.reports', 'projects.manage');
  const { data, isLoading } = useQuery({ queryKey: ['ops-dashboard'], queryFn: () => get<Dash>('/ops/dashboard'), refetchInterval: 120_000, enabled: boss });
  if (!boss) return <Navigate to="/ops/projects" replace />;
  if (isLoading || !data) return <Spinner />;
  const k = data.kpis;
  const cards = [
    { label: 'Active projects', value: k.active, icon: Briefcase, to: '/ops/projects' },
    { label: 'Delayed', value: k.delayed, icon: AlertTriangle, to: '/ops/projects?status=delayed', warn: k.delayed > 0 },
    { label: 'On hold', value: k.onHold, icon: PauseCircle, to: '/ops/projects?status=on_hold' },
    { label: 'Completed this month', value: k.completedMonth, icon: CheckCircle2, to: '/ops/projects?status=completed', sub: `${k.newMonth} new this month` },
    { label: 'Open issues', value: k.openIssues, icon: Wrench, warn: k.openIssues > 0 },
    { label: 'Payments to confirm', value: k.paymentsPending.count, icon: CircleDollarSign, to: can('payments.log', 'payments.confirm') ? '/ops/payments' : undefined, sub: k.paymentsPending.count ? rupees(k.paymentsPending.amount) : undefined },
    { label: 'Claims to approve', value: k.claimsPending, icon: Receipt, to: can('claims.approve') ? '/ops/claims?view=approve' : undefined },
  ];
  const max = Math.max(1, ...data.byStep.map((s) => s.waiting));
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader title="Operations" subtitle="Where every running project is waiting, and what needs attention." />
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-7">
        {cards.map((c) => {
          const body = (
            <Card className={cx('h-full p-4', c.to && 'transition hover:border-brand-300')}>
              <div className="flex items-center gap-1.5 text-xs text-slate-500"><c.icon className="size-3.5" /> {c.label}</div>
              <div className={cx('mt-1 text-2xl font-semibold tabular-nums', c.warn && 'text-red-600')}>{c.value}</div>
              {c.sub && <div className="text-xs text-slate-500">{c.sub}</div>}
            </Card>
          );
          return c.to ? <Link key={c.label} to={c.to}>{body}</Link> : <div key={c.label}>{body}</div>;
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {(['work', 'docs'] as Track[]).map((tr) => {
          const rows = data.byStep.filter((s) => s.track === tr);
          return (
            <Card key={tr} className="p-5">
              <h2 className="mb-1 text-sm font-semibold">Waiting at, {TRACK_LABEL[tr]}</h2>
              <p className="mb-3 text-xs text-slate-500">Active projects whose next {tr === 'work' ? 'work' : 'paperwork or payment'} step is open. Red = past due.</p>
              <ul className="space-y-2">
                {rows.map((s) => (
                  <li key={s.key}>
                    <Link to={`/ops/projects?step=${s.key}`} className="group flex items-center gap-3 text-sm">
                      <span className="w-52 shrink-0 truncate group-hover:text-brand-700">{s.name}</span>
                      <span className="flex h-5 flex-1 overflow-hidden rounded bg-slate-100">
                        <span className="bg-brand-500" style={{ width: `${((s.waiting - s.late) / max) * 100}%` }} />
                        <span className="bg-red-500" style={{ width: `${(s.late / max) * 100}%` }} />
                      </span>
                      <span className="w-16 text-right tabular-nums">{s.waiting}{s.late > 0 && <span className="text-red-600"> ({s.late})</span>}</span>
                    </Link>
                  </li>
                ))}
                {!rows.length && <li className="text-sm text-slate-500">Nothing waiting.</li>}
              </ul>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <h2 className="flex items-center gap-2 px-5 pt-4 text-sm font-semibold"><AlertTriangle className="size-4 text-red-500" /> Needs attention: late steps</h2>
          <table className="mt-2 w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {data.attention.map((a, i) => (
                <tr key={i}>
                  <td className="px-5 py-2"><Link to={`/ops/projects/${a.projectId}`} className="font-medium hover:text-brand-700">{a.project}</Link> <span className="text-xs text-slate-500">{a.code}</span></td>
                  <td className="px-3 py-2 text-slate-700">{a.step}</td>
                  <td className="px-3 py-2 text-slate-600">{a.owner?.name ?? <span className="text-amber-700">Nobody</span>}</td>
                  <td className="px-5 py-2 text-right font-medium tabular-nums text-red-600">{a.daysLate}d late</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.attention.length && <p className="p-8 text-center text-sm text-slate-500">Nothing late. Good.</p>}
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Tomorrow's jobs</h2>
          <ul className="space-y-1.5 text-sm">
            {data.tomorrow.map((t) => <li key={t.user.id} className="flex justify-between"><span className={cx(!t.user.id && 'text-amber-700')}>{t.user.name}</span><span className="tabular-nums text-slate-600">{t.jobs}</span></li>)}
          </ul>
          {!data.tomorrow.length && <p className="text-sm text-slate-500">Nothing planned for tomorrow yet.</p>}
          {can('projects.manage') && <Link to="/ops/planner" className="mt-3 inline-block text-sm font-medium text-brand-700 hover:underline">Plan tomorrow →</Link>}
        </Card>
      </div>

      <Card>
        <h2 className="flex items-center gap-2 px-5 pt-4 text-sm font-semibold"><Sparkles className="size-4" /> Recent activity</h2>
        <ul className="mt-2 divide-y divide-slate-100">
          {data.recent.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-3 px-5 py-2 text-sm">
              <Link to={`/ops/projects/${e.project.id}`} className="font-medium hover:text-brand-700">{e.project.code}</Link>
              <span className="flex-1 text-slate-700">{e.text}</span>
              <span className="text-xs text-slate-500">{e.user?.name} · {ago(e.createdAt)}</span>
            </li>
          ))}
        </ul>
        {!data.recent.length && <p className="p-8 text-center text-sm text-slate-500">No activity yet.</p>}
      </Card>
    </div>
  );
}
