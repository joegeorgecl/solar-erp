// Work orders: installation (or other) work given to a staff crew or an outside contractor.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, HardHat, Pencil, Plus, Printer, Search } from 'lucide-react';
import { Badge, Button, Card, CheckList, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { rupees, shortDate, useOpsMeta } from '../../lib/ops';

export type WoStatus = 'DRAFT' | 'ISSUED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
type Ref = { id: string; name: string };

export interface WorkOrder {
  id: string; code: string; projectId: string; title: string; scope: string | null; stepKeys: string[];
  assigneeType: 'staff' | 'contractor'; assignedToId: string | null; assignedTo: (Ref & { phone?: string | null }) | null;
  contractorName: string | null; contractorPhone: string | null; amount: number | null;
  startDate: string | null; dueDate: string | null; status: WoStatus; issuedAt: string | null; completedAt: string | null;
  completionNote: string | null; cancelReason: string | null; createdAt: string;
  project?: { id: string; code: string; name: string; city: string | null };
}

interface WorkOrderDetail extends WorkOrder {
  project: {
    id: string; code: string; name: string; phone: string; address: string | null; city: string | null; pincode: string | null;
    siteLat: number | null; siteLng: number | null; capacityKw: number | null; systemType: string | null; manager: Ref | null;
  };
  steps: { key: string; name: string; status: string }[];
  company: { name: string; address: string | null; phone: string | null; email: string | null; gstin: string | null };
  createdBy: Ref | null;
  can: { edit: boolean; issue: boolean; start: boolean; done: boolean; cancel: boolean; reopen: boolean };
}

export const WO_STATUS: Record<WoStatus, { label: string; color: 'gray' | 'brand' | 'amber' | 'green' | 'red' }> = {
  DRAFT: { label: 'Draft', color: 'gray' },
  ISSUED: { label: 'Issued', color: 'brand' },
  IN_PROGRESS: { label: 'In progress', color: 'amber' },
  DONE: { label: 'Done', color: 'green' },
  CANCELLED: { label: 'Cancelled', color: 'red' },
};

const assignee = (w: WorkOrder) => (w.assigneeType === 'contractor' ? w.contractorName ?? '—' : w.assignedTo?.name ?? 'Not given yet');

function useWoRefresh() {
  const qc = useQueryClient();
  return () => ['work-orders', 'work-order', 'project-work-orders', 'project'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

/** Ops → Work orders: every work order, filtered by status. */
export function WorkOrdersPage() {
  const can = useCan();
  const navigate = useNavigate();
  const [status, setStatus] = useState('open');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['work-orders', status, q], queryFn: () => get<WorkOrder[]>(`/ops/work-orders?status=${status}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`) });
  const TABS: [string, string][] = [['open', 'Open'], ['mine', 'Given to me'], ['DRAFT', 'Drafts'], ['DONE', 'Done'], ['CANCELLED', 'Cancelled'], ['', 'All']];
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Work orders" subtitle="Installation and other site work given to your crews or to contractors."
        actions={can('projects.manage') && <Button onClick={() => setCreating(true)}><Plus className="size-4" /> New work order</Button>} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 overflow-x-auto">
          {TABS.map(([k, l]) => (
            <button key={k} onClick={() => setStatus(k)} className={cx('whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium', status === k ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100')}>{l}</button>
          ))}
        </div>
        <div className="relative w-64"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" /><Input className="pl-8" placeholder="Search number, customer, contractor" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      {isLoading || !data ? <Spinner /> : !data.length ? <Card className="p-10 text-center text-sm text-slate-500">No work orders here.</Card> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500"><tr>
              <th className="px-4 py-2.5">Work order</th><th className="px-4 py-2.5">Project</th><th className="px-4 py-2.5">Given to</th><th className="px-4 py-2.5">Due</th><th className="px-4 py-2.5 text-right">Amount</th><th className="px-4 py-2.5">Status</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((w) => (
                <tr key={w.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`/ops/work-orders/${w.id}`)}>
                  <td className="px-4 py-3"><div className="font-medium text-brand-700">{w.code}</div><div className="text-xs text-slate-500">{w.title}</div></td>
                  <td className="px-4 py-3">{w.project?.name}<div className="text-xs text-slate-500">{w.project?.code}{w.project?.city && ` · ${w.project.city}`}</div></td>
                  <td className="px-4 py-3">{assignee(w)}{w.assigneeType === 'contractor' && <div className="text-xs text-slate-500">Contractor</div>}</td>
                  <td className="px-4 py-3">{shortDate(w.dueDate)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{w.amount != null ? rupees(w.amount) : '—'}</td>
                  <td className="px-4 py-3"><Badge color={WO_STATUS[w.status].color}>{WO_STATUS[w.status].label}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {creating && <WorkOrderModal onClose={() => setCreating(false)} onSaved={(id) => navigate(`/ops/work-orders/${id}`)} />}
    </div>
  );
}

/** The project's Work orders tab. */
export function ProjectWorkOrders({ projectId, canManage, open }: { projectId: string; canManage: boolean; open: boolean }) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const { data } = useQuery({ queryKey: ['project-work-orders', projectId], queryFn: () => get<WorkOrder[]>(`/ops/projects/${projectId}/work-orders`) });
  if (!data) return <Spinner />;
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div><h2 className="font-semibold">Work orders</h2><p className="text-xs text-slate-500">Work given to a crew or a contractor, with the agreed scope, amount and dates.</p></div>
        {canManage && open && <Button onClick={() => setCreating(true)}><Plus className="size-4" /> New work order</Button>}
      </div>
      {!data.length ? <p className="text-sm text-slate-500">No work orders yet.</p> : (
        <ul className="divide-y divide-slate-100">
          {data.map((w) => (
            <li key={w.id}>
              <Link to={`/ops/work-orders/${w.id}`} className="flex flex-wrap items-center gap-3 py-2.5 hover:bg-slate-50">
                <HardHat className="size-5 text-slate-400" />
                <div className="min-w-0 flex-1"><div className="font-medium">{w.code} · {w.title}</div><div className="text-xs text-slate-500">{assignee(w)} · due {shortDate(w.dueDate)}{w.amount != null && ` · ${rupees(w.amount)}`}</div></div>
                <Badge color={WO_STATUS[w.status].color}>{WO_STATUS[w.status].label}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && <WorkOrderModal projectId={projectId} onClose={() => setCreating(false)} onSaved={(id) => navigate(`/ops/work-orders/${id}`)} />}
    </Card>
  );
}

/** Create or change a work order. Without projectId, the project is picked first. */
function WorkOrderModal({ projectId, wo, onClose, onSaved }: { projectId?: string; wo?: WorkOrderDetail; onClose: () => void; onSaved?: (id: string) => void }) {
  const toast = useToast();
  const refresh = useWoRefresh();
  const { data: meta } = useOpsMeta();
  const [pid, setPid] = useState(projectId ?? wo?.projectId ?? '');
  const [search, setSearch] = useState('');
  const projects = useQuery({
    queryKey: ['wo-projects', search], enabled: !pid,
    queryFn: () => get<{ items: { id: string; code: string; name: string; city: string | null }[] }>(`/ops/projects?status=active&size=15${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ''}`),
  });
  const project = useQuery({ queryKey: ['project', pid], enabled: !!pid, queryFn: () => get<{ id: string; code: string; name: string; steps: { key: string; name: string; track: string }[] }>(`/ops/projects/${pid}`) });
  const contractors = useQuery({ queryKey: ['wo-contractors'], queryFn: () => get<{ name: string; phone: string | null }[]>('/ops/work-orders/contractors') });
  const [f, setF] = useState({
    title: wo?.title ?? 'Installation', scope: wo?.scope ?? '', stepKeys: wo?.stepKeys ?? [] as string[],
    assigneeType: wo?.assigneeType ?? 'staff' as 'staff' | 'contractor', assignedToId: wo?.assignedToId ?? '', contractorName: wo?.contractorName ?? '', contractorPhone: wo?.contractorPhone ?? '',
    amount: wo?.amount != null ? String(wo.amount) : '', startDate: wo?.startDate?.slice(0, 10) ?? '', dueDate: wo?.dueDate?.slice(0, 10) ?? '',
  });
  // A new installation work order starts with the installation step ticked.
  useEffect(() => {
    if (!wo && project.data && !f.stepKeys.length) {
      const inst = project.data.steps.find((s) => /install/i.test(s.name));
      if (inst) setF((x) => ({ ...x, stepKeys: [inst.key] }));
    }
  }, [project.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: f.title.trim(), scope: f.scope.trim() || null, stepKeys: f.stepKeys, assigneeType: f.assigneeType,
        assignedToId: f.assigneeType === 'staff' ? f.assignedToId || null : null,
        contractorName: f.assigneeType === 'contractor' ? f.contractorName.trim() || null : null,
        contractorPhone: f.assigneeType === 'contractor' ? f.contractorPhone.trim() || null : null,
        amount: f.amount.trim() ? Number(f.amount) : null, startDate: f.startDate || null, dueDate: f.dueDate || null,
      };
      return wo ? patch<WorkOrder>(`/ops/work-orders/${wo.id}`, body) : post<WorkOrder>('/ops/work-orders', { ...body, projectId: pid });
    },
    onSuccess: (w) => { refresh(); toast('ok', wo ? 'Work order saved' : `${w.code} drafted`); onClose(); onSaved?.(w.id); },
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  return (
    <Modal open wide title={wo ? `Edit ${wo.code}` : 'New work order'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!pid || f.title.trim().length < 3} loading={save.isPending} onClick={() => save.mutate()}>{wo ? 'Save' : 'Save draft'}</Button></>}>
      {!pid ? (
        <Field label="Project" group>
          <Input autoFocus placeholder="Search customer, project number or city" value={search} onChange={(e) => setSearch(e.target.value)} />
          <ul className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            {projects.data?.items.map((p) => (
              <li key={p.id}><button type="button" onClick={() => setPid(p.id)} className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50"><span className="font-medium">{p.name}</span> <span className="text-xs text-slate-500">{p.code}{p.city && ` · ${p.city}`}</span></button></li>
            ))}
            {projects.data && !projects.data.items.length && <li className="px-3 py-2 text-sm text-slate-500">No active project matches.</li>}
          </ul>
        </Field>
      ) : (
        <>
          <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span>Project: <span className="font-medium">{project.data ? `${project.data.code} · ${project.data.name}` : '…'}</span></span>
            {!projectId && !wo && <button type="button" className="text-brand-600 hover:underline" onClick={() => setPid('')}>Change</button>}
          </div>
          <Field label="Work"><Input value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Installation, Structure work, Wiring" /></Field>
          <Field label="Scope" hint="What is to be done, what we supply, what the contractor brings, standards to follow">
            <textarea rows={4} value={f.scope} onChange={(e) => set({ scope: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          </Field>
          {project.data && (
            <Field label="Project steps this covers" group>
              <CheckList columns={2} options={project.data.steps.filter((s) => s.track === 'work').map((s) => ({ id: s.key, label: s.name }))} value={f.stepKeys} onChange={(v) => set({ stepKeys: v })} />
            </Field>
          )}
          <Field label="Given to" group>
            <div className="mb-2 flex gap-2">
              {(['staff', 'contractor'] as const).map((t) => (
                <button key={t} type="button" aria-pressed={f.assigneeType === t} onClick={() => set({ assigneeType: t })}
                  className={cx('rounded-lg border px-3 py-1.5 text-sm', f.assigneeType === t ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-slate-300 text-slate-700 hover:bg-slate-50')}>
                  {t === 'staff' ? 'Our team' : 'Outside contractor'}
                </button>
              ))}
            </div>
            {f.assigneeType === 'staff' ? (
              <Select aria-label="Person" value={f.assignedToId} onChange={(e) => set({ assignedToId: e.target.value })}>
                <option value="">Decide later</option>
                {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.roles.length ? ` (${u.roles.join(', ')})` : ''}</option>)}
              </Select>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input aria-label="Contractor name" list="wo-contractors" placeholder="Contractor or firm name" value={f.contractorName}
                  onChange={(e) => { const c = contractors.data?.find((x) => x.name === e.target.value); set({ contractorName: e.target.value, ...(c && !f.contractorPhone && { contractorPhone: c.phone ?? '' }) }); }} />
                <datalist id="wo-contractors">{contractors.data?.map((c) => <option key={c.name} value={c.name} />)}</datalist>
                <Input aria-label="Contractor phone" inputMode="tel" placeholder="Phone" value={f.contractorPhone} onChange={(e) => set({ contractorPhone: e.target.value })} />
              </div>
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Agreed amount (₹)" hint={f.assigneeType === 'contractor' ? 'What the contractor is paid' : 'Optional'}><Input inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} /></Field>
            <Field label="Start"><Input type="date" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} /></Field>
            <Field label="Due"><Input type="date" value={f.dueDate} onChange={(e) => set({ dueDate: e.target.value })} /></Field>
          </div>
        </>
      )}
      <ErrorText error={save.error} />
    </Modal>
  );
}

/** One work order: details, the steps it covers, and the buttons to move it along. */
export function WorkOrderDetailPage() {
  const { id } = useParams();
  const toast = useToast();
  const refresh = useWoRefresh();
  const { data: w, isError } = useQuery({ queryKey: ['work-order', id], queryFn: () => get<WorkOrderDetail>(`/ops/work-orders/${id}`) });
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<'done' | 'cancel' | null>(null);
  const [note, setNote] = useState('');
  const act = useMutation({
    mutationFn: ({ action, note }: { action: string; note?: string }) => post(`/ops/work-orders/${id}/status`, { action, note }),
    onSuccess: (_r, v) => { refresh(); setAsking(null); setNote(''); toast('ok', { issue: 'Issued', start: 'Started', done: 'Marked done', cancel: 'Cancelled', reopen: 'Reopened' }[v.action] ?? 'Saved'); },
    onError: (e) => toast('err', e.message),
  });
  if (isError) return <Card className="mx-auto max-w-lg p-10 text-center text-slate-600">This work order doesn't exist or you can't see it. <Link className="text-brand-600 underline" to="/ops/work-orders">Back to work orders</Link></Card>;
  if (!w) return <Spinner />;
  const st = WO_STATUS[w.status];
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link to="/ops/work-orders" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Work orders</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-semibold">{w.code}</h1><Badge color={st.color}>{st.label}</Badge></div>
          <p className="mt-1 text-sm text-slate-500">{w.title} · <Link to={`/ops/projects/${w.project.id}`} className="underline hover:text-slate-800">{w.project.code} {w.project.name}</Link></p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`/print/work-orders/${w.id}`} target="_blank" rel="noreferrer"><Button variant="secondary"><Printer className="size-4" /> Print</Button></a>
          {w.can.edit && <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</Button>}
          {w.can.issue && <Button loading={act.isPending} onClick={() => act.mutate({ action: 'issue' })}>Issue</Button>}
          {w.can.start && <Button variant="secondary" loading={act.isPending} onClick={() => act.mutate({ action: 'start' })}>Start work</Button>}
          {w.can.done && <Button onClick={() => setAsking('done')}>Mark done</Button>}
          {w.can.reopen && <Button variant="secondary" loading={act.isPending} onClick={() => act.mutate({ action: 'reopen' })}>Reopen</Button>}
          {w.can.cancel && <Button variant="ghost" onClick={() => setAsking('cancel')}>Cancel</Button>}
        </div>
      </div>
      {w.status === 'DRAFT' && <Card className="border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">A draft. Issue it when the details are agreed; {w.assigneeType === 'staff' ? 'the person gets a notification' : 'print it for the contractor'}.</Card>}
      {w.status === 'CANCELLED' && <Card className="p-3 text-sm text-slate-600">Cancelled: {w.cancelReason}</Card>}

      <div className="grid gap-5 md:grid-cols-2">
        <Card className="space-y-2 p-5 text-sm">
          <h2 className="font-semibold">Work</h2>
          <Row label="Given to">{assignee(w)}{w.assigneeType === 'contractor' ? <span className="text-slate-500"> (contractor{w.contractorPhone && `, ${w.contractorPhone}`})</span> : w.assignedTo?.phone && <span className="text-slate-500"> ({w.assignedTo.phone})</span>}</Row>
          <Row label="Amount">{w.amount != null ? rupees(w.amount) : '—'}</Row>
          <Row label="Start">{shortDate(w.startDate, true)}</Row>
          <Row label="Due">{shortDate(w.dueDate, true)}</Row>
          {w.issuedAt && <Row label="Issued">{shortDate(w.issuedAt, true)}</Row>}
          {w.completedAt && <Row label="Completed">{shortDate(w.completedAt, true)}</Row>}
          {w.completionNote && <Row label="Completion note">{w.completionNote}</Row>}
          <Row label="Steps covered">{w.steps.length ? w.steps.map((s) => s.name + (s.status === 'DONE' ? ' ✓' : '')).join(', ') : '—'}</Row>
        </Card>
        <Card className="space-y-2 p-5 text-sm">
          <h2 className="font-semibold">Site</h2>
          <Row label="Customer">{w.project.name} · <a className="text-brand-600" href={`tel:${w.project.phone}`}>{w.project.phone}</a></Row>
          <Row label="Address">{[w.project.address, w.project.city, w.project.pincode].filter(Boolean).join(', ') || '—'}</Row>
          <Row label="System">{w.project.capacityKw ? `${w.project.capacityKw} kW` : '—'}{w.project.systemType ? ` ${w.project.systemType}` : ''}</Row>
          <Row label="Project manager">{w.project.manager?.name ?? '—'}</Row>
        </Card>
      </div>
      <Card className="p-5">
        <h2 className="mb-2 font-semibold">Scope</h2>
        <p className="whitespace-pre-wrap text-sm text-slate-700">{w.scope || 'No scope written yet.'}</p>
      </Card>

      {editing && <WorkOrderModal wo={w} onClose={() => setEditing(false)} />}
      {asking && (
        <Modal open title={asking === 'done' ? `Done: ${w.code}` : `Cancel ${w.code}`} onClose={() => setAsking(null)}
          footer={<><Button variant="secondary" onClick={() => setAsking(null)}>Back</Button><Button variant={asking === 'cancel' ? 'danger' : 'primary'} disabled={asking === 'cancel' && !note.trim()} loading={act.isPending} onClick={() => act.mutate({ action: asking, note: note.trim() || undefined })}>{asking === 'done' ? 'Mark done' : 'Cancel work order'}</Button></>}>
          <Field label={asking === 'done' ? 'Note (optional)' : 'Why is it cancelled?'}>
            <textarea rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          </Field>
          {asking === 'done' && <p className="text-sm text-slate-500">This doesn't tick the project's steps; mark those done on the project, with their QC checklists.</p>}
        </Modal>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="grid grid-cols-[120px_1fr] gap-3"><span className="text-slate-500">{label}</span><span>{children}</span></div>;
}

/** The work order on one A4 page, for printing or "Save as PDF". */
export function WorkOrderPrintPage() {
  const { id } = useParams();
  const { data: w, error } = useQuery({ queryKey: ['work-order', id], queryFn: () => get<WorkOrderDetail>(`/ops/work-orders/${id}`) });
  useEffect(() => { if (w) document.title = `${w.code} ${w.project.name}`; }, [w]);
  if (error) return <div className="p-10"><ErrorText error={error} /></div>;
  if (!w) return <Spinner />;
  const cell = 'border border-slate-300 px-3 py-2 align-top';
  return (
    <div className="min-h-screen bg-slate-100 py-8 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[800px] items-center justify-between print:hidden">
        <p className="text-sm text-slate-600">To save a PDF, click Print and choose “Save as PDF”.</p>
        <Button onClick={() => window.print()}><Printer className="size-4" /> Print</Button>
      </div>
      <div className="wo-doc mx-auto max-w-[800px] bg-white p-10 text-[13px] text-slate-900 shadow-lg print:shadow-none">
        <div className="flex items-start justify-between border-b-2 border-slate-800 pb-4">
          <div>
            <div className="text-xl font-bold">{w.company.name}</div>
            <div className="text-slate-600">{w.company.address}</div>
            <div className="text-slate-600">{[w.company.phone, w.company.email].filter(Boolean).join(' · ')}</div>
            {w.company.gstin && <div className="text-slate-600">GSTIN {w.company.gstin}</div>}
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold tracking-wide">WORK ORDER</div>
            <div className="font-mono text-base">{w.code}</div>
            <div className="text-slate-600">Date: {shortDate(w.issuedAt ?? w.createdAt, true)}</div>
          </div>
        </div>

        <table className="mt-5 w-full border-collapse">
          <tbody>
            <tr><td className={cell + ' w-1/2'}><div className="text-xs font-semibold uppercase text-slate-500">Issued to</div>
              <div className="font-semibold">{assignee(w)}</div>
              <div>{w.assigneeType === 'contractor' ? w.contractorPhone : w.assignedTo?.phone}</div>
            </td>
            <td className={cell}><div className="text-xs font-semibold uppercase text-slate-500">Site</div>
              <div className="font-semibold">{w.project.name} ({w.project.code})</div>
              <div>{[w.project.address, w.project.city, w.project.pincode].filter(Boolean).join(', ')}</div>
              <div>Customer phone: {w.project.phone}</div>
            </td></tr>
            <tr><td className={cell}><div className="text-xs font-semibold uppercase text-slate-500">Work</div><div className="font-semibold">{w.title}</div>
              {w.project.capacityKw && <div>System: {w.project.capacityKw} kW{w.project.systemType ? ` ${w.project.systemType}` : ''}</div>}</td>
            <td className={cell}><div className="text-xs font-semibold uppercase text-slate-500">Schedule</div>
              <div>Start: {shortDate(w.startDate, true)}</div><div>Complete by: {shortDate(w.dueDate, true)}</div>
              <div>Site contact: {w.project.manager?.name ?? '—'}</div></td></tr>
          </tbody>
        </table>

        <h3 className="mt-5 text-xs font-semibold uppercase text-slate-500">Scope of work</h3>
        <div className="mt-1 min-h-24 whitespace-pre-wrap rounded border border-slate-300 p-3">{w.scope || '—'}</div>
        {w.steps.length > 0 && <p className="mt-2">Covers: {w.steps.map((s) => s.name).join(', ')}.</p>}

        {w.amount != null && (
          <p className="mt-4 text-base"><span className="text-slate-600">Agreed amount:</span> <span className="font-semibold">{rupees(w.amount)}</span></p>
        )}

        <ol className="mt-5 list-decimal space-y-1 pl-5 text-slate-700">
          <li>Work to be done to the company's standards and the applicable safety rules. Use proper safety gear on the roof.</li>
          <li>Material given for this job stays the company's property; unused material is returned.</li>
          <li>The work is accepted only after the company's quality check.</li>
        </ol>

        <div className="mt-16 grid grid-cols-2 gap-10">
          <div className="border-t border-slate-400 pt-1 text-center text-slate-600">For {w.company.name}</div>
          <div className="border-t border-slate-400 pt-1 text-center text-slate-600">Accepted by {assignee(w)}</div>
        </div>
      </div>
      <style>{'@page { size: A4; margin: 12mm; } @media print { .wo-doc { padding: 0 !important; max-width: none !important; } }'}</style>
    </div>
  );
}
