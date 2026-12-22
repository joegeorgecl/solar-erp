// Sales → Visits: plan visits, give them to people, see what was done.
import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarPlus, Search } from 'lucide-react';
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

  const params = new URLSearchParams({ tab, page: String(page), ...(q.trim() && { q: q.trim() }), ...(person && { assignedToId: person }) });
  const list = useQuery({ queryKey: ['visits', params.toString()], queryFn: () => get<VisitList>(`/sales/visits?${params}`), placeholderData: (p) => p });

  const assign = useMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string | null }) => patch(`/sales/visits/${id}`, { assignedToId: userId }),
    onSuccess: () => { refresh(); toast('ok', 'Visit assigned'); },
    onError: (e) => toast('err', e.message),
  });
  const manage = can('visits.manage');

  return (
    <div>
      <PageHeader title="Visits" subtitle="Site visits: who goes where, and what happened."
        actions={<Button onClick={() => setScheduling(true)}><CalendarPlus className="size-4" /> Schedule visit</Button>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map(([k, l]) => (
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

      {list.isLoading ? <Spinner /> : (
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
