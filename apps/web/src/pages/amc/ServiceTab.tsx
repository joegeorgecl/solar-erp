import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Plus, Wrench } from 'lucide-react';
import { Badge, Button, Card, Spinner, Table, cx } from '../../components/ui';
import { get } from '../../lib/api';
import { AMC_STATUS, PRIORITY, TICKET_STATUS, nameOf, useAmcMeta, type AmcStatus, type Priority, type SiteRef, type TicketStatus } from '../../lib/amc';
import { shortDate, todayKey } from '../../lib/ops';
import { AddAmcModal } from './ContractsPage';
import { RaiseTicketModal } from './shared';

interface ServiceData {
  status: string;
  contracts: { id: string; code: string; status: AmcStatus; packageName: string; startDate: string | null; endDate: string | null; visitsTotal: number; visitsDone: number }[];
  tickets: { id: string; code: string; summary: string; status: TicketStatus; priority: Priority; typeKey: string; isComplaint: boolean; isRepeat: boolean; createdAt: string; scheduledFor: string | null; assignedTo: { name: string } | null }[];
}

/** A project's after-sales: its AMC (planned or running) and every ticket and complaint at the site. */
export default function ServiceTab({ project }: { project: { id: string; code: string; name: string; phone: string; city: string | null; status: string } }) {
  const { data: meta } = useAmcMeta();
  const [modal, setModal] = useState<'amc' | 'ticket' | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['amc-project', project.id], queryFn: () => get<ServiceData>(`/amc/project/${project.id}`) });
  if (isLoading || !data) return <Spinner />;
  const site: SiteRef = { ...project, amcs: data.contracts.filter((c) => c.status === 'ACTIVE' || c.status === 'PLANNED').map((c) => ({ code: c.code, status: c.status, endDate: c.endDate })) };
  const live = data.contracts.some((c) => c.status === 'PLANNED' || c.status === 'ACTIVE');
  const cancelled = project.status === 'CANCELLED';
  return (
    <div className="space-y-6">
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-medium">Maintenance contract</h2>
          {meta?.can.manage && !live && !cancelled && <Button variant="secondary" onClick={() => setModal('amc')}><Plus className="size-4" /> {project.status === 'COMPLETED' ? 'Add AMC' : 'Plan AMC'}</Button>}
        </div>
        {!data.contracts.length ? (
          <Card className="p-4 text-sm text-slate-500">{cancelled ? 'No AMC.' : project.status === 'COMPLETED' ? 'No AMC on this site. Sites without cover are worth a call.' : 'No AMC planned. Plan one now and it starts the day the project is completed.'}</Card>
        ) : (
          <Table head={['AMC', 'Package', 'Term', 'Visits done', 'Status']}>
            {data.contracts.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-3">{meta?.can.view ? <Link className="font-medium text-brand-700 hover:underline" to={`/amc/contracts/${c.id}`}>{c.code}</Link> : c.code}</td>
                <td className="px-4 py-3">{c.packageName}</td>
                <td className="px-4 py-3 text-slate-600">{c.startDate ? `${shortDate(c.startDate, true)} – ${shortDate(c.endDate, true)}` : 'Starts on completion'}</td>
                <td className="px-4 py-3 tabular-nums">{c.status === 'PLANNED' ? '—' : `${c.visitsDone} / ${c.visitsTotal}`}</td>
                <td className="px-4 py-3"><Badge color={AMC_STATUS[c.status].color}>{c.status === 'ACTIVE' && c.startDate && c.startDate.slice(0, 10) > todayKey() ? 'Starts later' : AMC_STATUS[c.status].label}</Badge></td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-medium">Service tickets and complaints</h2>
          {meta?.can.raise && !cancelled && <Button variant="secondary" onClick={() => setModal('ticket')}><Wrench className="size-4" /> Raise ticket</Button>}
        </div>
        {!data.tickets.length ? <Card className="p-4 text-sm text-slate-500">No tickets at this site.</Card> : (
          <Table head={['Ticket', 'Type', 'Priority', 'Assigned to', 'Status']}>
            {data.tickets.map((t) => (
              <tr key={t.id}>
                <td className="px-4 py-3">
                  <Link className="font-medium hover:text-brand-700" to={`/amc/tickets/${t.id}`}>{t.code}</Link>
                  {t.isComplaint && <span className={cx('ml-2 text-xs font-medium', t.isRepeat ? 'text-red-600' : 'text-amber-700')}>{t.isRepeat ? <><AlertTriangle className="inline size-3" /> repeat complaint</> : 'complaint'}</span>}
                  <div className="text-sm text-slate-600">{t.summary}</div><div className="text-xs text-slate-400">{shortDate(t.createdAt, true)}</div>
                </td>
                <td className="px-4 py-3 text-slate-600">{nameOf(meta?.types, t.typeKey)}</td>
                <td className="px-4 py-3"><Badge color={PRIORITY[t.priority].color}>{PRIORITY[t.priority].label}</Badge></td>
                <td className="px-4 py-3 text-slate-600">{t.assignedTo?.name ?? '—'}{t.scheduledFor && <div className="text-xs text-slate-500">{shortDate(t.scheduledFor)}</div>}</td>
                <td className="px-4 py-3"><Badge color={TICKET_STATUS[t.status].color}>{TICKET_STATUS[t.status].label}</Badge></td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      {modal === 'amc' && <AddAmcModal site={site} onClose={() => setModal(null)} />}
      <RaiseTicketModal open={modal === 'ticket'} site={site} onClose={() => setModal(null)} />
    </div>
  );
}
