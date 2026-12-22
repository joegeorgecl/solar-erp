import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, FolderPlus, Search } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx } from '../../components/ui';
import { get, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { downloadCsv, PROJECT_STATUS, rupees, shortDate, todayKey, TRACK_LABEL, useOpsMeta, type ProjectRow } from '../../lib/ops';

type Tab = 'active' | 'delayed' | 'on_hold' | 'completed' | 'cancelled' | 'all';
const TABS: [Tab, string][] = [['active', 'Active'], ['delayed', 'Delayed'], ['on_hold', 'On hold'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['all', 'All']];
interface List { items: ProjectRow[]; total: number; page: number; pageSize: number; counts: Record<Tab, number> }

export default function ProjectsPage() {
  const can = useCan();
  const { data: meta } = useOpsMeta();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('status') as Tab) || 'active';
  const [q, setQ] = useState('');
  const [region, setRegion] = useState('');
  const [manager, setManager] = useState('');
  const [step, setStep] = useState(params.get('step') ?? '');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  const qs = new URLSearchParams({ status: tab, page: String(page), ...(q.trim() && { q: q.trim() }), ...(region && { regionId: region }), ...(manager && { managerId: manager }), ...(step && { step }) });
  const list = useQuery({ queryKey: ['projects', qs.toString()], queryFn: () => get<List>(`/ops/projects?${qs}`), placeholderData: (p) => p });
  useEffect(() => setPage(1), [tab, q, region, manager, step]);

  const exportCsv = async () => {
    const all = await get<List>(`/ops/projects?${new URLSearchParams({ ...Object.fromEntries(qs), page: '1', size: '1000' })}`);
    downloadCsv(`projects-${tab}-${todayKey()}.csv`,
      ['Code', 'Customer', 'Phone', 'City', 'Region', 'Manager', 'Status', 'kW', 'Value', 'Paid', 'Steps done', 'Late steps', 'Work at', 'Docs at', 'Started', 'Target'],
      all.items.map((p) => [p.code, p.name, p.phone, p.city, p.region?.name, p.manager?.name, PROJECT_STATUS[p.status].label, p.capacityKw, p.value, p.paid, `${p.progress.done}/${p.progress.total}`, p.late, p.current.work, p.current.docs, p.startDate.slice(0, 10), p.targetDate?.slice(0, 10)]));
  };

  return (
    <div>
      <PageHeader title="Projects" subtitle="Every won order, from material list to subsidy."
        actions={<>
          <Button variant="secondary" onClick={exportCsv}><Download className="size-4" /> Export</Button>
          {can('projects.manage') && <Button onClick={() => setCreating(true)}><FolderPlus className="size-4" /> New project</Button>}
        </>} />

      <div className="mb-3 flex flex-wrap gap-2">
        {TABS.map(([k, l]) => (
          <button key={k} onClick={() => setParams(k === 'active' ? {} : { status: k })}
            className={cx('rounded-full px-3 py-1.5 text-sm', tab === k ? (k === 'delayed' ? 'bg-red-600 text-white' : 'bg-brand-600 text-white') : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50')}>
            {l} <span className={cx('ml-1 text-xs', tab === k ? 'text-white/70' : 'text-slate-400')}>{list.data?.counts[k] ?? ''}</span>
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input className="pl-9" placeholder="Customer, code, phone, city" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="w-44"><Select aria-label="Region" value={region} onChange={(e) => setRegion(e.target.value)}><option value="">All regions</option>{meta?.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></div>
        <div className="w-44"><Select aria-label="Project manager" value={manager} onChange={(e) => setManager(e.target.value)}><option value="">Any manager</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></div>
        <div className="w-60"><Select aria-label="Waiting at step" value={step} onChange={(e) => setStep(e.target.value)}><option value="">Waiting at any step</option>{meta?.steps.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</Select></div>
      </div>

      {list.isLoading || !list.data ? <Spinner /> : (
        <>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>{['Project', 'Manager', 'Progress', `Now at (${TRACK_LABEL.work})`, `Now at (${TRACK_LABEL.docs})`, 'Value / paid', 'Target'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.items.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link to={`/ops/projects/${p.id}`} className="font-medium text-slate-900 hover:text-brand-700">{p.name}</Link>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <span className="font-mono">{p.code}</span>{p.city && <>· {p.city}</>}{p.capacityKw ? <>· {p.capacityKw} kW</> : null}
                        {p.status !== 'ACTIVE' && <Badge color={PROJECT_STATUS[p.status].color}>{PROJECT_STATUS[p.status].label}</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{p.manager?.name ?? <span className="text-amber-700">Not set</span>}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${(p.progress.done / Math.max(1, p.progress.total)) * 100}%` }} /></div>
                        <span className="text-xs tabular-nums text-slate-500">{p.progress.done}/{p.progress.total}</span>
                      </div>
                      {p.late > 0 && <div className="mt-0.5 flex items-center gap-1 text-xs text-red-600"><AlertTriangle className="size-3" /> {p.late} late</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{p.current.work ?? <span className="text-slate-400">—</span>}</td>
                    <td className="px-4 py-3 text-slate-700">{p.current.docs ?? <span className="text-slate-400">—</span>}</td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                      <div>{rupees(p.value)}</div>
                      <div className="text-xs text-slate-500">{p.value ? Math.round((p.paid / p.value) * 100) : 0}% paid</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{shortDate(p.targetDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!list.data.items.length && <p className="p-12 text-center text-sm text-slate-500">No projects here. Projects are made when an order is won{can('projects.manage') ? ', or with New project' : ''}.</p>}
          </Card>
          {list.data.total > list.data.pageSize && (
            <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
              <span>{list.data.total} projects</span>
              <div className="flex gap-2">
                <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
                <Button variant="secondary" disabled={page * list.data.pageSize >= list.data.total} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            </div>
          )}
        </>
      )}
      {creating && <NewProjectModal onClose={() => setCreating(false)} />}
    </div>
  );
}

type Draft = {
  leadId?: string | null; name: string; phone: string; email?: string | null; address?: string | null; city?: string | null; pincode?: string | null;
  regionId?: string | null; segment?: string | null; systemType?: string | null; capacityKw?: number | string | null; value: number | string;
};

/** New project, blank or from a won lead (leadId). */
export function NewProjectModal({ leadId, onClose }: { leadId?: string; onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data: meta } = useOpsMeta();
  const fromLead = useQuery({
    queryKey: ['project-from-lead', leadId],
    queryFn: () => get<{ existing: { id: string; code: string } | null; draft: Draft }>(`/ops/projects-from-lead/${leadId}`),
    enabled: !!leadId,
  });
  const [f, setF] = useState<Draft & { templateId: string; managerId: string; financing: string; loanBank: string; startDate: string; notes: string } | null>(null);
  useEffect(() => {
    if (f || !meta || (leadId && !fromLead.data)) return;
    const d = fromLead.data?.draft ?? { name: '', phone: '', value: '' };
    setF({ ...d, capacityKw: d.capacityKw ?? '', value: d.value ?? '', templateId: meta.templates.find((t) => t.isDefault)?.id ?? meta.templates[0]?.id ?? '', managerId: '', financing: 'cash', loanBank: '', startDate: todayKey(), notes: '' });
  }, [meta, fromLead.data, leadId, f]);

  const save = useMutation({
    mutationFn: () => post<{ id: string }>('/ops/projects', {
      leadId: leadId ?? null, templateId: f!.templateId || null, name: f!.name, phone: f!.phone, email: f!.email || null, address: f!.address || null, city: f!.city || null,
      pincode: f!.pincode || null, regionId: f!.regionId || null, segment: f!.segment || null, systemType: f!.systemType || null,
      capacityKw: f!.capacityKw === '' || f!.capacityKw == null ? null : Number(f!.capacityKw), value: Number(f!.value) || 0,
      financing: f!.financing, loanBank: f!.financing === 'loan' ? f!.loanBank || null : null, managerId: f!.managerId || null, startDate: f!.startDate, notes: f!.notes || null,
    }),
    onSuccess: (p) => { qc.invalidateQueries({ queryKey: ['projects'] }); qc.invalidateQueries({ queryKey: ['lead'] }); nav(`/ops/projects/${p.id}`); },
  });
  const existing = fromLead.data?.existing;
  const set = (k: string, v: string) => setF({ ...f!, [k]: v });

  return (
    <Modal open wide title={leadId ? 'Start the project for this order' : 'New project'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button>{!existing && <Button disabled={!f || !f.name.trim() || f.phone.trim().length < 5} loading={save.isPending} onClick={() => save.mutate()}>Create project</Button>}</>}>
      {existing ? (
        <p className="text-sm">This order already has project <Link className="font-medium text-brand-700 underline" to={`/ops/projects/${existing.id}`}>{existing.code}</Link>.</p>
      ) : !f || !meta ? <Spinner /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2"><Field label="Customer *"><Input autoFocus value={f.name} onChange={(e) => set('name', e.target.value)} /></Field></div>
            <Field label="Phone *"><Input value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
            <div className="sm:col-span-2"><Field label="Site address"><Input value={f.address ?? ''} onChange={(e) => set('address', e.target.value)} /></Field></div>
            <Field label="City"><Input value={f.city ?? ''} onChange={(e) => set('city', e.target.value)} /></Field>
            <Field label="Region"><Select value={f.regionId ?? ''} onChange={(e) => set('regionId', e.target.value)}><option value="">None</option>{meta.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
            <Field label="Segment"><Input list="seg" value={f.segment ?? ''} onChange={(e) => set('segment', e.target.value)} /><datalist id="seg"><option value="Residential" /><option value="Commercial" /><option value="Industrial" /></datalist></Field>
            <Field label="System type"><Input list="stype" value={f.systemType ?? ''} onChange={(e) => set('systemType', e.target.value)} /><datalist id="stype"><option value="On-grid" /><option value="Off-grid" /><option value="Hybrid" /></datalist></Field>
            <Field label="Capacity (kW)"><Input type="number" min={0} step="0.01" value={f.capacityKw ?? ''} onChange={(e) => set('capacityKw', e.target.value)} /></Field>
            <Field label="Contract value incl. GST (₹)"><Input type="number" min={0} value={f.value} onChange={(e) => set('value', e.target.value)} /></Field>
            <Field label="Payment"><Select value={f.financing} onChange={(e) => set('financing', e.target.value)}><option value="cash">Customer pays</option><option value="loan">Bank loan</option></Select></Field>
            {f.financing === 'loan' && <Field label="Loan bank"><Input value={f.loanBank} onChange={(e) => set('loanBank', e.target.value)} /></Field>}
            <Field label="Workflow"><Select value={f.templateId} onChange={(e) => set('templateId', e.target.value)}>{meta.templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? ' (default)' : ''}</option>)}</Select></Field>
            <Field label="Project manager"><Select value={f.managerId} onChange={(e) => set('managerId', e.target.value)}><option value="">Decide later</option>{meta.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.roles.length ? ` · ${u.roles.join(', ')}` : ''}</option>)}</Select></Field>
            <Field label="Start date" hint="Step due dates count from here."><Input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
          </div>
          <Field label="Notes"><Input value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </>
      )}
      <ErrorText error={save.error ?? fromLead.error} />
    </Modal>
  );
}
