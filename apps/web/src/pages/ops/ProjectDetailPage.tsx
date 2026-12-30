import { useRef, useState } from 'react';
import { FormsPanel } from '../../components/forms';
import { ProjectWorkOrders } from './WorkOrders';
import { fromLocalInput, type Task } from '../../lib/sales';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowLeft, Camera, Check, ClipboardCheck, CheckCircle2, Circle, CircleSlash, FileText, Lock, MapPin, MessageSquarePlus, Paperclip, Pause, Pencil, Phone, Play, Plus, RotateCcw, Trash2, Share2, X, XCircle,
} from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Select, Spinner, cx, fmtDate, useToast } from '../../components/ui';
import { Photo } from '../../components/field';
import { del, get, patch, post } from '../../lib/api';
import { useCan, useMe } from '../../lib/auth';
import MaterialsTab from '../inv/MaterialsTab';
import ServiceTab from '../amc/ServiceTab';
import { openFile, shrinkPhoto, uploadDocument } from '../../lib/field';
import { siteMapUrl } from '../../components/location';
import {
  dateInput, INDIAN_STATES, INSTALLATION_TYPES, KERALA_DISTRICTS, LOAN_STATUS, PAY_MODES, PROJECT_STATUS, ROOF_TYPES, rupees, shortDate, todayKey, TRACK_LABEL, useOpsMeta, yesNo,
  type Issue, type Payment, type Project, type Step, type Track,
} from '../../lib/ops';

type Tab = 'progress' | 'overview' | 'materials' | 'work' | 'tasks' | 'service' | 'payments' | 'issues' | 'documents' | 'history';

/** Photos for steps and issues: shrunk in the browser, stored as project files. */
export async function uploadProjectPhoto(file: File) {
  const data = await shrinkPhoto(file);
  return (await post<{ key: string }>('/files', { kind: 'project', data })).key;
}

export function useProjectRefresh(id?: string) {
  const qc = useQueryClient();
  return () => {
    ['projects', 'my-jobs', 'ops-dashboard', 'planner', 'payments', 'claims'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    if (id) qc.invalidateQueries({ queryKey: ['project', id] });
  };
}

export default function ProjectDetailPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'progress';
  const toast = useToast();
  const refresh = useProjectRefresh(id);
  const { data: me } = useMe();
  const can = useCan();
  const invOn = !!me?.modules?.includes('inventory') && can('inventory.view', 'boq.manage', 'dispatch.manage');
  const amcOn = !!me?.modules?.includes('amc') && can('amc.view', 'amc.manage', 'tickets.raise');
  const { data: p, isError } = useQuery({ queryKey: ['project', id], queryFn: () => get<Project>(`/ops/projects/${id}`) });
  const [dialog, setDialog] = useState<'edit' | 'hold' | 'cancel' | 'issue' | null>(null);

  const resume = useMutation({
    mutationFn: () => post(`/ops/projects/${id}/status`, { action: 'resume' }),
    onSuccess: () => { refresh(); toast('ok', 'Project resumed'); },
    onError: (e) => toast('err', e.message),
  });

  if (isError) return <Card className="mx-auto max-w-lg p-10 text-center text-slate-600">This project doesn't exist or you can't see it. <Link className="text-brand-600 underline" to="/ops/projects">Back to projects</Link></Card>;
  if (!p) return <Spinner />;
  const st = PROJECT_STATUS[p.status];
  const done = p.steps.filter((s) => s.status !== 'PENDING').length;
  const openIssues = p.issues.filter((i) => i.status === 'OPEN').length;
  const pendingPay = p.payments.filter((x) => x.status === 'PENDING').length;
  const TABS: [Tab, string, number?][] = [['progress', 'Progress'], ['overview', 'Overview'], ...(invOn ? [['materials', 'Materials'] as [Tab, string]] : []), ['work', 'Work orders'], ['tasks', 'Tasks'], ['payments', 'Payments', pendingPay], ['issues', 'Issues', openIssues], ['documents', 'Documents'], ...(amcOn ? [['service', 'Service'] as [Tab, string]] : []), ['history', 'History']];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <Link to="/ops/projects" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Projects</Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-slate-900">{p.name}</h1>
            <Badge color={st.color}>{st.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            <span className="font-mono">{p.code}</span>
            {p.capacityKw ? ` · ${p.capacityKw} kW` : ''}{p.systemType ? ` ${p.systemType}` : ''}{p.city ? ` · ${p.city}` : ''}
            {p.lead && <> · from <Link to={`/sales/leads/${p.lead.id}`} className="underline hover:text-slate-800">{p.lead.code}</Link></>}
            {' · '}started {shortDate(p.startDate, true)}
          </p>
          {p.status === 'ON_HOLD' && <p className="mt-1 text-sm text-amber-800">On hold: {p.holdReason}</p>}
          {p.status === 'CANCELLED' && <p className="mt-1 text-sm text-slate-600">Cancelled: {p.cancelReason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`tel:${p.phone}`}><Button variant="secondary"><Phone className="size-4" /> Call</Button></a>
          {siteMapUrl(p) && <a href={siteMapUrl(p)!} target="_blank" rel="noreferrer"><Button variant="secondary"><MapPin className="size-4" /> Map</Button></a>}
          {siteMapUrl(p) && <a href={`https://wa.me/?text=${encodeURIComponent(`${p.name} (${p.code})\nPhone: ${p.phone}${p.address ? `\nAddress: ${[p.address, p.city].filter(Boolean).join(', ')}` : ''}\nLocation: ${siteMapUrl(p)}`)}`} target="_blank" rel="noreferrer"><Button variant="secondary"><Share2 className="size-4" /> Share location</Button></a>}
          {p.status !== 'CANCELLED' && <Button variant="secondary" onClick={() => setDialog('issue')}><AlertTriangle className="size-4" /> Flag issue</Button>}
          {p.can.manage && (
            <>
              <Button variant="secondary" onClick={() => setDialog('edit')}><Pencil className="size-4" /> Edit</Button>
              {p.status === 'ACTIVE' && <Button variant="secondary" onClick={() => setDialog('hold')}><Pause className="size-4" /> Hold</Button>}
              {p.status === 'ON_HOLD' && <Button variant="secondary" loading={resume.isPending} onClick={() => resume.mutate()}><Play className="size-4" /> Resume</Button>}
              {(p.status === 'ACTIVE' || p.status === 'ON_HOLD') && <Button variant="danger" title="Cancel project" onClick={() => setDialog('cancel')}><XCircle className="size-4" /></Button>}
            </>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Mini label="Steps done" value={`${done} of ${p.steps.length}`} bar={done / Math.max(1, p.steps.length)} />
        <Mini label="Late steps" value={String(p.steps.filter((s) => s.late).length)} warn={p.steps.some((s) => s.late)} />
        <Mini label="Paid" value={`${rupees(p.finance.paid)} of ${rupees(p.finance.value)}`} bar={p.finance.value ? p.finance.paid / p.finance.value : 0} />
        <Mini label="Project manager" value={p.manager?.name ?? 'Not set'} warn={!p.manager} />
      </div>

      <div className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
        {TABS.map(([k, l, n]) => (
          <button key={k} onClick={() => setParams(k === 'progress' ? {} : { tab: k })} className={cx('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
            {l}{!!n && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{n}</span>}
          </button>
        ))}
      </div>

      {tab === 'progress' && <Progress p={p} />}
      {tab === 'overview' && <Overview p={p} />}
      {tab === 'materials' && invOn && <MaterialsTab projectId={p.id} />}
      {tab === 'service' && amcOn && <ServiceTab project={p} />}
      {tab === 'work' && <ProjectWorkOrders projectId={p.id} canManage={p.can.manage} open={p.status === 'ACTIVE' || p.status === 'ON_HOLD'} />}
      {tab === 'tasks' && <ProjectTasks p={p} />}
      {tab === 'payments' && <Payments p={p} />}
      {tab === 'issues' && <Issues p={p} onRaise={() => setDialog('issue')} />}
      {tab === 'documents' && <Documents p={p} />}
      {tab === 'history' && <History p={p} />}

      {dialog === 'edit' && <EditProject p={p} onClose={() => setDialog(null)} />}
      {(dialog === 'hold' || dialog === 'cancel') && <StatusModal p={p} action={dialog} onClose={() => setDialog(null)} />}
      {dialog === 'issue' && <IssueModal p={p} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Mini({ label, value, bar, warn }: { label: string; value: string; bar?: number; warn?: boolean }) {
  return (
    <Card className="p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cx('mt-0.5 truncate font-semibold tabular-nums', warn && 'text-red-600')}>{value}</div>
      {bar != null && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, bar * 100)}%` }} /></div>}
    </Card>
  );
}

// ── Progress: the two tracks side by side ──

function Progress({ p }: { p: Project }) {
  const [doing, setDoing] = useState<Step | null>(null);
  const [editing, setEditing] = useState<Step | null>(null);
  const [skipping, setSkipping] = useState<Step | null>(null);
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const undo = useMutation({
    mutationFn: (s: Step) => post(`/ops/projects/${p.id}/steps/${s.id}/undo`),
    onSuccess: () => { refresh(); toast('ok', 'Step reopened'); },
    onError: (e) => toast('err', e.message),
  });
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-2">
        {(['work', 'docs'] as Track[]).map((tr) => (
          <div key={tr}>
            <h2 className="mb-2 text-sm font-semibold text-slate-700">{TRACK_LABEL[tr]}</h2>
            <ol className="space-y-2">
              {p.steps.filter((s) => s.track === tr).map((s) => (
                <StepCard key={s.id} s={s} p={p} onDo={() => setDoing(s)} onEdit={() => setEditing(s)} onSkip={() => setSkipping(s)} onUndo={() => confirm(`Reopen "${s.name}"?`) && undo.mutate(s)} />
              ))}
            </ol>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">A step opens once the steps it waits on are done. Payment steps are ticked by themselves when the payment plan is paid up to that stage.</p>
      {doing && <StepDoneModal projectId={p.id} step={doing} onClose={() => setDoing(null)} />}
      {editing && <StepEditModal p={p} step={editing} onClose={() => setEditing(null)} />}
      {skipping && <SkipModal p={p} step={skipping} onClose={() => setSkipping(null)} />}
    </>
  );
}

function StepCard({ s, p, onDo, onEdit, onSkip, onUndo }: { s: Step; p: Project; onDo: () => void; onEdit: () => void; onSkip: () => void; onUndo: () => void }) {
  const manage = p.can.manage && p.status !== 'CANCELLED';
  const [checking, setChecking] = useState(false);
  const qc = s.checklists;
  const showQc = qc.total > 0 || qc.started > 0;
  const Icon = s.status === 'DONE' ? CheckCircle2 : s.status === 'SKIPPED' ? CircleSlash : s.locked ? Lock : Circle;
  return (
    <li className={cx('rounded-xl border bg-white p-3', s.status !== 'PENDING' ? 'border-slate-200 bg-slate-50/60' : s.late ? 'border-red-200' : s.locked ? 'border-slate-200' : 'border-brand-200')}>
      <div className="flex items-start gap-3">
        <Icon className={cx('mt-0.5 size-5 shrink-0', s.status === 'DONE' ? 'text-emerald-600' : s.status === 'SKIPPED' ? 'text-slate-400' : s.locked ? 'text-slate-300' : s.late ? 'text-red-500' : 'text-brand-500')} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cx('font-medium', s.status !== 'PENDING' && 'text-slate-600', s.status === 'SKIPPED' && 'line-through')}>{s.name}</span>
            {s.paymentKey && <Badge color="gray">payment</Badge>}
            {s.late && <Badge color="red">late</Badge>}
            {showQc && (
              <button onClick={() => setChecking(true)} className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                qc.filled >= qc.total && qc.total > 0 ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' : qc.required && s.status === 'PENDING' ? 'bg-amber-50 text-amber-800 ring-amber-600/20' : 'bg-slate-100 text-slate-700 ring-slate-300')}>
                <ClipboardCheck className="size-3.5" /> QC {qc.filled}/{qc.total}
              </button>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
            {s.status === 'PENDING' ? (
              <>
                <span>{s.owner ? s.owner.name : <span className="text-amber-700">Not given to anyone</span>}</span>
                <span className={cx(s.late && 'font-medium text-red-600')}>due {shortDate(s.dueDate)}</span>
                {s.plannedFor && <span>planned {shortDate(s.plannedFor)}</span>}
              </>
            ) : (
              <span>{s.status === 'DONE' ? 'Done' : 'Skipped'} {s.doneAt && fmtDate(s.doneAt)}{s.doneBy && ` by ${s.doneBy.name}`}</span>
            )}
          </div>
          {s.status === 'PENDING' && s.locked && s.waitingOn.length > 0 && <div className="mt-1 text-xs text-slate-500">Waiting on: {s.waitingOn.join(', ')}</div>}
          {s.note && <div className="mt-1 text-sm text-slate-700">{s.note}</div>}
          {s.photos.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{s.photos.map((k) => <Photo key={k} k={k} />)}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {s.canDo && <Button onClick={onDo}><Check className="size-4" /> Done</Button>}
          {manage && s.status === 'PENDING' && <button title="Change who, due or planned date" onClick={onEdit} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Pencil className="size-4" /></button>}
          {manage && s.status === 'PENDING' && p.status === 'ACTIVE' && <button title="Skip this step" onClick={onSkip} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><CircleSlash className="size-4" /></button>}
          {checking && (
            <Modal open wide title={`QC checklists: ${s.name}`} onClose={() => setChecking(false)} footer={<Button variant="secondary" onClick={() => setChecking(false)}>Close</Button>}>
              <FormsPanel base={`/ops/projects/${p.id}/steps/${s.id}`} emptyText="No checklist is set up for this step." />
            </Modal>
          )}
          {manage && s.status !== 'PENDING' && <button title="Reopen this step" onClick={onUndo} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><RotateCcw className="size-4" /></button>}
        </div>
      </div>
    </li>
  );
}

/** Mark a step done with a note and photos. Also used from My day. */
export function StepDoneModal({ projectId, step, onClose }: { projectId: string; step: { id: string; name: string }; onClose: () => void }) {
  const toast = useToast();
  const refresh = useProjectRefresh(projectId);
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const save = useMutation({
    mutationFn: () => post(`/ops/projects/${projectId}/steps/${step.id}/done`, { note: note.trim() || undefined, photos }),
    onSuccess: () => { refresh(); toast('ok', `${step.name}: done`); onClose(); },
  });
  const add = async (files: FileList | null) => {
    for (const f of Array.from(files ?? []).slice(0, 10 - photos.length)) {
      setBusy((n) => n + 1);
      try { const k = await uploadProjectPhoto(f); setPhotos((p) => [...p, k]); } catch (e) { toast('err', (e as Error).message); } finally { setBusy((n) => n - 1); }
    }
  };
  return (
    <Modal open title={`Done: ${step.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={busy > 0} onClick={() => save.mutate()}>Mark done</Button></>}>
      <FormsPanel base={`/ops/projects/${projectId}/steps/${step.id}`} title="QC checklists" />
      <Field label="Note (optional)"><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" placeholder="What was done, serial numbers, anything to remember" /></Field>
      <div>
        <div className="mb-1.5 text-sm font-medium text-slate-700">Photos</div>
        <div className="flex flex-wrap gap-2">
          {photos.map((k) => <Photo key={k} k={k} onRemove={() => setPhotos(photos.filter((x) => x !== k))} />)}
          {photos.length < 10 && (
            <button onClick={() => file.current?.click()} className="grid size-20 place-items-center rounded-lg border-2 border-dashed border-slate-300 text-slate-400 hover:border-brand-400 hover:text-brand-600">
              {busy ? <span className="text-xs">Uploading…</span> : <Camera className="size-6" />}
            </button>
          )}
        </div>
        <input ref={file} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function StepEditModal({ p, step, onClose }: { p: Project; step: Step; onClose: () => void }) {
  const { data: meta } = useOpsMeta();
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const [f, setF] = useState({ ownerId: step.ownerId ?? '', dueDate: dateInput(step.dueDate), plannedFor: dateInput(step.plannedFor) });
  const save = useMutation({
    mutationFn: () => patch(`/ops/projects/${p.id}/steps/${step.id}`, { ownerId: f.ownerId || null, dueDate: f.dueDate || null, plannedFor: f.plannedFor || null }),
    onSuccess: () => { refresh(); toast('ok', 'Step updated'); onClose(); },
  });
  return (
    <Modal open title={step.name} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Given to"><Select value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}><option value="">Nobody yet</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.roles.length ? ` · ${u.roles.join(', ')}` : ''}</option>)}</Select></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Due date"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="Planned for" hint="The day someone goes. Shows on their My day."><Input type="date" value={f.plannedFor} min={todayKey()} onChange={(e) => setF({ ...f, plannedFor: e.target.value })} /></Field>
      </div>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function SkipModal({ p, step, onClose }: { p: Project; step: Step; onClose: () => void }) {
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => post(`/ops/projects/${p.id}/steps/${step.id}/skip`, { reason: reason.trim() }),
    onSuccess: () => { refresh(); toast('ok', 'Step skipped'); onClose(); },
  });
  return (
    <Modal open title={`Skip: ${step.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={reason.trim().length < 3} onClick={() => save.mutate()}>Skip step</Button></>}>
      <p className="text-sm text-slate-600">Use this when the step does not apply to this project. Steps waiting on it open up.</p>
      <Field label="Why?"><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. No subsidy for commercial projects" /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

// ── Overview ──

function Overview({ p }: { p: Project }) {
  const [locking, setLocking] = useState(false);
  const kv = (rows: [string, string | null | undefined | false][]) => rows.filter(([, v]) => v !== false) as [string, string | null | undefined][];
  const customer = kv([
    ['Phone', p.phone], ['Email', p.email], ['Site address', [p.address, p.city, p.pincode].filter(Boolean).join(', ')],
    ['District', p.district], ['State', p.state], ['Region', p.region?.name],
    ['Service updates', p.serviceUpdates == null ? 'Not asked' : p.serviceUpdates ? 'Wants them' : 'Said no'],
    ['Payment reminders', p.paymentReminders == null ? 'Not asked' : p.paymentReminders ? 'Wants them' : 'Said no'],
  ]);
  const site = kv([
    ['System', [p.capacityKw ? `${p.capacityKw} kW` : null, p.systemType].filter(Boolean).join(' ')], ['Panel capacity (DC)', p.panelCapacityKw ? `${p.panelCapacityKw} kWp` : null],
    ['Segment', p.segment], ['Installation', p.installationType], ['Roof', p.roofType], ['Floors', p.floors == null ? null : String(p.floors)],
    ['Shadow-free area', p.shadowFreeArea == null ? null : `${p.shadowFreeArea.toLocaleString('en-IN')} sq ft`], ['Underground cable', yesNo(p.ugCable)],
    ['Warehouse', null],
  ]).filter(([k]) => k !== 'Warehouse');
  const closure = kv([
    ['Consumer number', p.consumerNumber], ['Phone registered with KSEB', p.ksebPhone], ['Aadhaar', p.aadhaarNumber && fmtAadhaar(p.aadhaarNumber)],
    ['Ownership change', yesNo(p.ownershipChange)], ['Name change', yesNo(p.nameChange)], ['Connected load change', yesNo(p.loadChange)],
  ]);
  const plan = kv([['Workflow', p.template?.name], ['Started', shortDate(p.startDate, true)], ['Target date', shortDate(p.targetDate, true)], ['Completed', p.completedAt ? fmtDate(p.completedAt) : null]]);
  const Dl = ({ title, rows, action }: { title: string; rows: [string, string | null | undefined][]; action?: React.ReactNode }) => (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">{title}</h2>{action}</div>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {rows.map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="break-words">{v || '—'}</dd></div>)}
      </dl>
    </Card>
  );
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <Dl title="Customer" rows={customer} />
        <Dl title="Site and system" rows={site} action={p.locationLink && <a href={p.locationLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline"><MapPin className="size-3.5" /> Location link</a>} />
        <Dl title="Order closure (KSEB)" rows={closure} />
        <Dl title="Plan" rows={plan} />
        {p.notes && <Card className="p-5 text-sm text-slate-700"><h2 className="mb-2 text-sm font-semibold">Notes</h2>{p.notes}</Card>}
      </div>
      <Card className="h-fit p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Money</h2>
          {p.financialLock
            ? <Badge color="gray"><Lock className="mr-1 inline size-3" />Locked</Badge>
            : p.can.lock && <button onClick={() => setLocking(true)} className="text-xs text-brand-700 hover:underline">Lock</button>}
        </div>
        {p.financialLock && (
          <p className="mb-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
            Accounts locked the contract value{p.financialLockedAt ? ` on ${fmtDate(p.financialLockedAt)}` : ''}. It can't be changed until they unlock it.
            {p.can.lock && <> <button onClick={() => setLocking(true)} className="text-brand-700 underline">Unlock</button></>}
          </p>
        )}
        <dl className="space-y-1.5 text-sm tabular-nums">
          <div className="flex justify-between"><dt className="text-slate-500">Contract value</dt><dd className="font-medium">{rupees(p.finance.value)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Paid (confirmed)</dt><dd className="text-emerald-700">{rupees(p.finance.paid)}</dd></div>
          {p.finance.pendingConfirm !== 0 && <div className="flex justify-between"><dt className="text-slate-500">Waiting for accounts</dt><dd className="text-amber-700">{rupees(p.finance.pendingConfirm)}</dd></div>}
          <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="text-slate-500">Balance</dt><dd className="font-semibold">{rupees(p.finance.balance)}</dd></div>
        </dl>
        <div className="mt-4 border-t border-slate-100 pt-3 text-sm">
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">How the customer pays</div>
          {p.financing === 'loan' ? (
            <dl className="space-y-1">
              <div className="flex justify-between"><dt className="text-slate-500">Bank loan</dt><dd>{p.loanBank || '—'}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Loan amount</dt><dd className="tabular-nums">{p.loanAmount != null ? rupees(p.loanAmount) : '—'}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Loan status</dt><dd>{p.loanStatus ? LOAN_STATUS[p.loanStatus] : '—'}</dd></div>
              {p.loanDisbursedOn && <div className="flex justify-between"><dt className="text-slate-500">Disbursed on</dt><dd>{shortDate(p.loanDisbursedOn, true)}</dd></div>}
            </dl>
          ) : <p>Pays from own money</p>}
        </div>
        <PlanTable p={p} />
      </Card>
      {locking && <LockModal p={p} onClose={() => setLocking(false)} />}
    </div>
  );
}

const fmtAadhaar = (a: string) => (/^\d{12}$/.test(a) ? a.replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3') : a);

function LockModal({ p, onClose }: { p: Project; onClose: () => void }) {
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const [reason, setReason] = useState('');
  const unlocking = p.financialLock;
  const save = useMutation({
    mutationFn: () => post(`/ops/projects/${p.id}/financial-lock`, { locked: !unlocking, reason: reason.trim() || undefined }),
    onSuccess: () => { refresh(); toast('ok', unlocking ? 'Money unlocked' : 'Money locked'); onClose(); },
  });
  return (
    <Modal open title={unlocking ? 'Unlock the money' : 'Lock the money'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={unlocking && reason.trim().length < 3} onClick={() => save.mutate()}>{unlocking ? 'Unlock' : 'Lock'}</Button></>}>
      <p className="text-sm text-slate-600">
        {unlocking
          ? 'The contract value can be changed again once unlocked. Say why, for the project history.'
          : `The contract value (${rupees(p.finance.value)}) is frozen once locked, so payment stages stop moving. Only accounts can unlock it.`}
      </p>
      {unlocking && <Field label="Why?"><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer added a battery, value goes up" /></Field>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

function PlanTable({ p }: { p: Project }) {
  if (!p.finance.stages.length) return null;
  return (
    <div className="mt-4">
      <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">Payment plan</div>
      <ul className="space-y-1 text-sm">
        {p.finance.stages.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            {s.paid ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Circle className="size-4 text-slate-300" />}
            <span className="flex-1">{s.label} <span className="text-slate-400">({s.pct}%)</span></span>
            <span className="tabular-nums">{rupees(s.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type YN = '' | 'yes' | 'no';
const toYN = (v: boolean | null): YN => (v == null ? '' : v ? 'yes' : 'no');
const fromYN = (v: YN) => (v === '' ? null : v === 'yes');
const num = (v: string) => (v === '' ? null : Number(v));

function YesNoSelect({ value, onChange, blank = 'Not asked' }: { value: YN; onChange: (v: YN) => void; blank?: string }) {
  return <Select value={value} onChange={(e) => onChange(e.target.value as YN)}><option value="">{blank}</option><option value="yes">Yes</option><option value="no">No</option></Select>;
}

function EditProject({ p, onClose }: { p: Project; onClose: () => void }) {
  const { data: meta } = useOpsMeta();
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const [f, setF] = useState({
    name: p.name, phone: p.phone, email: p.email ?? '', address: p.address ?? '', city: p.city ?? '', pincode: p.pincode ?? '', regionId: p.regionId ?? '',
    state: p.state ?? '', district: p.district ?? '', locationLink: p.locationLink ?? '',
    segment: p.segment ?? '', systemType: p.systemType ?? '', capacityKw: p.capacityKw == null ? '' : String(p.capacityKw), value: String(p.value),
    panelCapacityKw: p.panelCapacityKw == null ? '' : String(p.panelCapacityKw), installationType: p.installationType ?? '', roofType: p.roofType ?? '',
    floors: p.floors == null ? '' : String(p.floors), shadowFreeArea: p.shadowFreeArea == null ? '' : String(p.shadowFreeArea),
    consumerNumber: p.consumerNumber ?? '', ksebPhone: p.ksebPhone ?? '', aadhaarNumber: p.aadhaarNumber ?? '',
    financing: p.financing, loanBank: p.loanBank ?? '', loanAmount: p.loanAmount == null ? '' : String(p.loanAmount), loanStatus: p.loanStatus ?? '', loanDisbursedOn: dateInput(p.loanDisbursedOn),
    managerId: p.managerId ?? '', targetDate: dateInput(p.targetDate), notes: p.notes ?? '',
  });
  const [yn, setYn] = useState({
    ugCable: toYN(p.ugCable), ownershipChange: toYN(p.ownershipChange), nameChange: toYN(p.nameChange), loadChange: toYN(p.loadChange),
    serviceUpdates: toYN(p.serviceUpdates), paymentReminders: toYN(p.paymentReminders),
  });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  const ynField = (k: keyof typeof yn, label: string, blank?: string) => <Field label={label}><YesNoSelect value={yn[k]} blank={blank} onChange={(v) => setYn({ ...yn, [k]: v })} /></Field>;
  // Aadhaar is shown masked to people who can't edit; leave it alone unless it was typed again.
  const aadhaarTouched = f.aadhaarNumber !== (p.aadhaarNumber ?? '');
  const loan = f.financing === 'loan';
  const save = useMutation({
    mutationFn: () => patch(`/ops/projects/${p.id}`, {
      name: f.name, phone: f.phone, email: f.email || null, address: f.address || null, city: f.city || null, pincode: f.pincode || null, regionId: f.regionId || null,
      state: f.state.trim() || null, district: f.district.trim() || null, locationLink: f.locationLink.trim() || null,
      segment: f.segment || null, systemType: f.systemType || null, capacityKw: num(f.capacityKw), panelCapacityKw: num(f.panelCapacityKw),
      installationType: f.installationType || null, roofType: f.roofType || null, floors: num(f.floors), shadowFreeArea: num(f.shadowFreeArea),
      consumerNumber: f.consumerNumber.replace(/\D/g, '') || null, ksebPhone: f.ksebPhone.trim() || null,
      ...(aadhaarTouched && { aadhaarNumber: f.aadhaarNumber.replace(/\s/g, '') || null }),
      ...(!p.financialLock && { value: Number(f.value) || 0 }),
      financing: f.financing, loanBank: loan ? f.loanBank || null : null, loanAmount: loan ? num(f.loanAmount) : null,
      loanStatus: loan ? f.loanStatus || null : null, loanDisbursedOn: loan ? f.loanDisbursedOn || null : null,
      managerId: f.managerId || null, targetDate: f.targetDate || null, notes: f.notes || null,
      ...Object.fromEntries(Object.entries(yn).map(([k, v]) => [k, fromYN(v)])),
    }),
    onSuccess: () => { refresh(); toast('ok', 'Project saved'); onClose(); },
  });
  const H = ({ children }: { children: React.ReactNode }) => <h3 className="col-span-full mt-2 border-t border-slate-100 pt-3 text-xs font-semibold uppercase tracking-wide text-slate-500 first:mt-0 first:border-0 first:pt-0">{children}</h3>;
  return (
    <Modal open wide title="Edit project" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>Save</Button></>}>
      <datalist id="states">{INDIAN_STATES.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="districts">{KERALA_DISTRICTS.map((x) => <option key={x} value={x} />)}</datalist>
      <div className="grid gap-3 sm:grid-cols-3">
        <H>Customer</H>
        <div className="sm:col-span-2"><Field label="Customer"><Input value={f.name} onChange={(e) => set('name', e.target.value)} /></Field></div>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Email"><Input value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
        {ynField('serviceUpdates', 'Wants service updates')}
        {ynField('paymentReminders', 'Wants payment reminders')}
        <H>Site</H>
        <div className="sm:col-span-2"><Field label="Site address"><Input value={f.address} onChange={(e) => set('address', e.target.value)} /></Field></div>
        <Field label="City"><Input value={f.city} onChange={(e) => set('city', e.target.value)} /></Field>
        <Field label="District"><Input list="districts" value={f.district} onChange={(e) => set('district', e.target.value)} /></Field>
        <Field label="State"><Input list="states" value={f.state} onChange={(e) => set('state', e.target.value)} /></Field>
        <Field label="Pincode"><Input value={f.pincode} onChange={(e) => set('pincode', e.target.value)} /></Field>
        <Field label="Region"><Select value={f.regionId} onChange={(e) => set('regionId', e.target.value)}><option value="">None</option>{meta?.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <div className="sm:col-span-2"><Field label="Location link" hint="Paste the Google Maps link of the site."><Input value={f.locationLink} onChange={(e) => set('locationLink', e.target.value)} placeholder="https://maps.app.goo.gl/…" /></Field></div>
        <Field label="Installation type"><Select value={f.installationType} onChange={(e) => set('installationType', e.target.value)}><option value="">Not set</option>{INSTALLATION_TYPES.map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="Roof type"><Select value={f.roofType} onChange={(e) => set('roofType', e.target.value)}><option value="">Not set</option>{[...new Set([...ROOF_TYPES, ...(f.roofType ? [f.roofType] : [])])].map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="Number of floors"><Input type="number" min={0} value={f.floors} onChange={(e) => set('floors', e.target.value)} /></Field>
        <Field label="Shadow-free area (sq ft)"><Input type="number" min={0} value={f.shadowFreeArea} onChange={(e) => set('shadowFreeArea', e.target.value)} /></Field>
        {ynField('ugCable', 'Underground cable needed', 'Not known')}
        <H>System</H>
        <Field label="Segment"><Input value={f.segment} onChange={(e) => set('segment', e.target.value)} /></Field>
        <Field label="System type"><Input value={f.systemType} onChange={(e) => set('systemType', e.target.value)} /></Field>
        <Field label="Capacity (kW)"><Input type="number" value={f.capacityKw} onChange={(e) => set('capacityKw', e.target.value)} /></Field>
        <Field label="Panel capacity (kWp, DC)"><Input type="number" value={f.panelCapacityKw} onChange={(e) => set('panelCapacityKw', e.target.value)} /></Field>
        <H>Order closure (KSEB)</H>
        <Field label="Consumer number"><Input inputMode="numeric" value={f.consumerNumber} onChange={(e) => set('consumerNumber', e.target.value)} /></Field>
        <Field label="Phone registered with KSEB"><Input value={f.ksebPhone} onChange={(e) => set('ksebPhone', e.target.value)} /></Field>
        <Field label="Aadhaar number"><Input inputMode="numeric" maxLength={14} value={f.aadhaarNumber} onChange={(e) => set('aadhaarNumber', e.target.value)} /></Field>
        {ynField('ownershipChange', 'Ownership change needed')}
        {ynField('nameChange', 'Name change needed')}
        {ynField('loadChange', 'Connected load change needed')}
        <H>Money</H>
        <Field label="Contract value (₹)" hint={p.financialLock ? 'Locked by accounts.' : 'Payment stages are worked out from this.'}><Input type="number" disabled={p.financialLock} value={f.value} onChange={(e) => set('value', e.target.value)} /></Field>
        <Field label="Payment"><Select value={f.financing} onChange={(e) => set('financing', e.target.value)}><option value="cash">Customer pays</option><option value="loan">Bank loan</option></Select></Field>
        {loan && <Field label="Loan bank"><Input value={f.loanBank} onChange={(e) => set('loanBank', e.target.value)} /></Field>}
        {loan && <Field label="Loan amount (₹)"><Input type="number" min={0} value={f.loanAmount} onChange={(e) => set('loanAmount', e.target.value)} /></Field>}
        {loan && <Field label="Loan status"><Select value={f.loanStatus} onChange={(e) => set('loanStatus', e.target.value)}><option value="">Not set</option>{Object.entries(LOAN_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>}
        {loan && f.loanStatus === 'disbursed' && <Field label="Disbursed on"><Input type="date" value={f.loanDisbursedOn} onChange={(e) => set('loanDisbursedOn', e.target.value)} /></Field>}
        <H>Plan</H>
        <Field label="Project manager"><Select value={f.managerId} onChange={(e) => set('managerId', e.target.value)}><option value="">Not set</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
        <Field label="Target date"><Input type="date" value={f.targetDate} onChange={(e) => set('targetDate', e.target.value)} /></Field>
      </div>
      <Field label="Notes"><Input value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function StatusModal({ p, action, onClose }: { p: Project; action: 'hold' | 'cancel'; onClose: () => void }) {
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => post(`/ops/projects/${p.id}/status`, { action, reason: reason.trim() }),
    onSuccess: () => { refresh(); toast('ok', action === 'hold' ? 'Project on hold' : 'Project cancelled'); onClose(); },
  });
  return (
    <Modal open title={action === 'hold' ? 'Put the project on hold' : 'Cancel the project'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button variant={action === 'cancel' ? 'danger' : 'primary'} loading={save.isPending} disabled={!reason.trim()} onClick={() => save.mutate()}>{action === 'hold' ? 'Put on hold' : 'Cancel project'}</Button></>}>
      <p className="text-sm text-slate-600">{action === 'hold' ? 'Steps cannot be marked done while the project is on hold. Resume it any time.' : 'A cancelled project stays on record. Only refunds can be logged after this.'}</p>
      <Field label="Reason"><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={action === 'hold' ? 'e.g. Customer travelling until 10 Jan' : 'e.g. Customer backed out, advance refunded'} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

// ── Payments ──

const PAY_COLOR = { PENDING: 'amber', CONFIRMED: 'green', REJECTED: 'red' } as const;

function Payments({ p }: { p: Project }) {
  const [logging, setLogging] = useState(false);
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card className="p-5">
        <div className="space-y-1.5 text-sm tabular-nums">
          <div className="flex justify-between"><span className="text-slate-500">Contract value</span><b>{rupees(p.finance.value)}</b></div>
          <div className="flex justify-between"><span className="text-slate-500">Paid</span><span className="text-emerald-700">{rupees(p.finance.paid)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Balance</span><b>{rupees(p.finance.balance)}</b></div>
        </div>
        <PlanTable p={p} />
        {p.can.logPayment && <Button className="mt-4 w-full" onClick={() => setLogging(true)}><Plus className="size-4" /> Log a payment</Button>}
      </Card>
      <div className="space-y-2 lg:col-span-2">
        {p.payments.map((x) => <PaymentRow key={x.id} x={x} p={p} />)}
        {!p.payments.length && <Card className="p-10 text-center text-sm text-slate-500">No payments logged yet.</Card>}
      </div>
      {logging && <LogPaymentModal p={p} onClose={() => setLogging(false)} />}
    </div>
  );
}

export function PaymentRow({ x, p, showProject }: { x: Payment; p?: Project; showProject?: boolean }) {
  const toast = useToast();
  const refresh = useProjectRefresh(p?.id ?? x.project?.id);
  const [deciding, setDeciding] = useState<'confirm' | 'reject' | 'reverse' | null>(null);
  const [note, setNote] = useState('');
  const canConfirm = p ? p.can.confirmPayment : true;
  const stage = p?.finance.stages.find((s) => s.key === x.stageKey)?.label;
  const act = useMutation({
    mutationFn: () => deciding === 'reverse' ? post(`/ops/payments/${x.id}/reverse`, { note: note.trim() }) : post(`/ops/payments/${x.id}/decide`, { approve: deciding === 'confirm', note: note.trim() || undefined }),
    onSuccess: () => { refresh(); toast('ok', deciding === 'confirm' ? 'Payment confirmed' : deciding === 'reverse' ? 'Payment reversed' : 'Payment rejected'); setDeciding(null); },
  });
  return (
    <Card className="flex flex-wrap items-start gap-3 p-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cx('text-lg font-semibold tabular-nums', x.refund && 'text-red-700')}>{x.refund ? '− ' : ''}{rupees(x.amount)}</span>
          <span className="text-sm text-slate-600">{PAY_MODES[x.mode] ?? x.mode}{x.reference && ` · ${x.reference}`}</span>
          <Badge color={PAY_COLOR[x.status]}>{x.status === 'PENDING' ? 'waiting for accounts' : x.status.toLowerCase()}</Badge>
          {x.refund && <Badge color="red">refund</Badge>}
        </div>
        {showProject && x.project && <div className="text-sm"><Link to={`/ops/projects/${x.project.id}?tab=payments`} className="font-medium hover:text-brand-700">{x.project.name}</Link> <span className="text-xs text-slate-500">{x.project.code}{x.project.city && ` · ${x.project.city}`}</span></div>}
        <div className="text-xs text-slate-500">
          Received {shortDate(x.receivedOn, true)}{stage && ` · ${stage}`} · logged by {x.loggedBy?.name ?? '—'}
          {x.decidedBy && x.status !== 'PENDING' && <> · {x.status === 'CONFIRMED' ? 'confirmed' : 'rejected'} by {x.decidedBy.name}{x.decisionNote && `: ${x.decisionNote}`}</>}
        </div>
        {x.note && <div className="mt-1 text-sm text-slate-700">{x.note}</div>}
        {x.proofKey && <button onClick={() => openFile(x.proofKey!)} className="mt-1 flex items-center gap-1 text-xs text-brand-700 hover:underline"><Paperclip className="size-3.5" /> Proof</button>}
      </div>
      {canConfirm && x.status === 'PENDING' && (
        <div className="flex gap-2">
          <Button onClick={() => { setNote(''); act.reset(); setDeciding('confirm'); }}><Check className="size-4" /> Confirm</Button>
          <Button variant="secondary" onClick={() => { setNote(''); act.reset(); setDeciding('reject'); }}><X className="size-4" /> Reject</Button>
        </div>
      )}
      {canConfirm && x.status === 'CONFIRMED' && <Button variant="ghost" onClick={() => { setNote(''); act.reset(); setDeciding('reverse'); }}>Reverse</Button>}
      {deciding && (
        <Modal open title={deciding === 'confirm' ? 'Confirm payment' : deciding === 'reject' ? 'Reject payment' : 'Reverse a confirmed payment'} onClose={() => setDeciding(null)}
          footer={<><Button variant="secondary" onClick={() => setDeciding(null)}>Back</Button><Button variant={deciding === 'confirm' ? 'primary' : 'danger'} loading={act.isPending} disabled={deciding !== 'confirm' && note.trim().length < 3} onClick={() => act.mutate()}>{deciding === 'confirm' ? 'Confirm' : deciding === 'reject' ? 'Reject' : 'Reverse'}</Button></>}>
          <p className="text-sm text-slate-600">{x.refund ? 'Refund' : 'Payment'} of <b>{rupees(x.amount)}</b> by {PAY_MODES[x.mode] ?? x.mode}{x.reference && ` (${x.reference})`}. {deciding === 'confirm' ? 'Check it has reached the bank.' : deciding === 'reverse' ? 'Use this for a bounced cheque or a mistake. Payment steps follow the new total.' : ''}</p>
          <Field label={deciding === 'confirm' ? 'Note (optional)' : 'Reason'}><Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <ErrorText error={act.error} />
        </Modal>
      )}
    </Card>
  );
}

function LogPaymentModal({ p, onClose }: { p: Project; onClose: () => void }) {
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const next = p.finance.stages.find((s) => !s.paid);
  const [f, setF] = useState({ refund: false, stageKey: next?.key ?? '', amount: next ? String(Math.max(0, next.dueBy - p.finance.paid)) : '', mode: 'upi', reference: '', receivedOn: todayKey(), note: '' });
  const [proof, setProof] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = useMutation({
    mutationFn: () => post(`/ops/projects/${p.id}/payments`, { ...f, stageKey: f.refund ? null : f.stageKey || null, amount: Number(f.amount), reference: f.reference || null, note: f.note || null, proofKey: proof?.key ?? null }),
    onSuccess: () => { refresh(); toast('ok', p.can.confirmPayment ? 'Payment recorded' : 'Payment logged; accounts will confirm it'); onClose(); },
  });
  return (
    <Modal open title="Log a payment" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!(Number(f.amount) > 0) || busy} onClick={() => save.mutate()}>{p.can.confirmPayment ? 'Record payment' : 'Send to accounts'}</Button></>}>
      <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
        {[false, true].map((r) => <button key={String(r)} onClick={() => setF({ ...f, refund: r })} className={cx('flex-1 rounded-md py-1.5', f.refund === r ? 'bg-white font-medium shadow-sm' : 'text-slate-600')}>{r ? 'Refund to customer' : 'Received from customer'}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount (₹)"><Input type="number" min={1} autoFocus value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Date"><Input type="date" max={todayKey()} value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></Field>
        <Field label="Mode"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{Object.entries(PAY_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Reference"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="UTR, cheque no." /></Field>
        {!f.refund && p.finance.stages.length > 0 && (
          <div className="col-span-2"><Field label="For"><Select value={f.stageKey} onChange={(e) => setF({ ...f, stageKey: e.target.value })}><option value="">General</option>{p.finance.stages.map((s) => <option key={s.key} value={s.key}>{s.label} ({rupees(s.amount)}){s.paid ? ' · paid' : ''}</option>)}</Select></Field></div>
        )}
      </div>
      <Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <label className={cx('flex cursor-pointer items-center gap-2 text-sm text-slate-600 hover:text-brand-700', busy && 'opacity-60')}>
        <Paperclip className="size-4" /> {proof ? proof.name : busy ? 'Uploading…' : 'Attach proof (receipt, screenshot, PDF)'}
        <input type="file" accept="application/pdf,image/*" className="hidden" onChange={async (e) => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (!file) return;
          setBusy(true);
          try { setProof({ key: await uploadDocument(file, 'payment'), name: file.name }); } catch (err) { toast('err', (err as Error).message); } finally { setBusy(false); }
        }} />
      </label>
      <ErrorText error={save.error} />
    </Modal>
  );
}

// ── Issues ──

const PRIORITY = { low: 'gray', normal: 'brand', high: 'red' } as const;

function Issues({ p, onRaise }: { p: Project; onRaise: () => void }) {
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const [resolving, setResolving] = useState<Issue | null>(null);
  const [text, setText] = useState('');
  const act = useMutation({
    mutationFn: ({ i, body }: { i: Issue; body: object }) => patch(`/ops/projects/${p.id}/issues/${i.id}`, body),
    onSuccess: () => { refresh(); setResolving(null); toast('ok', 'Issue updated'); },
    onError: (e) => toast('err', e.message),
  });
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><Button variant="secondary" onClick={onRaise}><AlertTriangle className="size-4" /> Flag an issue</Button></div>
      {p.issues.map((i) => (
        <Card key={i.id} className={cx('p-4', i.status === 'RESOLVED' && 'opacity-70')}>
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{i.title}</span>
                <Badge color={PRIORITY[i.priority]}>{i.priority}</Badge>
                {i.status === 'RESOLVED' ? <Badge color="green">resolved</Badge> : <Badge color="amber">open</Badge>}
              </div>
              <div className="text-xs text-slate-500">{i.type} · raised by {i.raisedBy?.name ?? '—'} {fmtDate(i.createdAt)} · with {i.assignedTo?.name ?? 'nobody'}</div>
              {i.details && <p className="mt-1 text-sm text-slate-700">{i.details}</p>}
              {i.photos.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{i.photos.map((k) => <Photo key={k} k={k} />)}</div>}
              {i.resolution && <p className="mt-1 text-sm text-emerald-800">Resolution: {i.resolution}</p>}
            </div>
            {i.status === 'OPEN' ? <Button variant="secondary" onClick={() => { setText(''); setResolving(i); }}><Check className="size-4" /> Resolve</Button>
              : <Button variant="ghost" onClick={() => act.mutate({ i, body: { status: 'OPEN' } })}>Reopen</Button>}
          </div>
        </Card>
      ))}
      {!p.issues.length && <Card className="p-10 text-center text-sm text-slate-500">No issues. Flag one when something blocks the work.</Card>}
      {resolving && (
        <Modal open title={`Resolve: ${resolving.title}`} onClose={() => setResolving(null)}
          footer={<><Button variant="secondary" onClick={() => setResolving(null)}>Cancel</Button><Button loading={act.isPending} onClick={() => act.mutate({ i: resolving, body: { status: 'RESOLVED', resolution: text.trim() || undefined } })}>Resolve</Button></>}>
          <Field label="What was done?"><Input autoFocus value={text} onChange={(e) => setText(e.target.value)} /></Field>
        </Modal>
      )}
    </div>
  );
}

function IssueModal({ p, onClose }: { p: Project; onClose: () => void }) {
  const { data: meta } = useOpsMeta();
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const [f, setF] = useState({ type: '', title: '', details: '', priority: 'normal', assignedToId: p.managerId ?? '' });
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(0);
  const save = useMutation({
    mutationFn: () => post(`/ops/projects/${p.id}/issues`, { ...f, details: f.details || undefined, assignedToId: f.assignedToId || null, photos }),
    onSuccess: () => { refresh(); toast('ok', 'Issue flagged'); onClose(); },
  });
  return (
    <Modal open title="Flag an issue" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.type || f.title.trim().length < 3 || busy > 0} onClick={() => save.mutate()}>Flag issue</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="">Choose…</option>{meta?.issueTypes.map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <Field label="Priority"><Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></Select></Field>
      </div>
      <Field label="What is wrong?"><Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. 2 panels arrived cracked" /></Field>
      <Field label="Details"><textarea rows={3} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" /></Field>
      <Field label="Who should handle it"><Select value={f.assignedToId} onChange={(e) => setF({ ...f, assignedToId: e.target.value })}><option value="">Nobody yet</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
      <div className="flex flex-wrap gap-2">
        {photos.map((k) => <Photo key={k} k={k} onRemove={() => setPhotos(photos.filter((x) => x !== k))} />)}
        <label className="grid size-20 cursor-pointer place-items-center rounded-lg border-2 border-dashed border-slate-300 text-slate-400 hover:border-brand-400 hover:text-brand-600">
          {busy ? <span className="text-xs">Uploading…</span> : <Camera className="size-6" />}
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => {
            const file = e.target.files?.[0]; e.target.value = '';
            if (!file) return;
            setBusy((n) => n + 1);
            try { const k = await uploadProjectPhoto(file); setPhotos((x) => [...x, k]); } catch (err) { toast('err', (err as Error).message); } finally { setBusy((n) => n - 1); }
          }} />
        </label>
      </div>
      <ErrorText error={save.error} />
    </Modal>
  );
}

// ── Documents ──

function Documents({ p }: { p: Project }) {
  const toast = useToast();
  const refresh = useProjectRefresh(p.id);
  const [busy, setBusy] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const add = async (name: string, file: File) => {
    setBusy(name);
    try {
      const key = await uploadDocument(file, 'project');
      await post(`/ops/projects/${p.id}/files`, { name, key });
      refresh();
      toast('ok', `${name} added`);
      setOther('');
    } catch (e) { toast('err', (e as Error).message); } finally { setBusy(null); }
  };
  const remove = useMutation({
    mutationFn: (fid: string) => del(`/ops/projects/${p.id}/files/${fid}`),
    onSuccess: () => { refresh(); toast('ok', 'Document removed'); },
    onError: (e) => toast('err', e.message),
  });
  const extra = p.files.filter((f) => !p.documents.includes(f.name));
  const Upload = ({ name, label }: { name: string; label?: string }) => (
    <label className={cx('flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:border-brand-400 hover:text-brand-700', busy && 'pointer-events-none opacity-60')}>
      <Paperclip className="size-3.5" /> {busy === name ? 'Uploading…' : label ?? 'Attach'}
      <input type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) add(name, f); }} />
    </label>
  );
  const FileChip = ({ f }: { f: Project['files'][number] }) => (
    <span className="flex items-center gap-1 rounded-md bg-slate-100 py-1 pl-2 pr-1 text-xs">
      <button onClick={() => openFile(f.key)} className="flex items-center gap-1 hover:text-brand-700"><FileText className="size-3.5" />{fmtDate(f.createdAt)}</button>
      <button aria-label="Remove" onClick={() => confirm(`Remove this ${f.name}?`) && remove.mutate(f.id)} className="rounded p-0.5 text-slate-400 hover:text-red-600"><Trash2 className="size-3" /></button>
    </span>
  );
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="divide-y divide-slate-100">
        <h2 className="px-5 py-3 text-sm font-semibold">Checklist</h2>
        {p.documents.map((name) => {
          const files = p.files.filter((f) => f.name === name);
          return (
            <div key={name} className="flex flex-wrap items-center gap-2 px-5 py-3">
              {files.length ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Circle className="size-4 text-slate-300" />}
              <span className="flex-1 text-sm">{name}</span>
              {files.map((f) => <FileChip key={f.id} f={f} />)}
              <Upload name={name} label={files.length ? 'Add' : 'Attach'} />
            </div>
          );
        })}
        {!p.documents.length && <p className="px-5 py-6 text-sm text-slate-500">The workflow has no document checklist.</p>}
      </Card>
      <Card className="divide-y divide-slate-100">
        <h2 className="px-5 py-3 text-sm font-semibold">Other documents</h2>
        {extra.map((f) => (
          <div key={f.id} className="flex items-center gap-2 px-5 py-3 text-sm">
            <FileText className="size-4 text-slate-400" />
            <button onClick={() => openFile(f.key)} className="flex-1 text-left hover:text-brand-700">{f.name}</button>
            <span className="text-xs text-slate-500">{f.uploadedBy?.name}</span>
            <FileChip f={f} />
          </div>
        ))}
        <div className="flex items-center gap-2 px-5 py-3">
          <Input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Document name, e.g. Warranty card" />
          {other.trim() ? <Upload name={other.trim()} /> : <span className="whitespace-nowrap text-xs text-slate-400">Name it first</span>}
        </div>
      </Card>
    </div>
  );
}

// ── History ──

function History({ p }: { p: Project }) {
  const refresh = useProjectRefresh(p.id);
  const [text, setText] = useState('');
  const add = useMutation({ mutationFn: () => post(`/ops/projects/${p.id}/notes`, { text: text.trim() }), onSuccess: () => { setText(''); refresh(); } });
  return (
    <Card className="p-5">
      <div className="mb-4 flex gap-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && text.trim() && add.mutate()} placeholder="Add a note to the project history" />
        <Button disabled={!text.trim()} loading={add.isPending} onClick={() => add.mutate()}><MessageSquarePlus className="size-4" /> Add</Button>
      </div>
      <ol className="space-y-3">
        {p.events.map((e) => (
          <li key={e.id} className="flex gap-3 text-sm">
            <span className="w-36 shrink-0 text-xs text-slate-500">{fmtDate(e.createdAt)}</span>
            <span className="flex-1">{e.text}{e.user && <span className="text-slate-500"> · {e.user.name}</span>}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Tasks linked to this project, for anyone on it; adding one links it here. */
function ProjectTasks({ p }: { p: Project }) {
  const qc = useQueryClient();
  const can = useCan();
  const { data: me } = useMe();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['tasks', 'project', p.id], queryFn: () => get<{ items: Task[] }>(`/tasks?projectId=${p.id}`) });
  const people = useOpsMeta().data?.users ?? [];
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ title: '', dueAt: '', assignedToId: '' });
  const refresh = () => qc.invalidateQueries({ queryKey: ['tasks'] });
  const add = useMutation({
    mutationFn: () => post('/tasks', { title: form.title, dueAt: fromLocalInput(form.dueAt), assignedToId: form.assignedToId || undefined, projectId: p.id }),
    onSuccess: () => { refresh(); setAdding(false); toast('ok', 'Task added'); },
  });
  const toggle = useMutation({ mutationFn: (t: Task) => patch(`/tasks/${t.id}`, { status: t.status === 'OPEN' ? 'DONE' : 'OPEN' }), onSuccess: refresh });
  if (isLoading || !data) return <Spinner />;
  const now = new Date();
  return (
    <Card className="divide-y divide-slate-100">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="text-sm text-slate-600">To-dos for this project that aren't workflow steps: a call to make, a part to chase.</p>
        <Button onClick={() => { add.reset(); setForm({ title: '', dueAt: '', assignedToId: '' }); setAdding(true); }}><Plus className="size-4" /> Add task</Button>
      </div>
      {!data.items.length && <p className="p-8 text-center text-sm text-slate-500">No tasks on this project.</p>}
      {data.items.map((t) => {
        const mine = t.assignedTo.id === me?.id || t.createdBy?.id === me?.id;
        const late = t.status === 'OPEN' && t.dueAt && new Date(t.dueAt) < now;
        return (
          <div key={t.id} className="flex items-start gap-3 px-4 py-3">
            <button disabled={!mine} onClick={() => toggle.mutate(t)} className="mt-0.5 text-slate-400 hover:text-brand-600 disabled:cursor-default disabled:hover:text-slate-400" title={mine ? (t.status === 'OPEN' ? 'Mark done' : 'Reopen') : 'Only the person it is for, or who made it, can tick it'}>
              {t.status === 'DONE' ? <CheckCircle2 className="size-5 text-emerald-600" /> : <Circle className="size-5" />}
            </button>
            <div className="min-w-0 flex-1">
              <div className={cx('font-medium', t.status === 'DONE' && 'text-slate-400 line-through')}>{t.title}</div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
                <span>For {t.assignedTo.name}</span>
                {t.dueAt && <span className={cx(late && 'font-medium text-red-600')}>Due {fmtDate(t.dueAt)}</span>}
                {t.createdBy && <span>Added by {t.createdBy.name}</span>}
              </div>
            </div>
          </div>
        );
      })}
      <Modal open={adding} title="Add task" onClose={() => setAdding(false)}
        footer={<><Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button disabled={!form.title.trim()} loading={add.isPending} onClick={() => add.mutate()}>Add task</Button></>}>
        <Field label="What needs doing?"><Input autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Due"><Input type="datetime-local" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></Field>
        {can('tasks.assign') && (
          <Field label="For">
            <Select value={form.assignedToId} onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}>
              <option value="">Me</option>
              {people.filter((u) => u.id !== me?.id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
        )}
        <ErrorText error={add.error} />
      </Modal>
    </Card>
  );
}
