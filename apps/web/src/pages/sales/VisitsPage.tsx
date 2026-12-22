// Sales → Visits: plan visits, give them to people, see what was done.
import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, List, Search } from 'lucide-react';
import { get, patch } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { useSalesMeta } from '../../lib/sales';
import type { Visit } from '../../lib/field';
import { ScheduleVisitModal, useVisitRefresh, VisitDetailModal, VisitStatusBadge } from '../../components/field';
import { Button, cx, fmtDate, Input, PageHeader, Select, Spinner, Table, useToast } from '../../components/ui';

type Tab = 'unassigned' | 'upcoming' | 'closed' | 'all';
const TABS: [Tab, string][] = [['upcoming', 'Upcoming'], ['unassigned', 'Not assigned'], ['closed', 'Done & cancelled'], ['all', 'All']];

interface VisitList { items: Visit[]; total: number; pageSize: number; counts: Record<Tab, number> }

export default function VisitsPage() {
  const can = useCan();
  const toast = useToast();
  const refresh = useVisitRefresh();
  const { data: meta } = useSalesMeta();
  const [tab, setTab] = useState<Tab>('upcoming');
  const [q, setQ] = useState('');
  const [person, setPerson] = useState('');
  const [page, setPage] = useState(1);
  const [scheduling, setScheduling] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'calendar'>('list');

  const params = new URLSearchParams({ tab, page: String(page), ...(q.trim() && { q: q.trim() }), ...(person && { assignedToId: person }) });
  const list = useQuery({ queryKey: ['visits', params.toString()], queryFn: () => get<VisitList>(`/sales/visits?${params}`), placeholderData: (p) => p, enabled: view === 'list' });

  const assign = useMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string | null }) => patch(`/sales/visits/${id}`, { assignedToId: userId }),
    onSuccess: () => { refresh(); toast('ok', 'Visit assigned'); },
    onError: (e) => toast('err', e.message),
  });
  const manage = can('visits.manage');

  return (
    <div>
      <PageHeader title="Visits" subtitle="Site visits: who goes where, and what happened."
        actions={<>
          <div className="flex rounded-lg border border-slate-300 bg-white p-0.5">
            <button onClick={() => setView('list')} className={cx('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm', view === 'list' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50')}><List className="size-4" /> List</button>
            <button onClick={() => setView('calendar')} className={cx('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm', view === 'calendar' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50')}><CalendarDays className="size-4" /> Calendar</button>
          </div>
          <Button onClick={() => setScheduling(true)}><CalendarPlus className="size-4" /> Schedule visit</Button>
        </>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {view === 'list' && TABS.map(([k, l]) => (
          <button key={k} onClick={() => { setTab(k); setPage(1); }}
            className={cx('rounded-full px-3 py-1.5 text-sm', tab === k ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50')}>
            {l} <span className={cx('ml-1 text-xs', tab === k ? 'text-brand-100' : 'text-slate-400')}>{list.data?.counts[k] ?? ''}</span>
          </button>
        ))}
        <div className="relative ml-auto w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input className="pl-9" placeholder="Customer, phone, city" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        <div className="w-48">
          <Select value={person} onChange={(e) => { setPerson(e.target.value); setPage(1); }}>
            <option value="">Everyone</option>
            {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </div>
      </div>

      {view === 'calendar' ? <VisitCalendar q={q} person={person} onOpen={setViewing} /> : list.isLoading ? <Spinner /> : (
        <>
          <Table head={['When', 'Customer', 'Purpose', 'Who goes', 'Status', 'Result']} empty={!list.data?.items.length}>
            {list.data?.items.map((v) => (
              <tr key={v.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setViewing(v.id)}>
                <td className="whitespace-nowrap px-4 py-3 text-sm">{fmtDate(v.scheduledAt)}</td>
                <td className="px-4 py-3 text-sm">
                  <Link to={`/sales/leads/${v.lead.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-slate-900 hover:text-brand-700">{v.lead.name}</Link>
                  <div className="text-xs text-slate-500">{v.lead.code} · {v.lead.city || '—'}</div>
                </td>
                <td className="px-4 py-3 text-sm">{v.purpose}</td>
                <td className="px-4 py-3 text-sm" onClick={(e) => manage && v.status === 'SCHEDULED' && e.stopPropagation()}>
                  {manage && v.status === 'SCHEDULED' ? (
                    <Select aria-label="Who goes" value={v.assignedToId ?? ''} onChange={(e) => assign.mutate({ id: v.id, userId: e.target.value || null })}>
                      <option value="">Not decided</option>
                      {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </Select>
                  ) : v.assignedTo?.name ?? <span className="text-amber-700">Not decided</span>}
                </td>
                <td className="px-4 py-3 text-sm"><VisitStatusBadge v={v} /></td>
                <td className="max-w-xs truncate px-4 py-3 text-sm text-slate-600">{v.outcome ?? v.cancelReason ?? ''}</td>
              </tr>
            ))}
          </Table>
          {list.data && list.data.total > list.data.pageSize && (
            <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
              <span>{list.data.total} visits</span>
              <div className="flex gap-2">
                <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
                <Button variant="secondary" disabled={page * list.data.pageSize >= list.data.total} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            </div>
          )}
        </>
      )}

      <ScheduleVisitModal open={scheduling} onClose={() => setScheduling(false)} />
      <VisitDetailModal id={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

const STATUS_DOT: Record<Visit['status'], string> = { SCHEDULED: 'bg-brand-500', CHECKED_IN: 'bg-amber-500', COMPLETED: 'bg-emerald-500', CANCELLED: 'bg-slate-300' };
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A month at a glance: every visit on its day, coloured by status. */
function VisitCalendar({ q, person, onOpen }: { q: string; person: string; onOpen: (id: string) => void }) {
  const now = new Date();
  const [month, setMonth] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const next = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  const params = new URLSearchParams({ tab: 'all', size: '500', from: first.toISOString(), to: next.toISOString(), ...(q.trim() && { q: q.trim() }), ...(person && { assignedToId: person }) });
  const { data, isLoading } = useQuery({ queryKey: ['visits', 'calendar', params.toString()], queryFn: () => get<VisitList>(`/sales/visits?${params}`) });

  const lead = (first.getDay() + 6) % 7; // Monday first
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => i - lead + 1);
  const byDay = new Map<number, Visit[]>();
  for (const v of data?.items ?? []) {
    const d = new Date(v.scheduledAt).getDate();
    byDay.set(d, [...(byDay.get(d) ?? []), v].sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt)));
  }
  const isToday = (d: number) => d === now.getDate() && month.getMonth() === now.getMonth() && month.getFullYear() === now.getFullYear();

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <Button variant="secondary" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="size-4" /></Button>
        <h2 className="w-40 text-center font-semibold">{month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h2>
        <Button variant="secondary" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="size-4" /></Button>
        <Button variant="ghost" onClick={() => setMonth(new Date(now.getFullYear(), now.getMonth(), 1))}>Today</Button>
        {isLoading && <Spinner />}
        <div className="ml-auto flex flex-wrap gap-3 text-xs text-slate-500">
          {(['SCHEDULED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED'] as const).map((k) => (
            <span key={k} className="flex items-center gap-1"><span className={cx('size-2 rounded-full', STATUS_DOT[k])} />{k === 'SCHEDULED' ? 'Planned' : k === 'CHECKED_IN' ? 'At site' : k === 'COMPLETED' ? 'Done' : 'Cancelled'}</span>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <div className="grid min-w-[720px] grid-cols-7">
          {WEEKDAYS.map((w) => <div key={w} className="border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium uppercase text-slate-500">{w}</div>)}
          {cells.map((d, i) => {
            const inMonth = d >= 1 && d <= days;
            const list = inMonth ? byDay.get(d) ?? [] : [];
            return (
              <div key={i} className={cx('min-h-28 border-b border-r border-slate-100 p-1.5', !inMonth && 'bg-slate-50/60', i % 7 === 6 && 'border-r-0')}>
                {inMonth && (
                  <>
                    <div className={cx('mb-1 grid size-6 place-items-center rounded-full text-xs', isToday(d) ? 'bg-brand-600 font-semibold text-white' : 'text-slate-500')}>{d}</div>
                    <div className="space-y-0.5">
                      {list.slice(0, 4).map((v) => (
                        <button key={v.id} onClick={() => onOpen(v.id)} title={`${v.lead.name} · ${v.purpose}${v.assignedTo ? ` · ${v.assignedTo.name}` : ''}`}
                          className={cx('flex w-full items-center gap-1 truncate rounded px-1 py-0.5 text-left text-xs hover:bg-slate-100', v.status === 'CANCELLED' && 'text-slate-400 line-through')}>
                          <span className={cx('size-1.5 shrink-0 rounded-full', STATUS_DOT[v.status])} />
                          <span className="tabular-nums text-slate-500">{new Date(v.scheduledAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase()}</span>
                          <span className="truncate">{v.lead.name}</span>
                        </button>
                      ))}
                      {list.length > 4 && <div className="px-1 text-xs text-slate-500">+{list.length - 4} more</div>}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {data && data.total > data.items.length && <p className="mt-2 text-xs text-slate-500">Showing the first {data.items.length} of {data.total} visits this month. Filter by person to see the rest.</p>}
    </div>
  );
}
