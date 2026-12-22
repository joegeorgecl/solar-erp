import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Plus, Repeat, Search } from 'lucide-react';
import { Badge, Button, Card, Input, PageHeader, Select, Spinner, Table, cx } from '../../components/ui';
import { get } from '../../lib/api';
import { PRIORITY, SOURCE, TICKET_STATUS, nameOf, useAmcMeta, type TicketRow } from '../../lib/amc';
import { downloadCsv, shortDate, todayKey } from '../../lib/ops';
import { RaiseTicketModal } from './shared';

interface TicketList {
  items: TicketRow[];
  counts: { open: number; unassigned: number; overdue: number; dueSoon: number; closed30: number; reschedule: number; repeat: number; firstTime: number };
}

function Stat({ label, value, sub, tone = 'slate', onClick }: { label: string; value: number | undefined; sub?: string; tone?: 'slate' | 'amber' | 'red' | 'green'; onClick?: () => void }) {
  const tones = { slate: 'text-slate-900', amber: 'text-amber-700', red: 'text-red-600', green: 'text-green-700' };
  return (
    <Card className={cx('p-4', onClick && 'cursor-pointer hover:border-brand-300')}>
      <button type="button" disabled={!onClick} onClick={onClick} className="w-full text-left">
        <div className={cx('text-2xl font-semibold tabular-nums', value ? tones[tone] : 'text-slate-400')}>{value ?? '—'}</div>
        <div className="mt-1 text-sm text-slate-600">{label}</div>
        {sub && <div className="text-xs text-slate-500">{sub}</div>}
      </button>
    </Card>
  );
}

/** Ticket centre (every service visit and complaint) or, with `complaints`, the complaints desk. */
export function TicketsPage({ complaints = false }: { complaints?: boolean }) {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'open';
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [type, setType] = useState('');
  const [priority, setPriority] = useState('');
  const [assignee, setAssignee] = useState('');
  const [raise, setRaise] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const { data: meta } = useAmcMeta();
  const qs = new URLSearchParams({ view, ...(complaints && { complaints: '1' }), ...(type && { type }), ...(priority && { priority }), ...(assignee && { assignee }), ...(debounced && { q: debounced }) });
  const { data, isLoading } = useQuery({ queryKey: ['amc-tickets', qs.toString()], queryFn: () => get<TicketList>(`/amc/tickets?${qs}`) });
  const c = data?.counts;
  const go = (v: string) => setParams(v === 'open' ? {} : { view: v });
  const tabs: [string, string, number | undefined][] = [
    ['open', 'Open', c?.open], ['unassigned', 'Unassigned', c?.unassigned], ['reschedule', 'Needs rescheduling', c?.reschedule], ['overdue', 'Overdue', c?.overdue],
    ...(complaints ? [['repeat', 'Repeat issues', c?.repeat] as [string, string, number | undefined]] : []),
    ['closed', 'Closed', undefined], ['all', 'All', undefined],
  ];
  const exportCsv = () => data && downloadCsv(`${complaints ? 'complaints' : 'tickets'}-${todayKey()}.csv`,
    ['Ticket', 'Site', 'Customer', 'Phone', 'City', 'Type', 'Issue', 'Priority', 'Status', 'Assigned to', 'Visit date', 'Due', 'Raised', 'Closed', 'Repeat', 'Sales executive', 'Summary'],
    data.items.map((t) => [t.code, t.project.code, t.project.name, t.project.phone, t.project.city, nameOf(meta?.types, t.typeKey), nameOf(meta?.issues, t.issueKey), PRIORITY[t.priority].label, TICKET_STATUS[t.status].label, t.assignedTo?.name, t.scheduledFor?.slice(0, 10), t.dueDate?.slice(0, 10), t.createdAt.slice(0, 10), t.closedAt?.slice(0, 10), t.isRepeat ? 'Yes' : '', t.project.salesExec, t.summary]));

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={complaints ? 'Complaints centre' : 'Ticket centre'}
        subtitle={complaints ? 'Every customer complaint, who sold the system, and whether the issue has come back.' : 'Every service visit and complaint: AMC visits as they fall due, and anything raised by the office or the complaints desk.'}
        actions={<>
          {!!data?.items.length && <Button variant="secondary" onClick={exportCsv}>Export</Button>}
          {meta?.can.raise && <Button onClick={() => setRaise(true)}><Plus className="size-4" /> {complaints ? 'Log complaint' : 'Raise ticket'}</Button>}
        </>} />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {complaints ? <>
          <Stat label="Open complaints" value={c?.open} tone="amber" onClick={() => go('open')} />
          <Stat label="First-time" value={c?.firstTime} sub="No complaint from the site recently" />
          <Stat label="Repeat issues" value={c?.repeat} tone="red" sub={meta && `Within ${meta.rules.repeatComplaintDays} days of the last one`} onClick={() => go('repeat')} />
          <Stat label="Closed in 30 days" value={c?.closed30} tone="green" onClick={() => go('closed')} />
        </> : <>
          <Stat label="Open" value={c?.open} onClick={() => go('open')} />
          <Stat label="Not yet assigned" value={c?.unassigned} tone="amber" onClick={() => go('unassigned')} />
          <Stat label="Overdue" value={c?.overdue} tone="red" sub={c ? `${c.dueSoon} due in 7 days` : undefined} onClick={() => go('overdue')} />
          <Stat label="Closed in the last 30 days" value={c?.closed30} tone="green" onClick={() => go('closed')} />
        </>}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1 border-b border-slate-200">
        {tabs.map(([k, l, n]) => (
          <button key={k} onClick={() => go(k)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', view === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
            {l}{!!n && <span className={cx('ml-1.5 rounded-full px-1.5 text-xs', ['overdue', 'reschedule', 'repeat', 'unassigned'].includes(k) ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600')}>{n}</span>}
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="Ticket, customer, phone or site" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
        {!complaints && <div className="w-48"><Select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{meta?.types.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</Select></div>}
        <div className="w-40"><Select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="">Any priority</option>{(['URGENT', 'HIGH', 'MEDIUM', 'LOW'] as const).map((p) => <option key={p} value={p}>{PRIORITY[p].label}</option>)}</Select></div>
        <div className="w-48"><Select aria-label="Assigned to" value={assignee} onChange={(e) => setAssignee(e.target.value)}><option value="">Anyone</option><option value="me">Me</option><option value="none">Nobody yet</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></div>
      </div>

      {isLoading ? <Spinner /> : !data?.items.length ? (
        <Card className="p-10 text-center text-sm text-slate-500">
          {view === 'open' ? (complaints ? 'No open complaints.' : 'Nothing open. New tickets appear here as AMC visits fall due or are raised.') : 'No tickets here.'}
        </Card>
      ) : (
        <Table head={['Ticket', 'Site', complaints ? 'Issue' : 'Type', 'Priority', complaints ? 'Sold by' : 'Assigned to', 'Date', 'Status']}>
          {data.items.map((t) => {
            const date = t.scheduledFor ?? t.dueDate;
            return (
              <tr key={t.id} className="hover:bg-slate-50">
                <td className="max-w-sm px-4 py-3">
                  <Link to={`/amc/tickets/${t.id}`} className="font-medium hover:text-brand-700">{t.code}</Link>
                  {t.isRepeat && <span className="ml-2 inline-flex items-center gap-0.5 text-xs font-medium text-red-600"><Repeat className="size-3" /> Repeat</span>}
                  <div className="truncate text-sm text-slate-600">{t.summary}</div>
                  <div className="text-xs text-slate-400">{SOURCE[t.source] ?? t.source}{t.contract && ` · AMC ${t.contract.code}`} · {shortDate(t.createdAt)}</div>
                </td>
                <td className="px-4 py-3"><div className="font-medium">{t.project.name}</div><div className="text-xs text-slate-500">{[t.project.code, t.project.city].filter(Boolean).join(' · ')}</div></td>
                <td className="px-4 py-3 text-slate-600">{complaints ? nameOf(meta?.issues, t.issueKey) : nameOf(meta?.types, t.typeKey)}</td>
                <td className="px-4 py-3"><Badge color={PRIORITY[t.priority].color}>{PRIORITY[t.priority].label}</Badge></td>
                <td className="px-4 py-3 text-slate-600">{complaints ? (t.project.salesExec ?? '—') : (t.assignedTo?.name ?? <span className="text-amber-700">Nobody yet</span>)}</td>
                <td className={cx('whitespace-nowrap px-4 py-3', t.overdue ? 'font-medium text-red-600' : 'text-slate-600')}>
                  {date ? shortDate(date) : '—'}{t.overdue && ' · late'}
                  <div className="text-xs font-normal text-slate-400">{t.scheduledFor ? 'visit' : t.dueDate ? 'due' : ''}</div>
                </td>
                <td className="px-4 py-3"><Badge color={TICKET_STATUS[t.status].color}>{TICKET_STATUS[t.status].label}</Badge>{complaints && t.assignedTo && <div className="mt-1 text-xs text-slate-500">{t.assignedTo.name}</div>}</td>
              </tr>
            );
          })}
        </Table>
      )}
      <RaiseTicketModal open={raise} onClose={() => setRaise(false)} complaint={complaints} />
    </div>
  );
}
