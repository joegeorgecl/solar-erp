import { useState } from 'react';
import { FormsPanel } from '../../components/forms';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, CalendarClock, Check, MapPin, Pencil, Phone, Play, Repeat, RotateCcw, UserPlus, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Select, Spinner, cx, fmtDate, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { directionsLink } from '../../lib/field';
import { AMC_STATUS, PRIORITY, SOURCE, TICKET_STATUS, type AmcStatus, nameOf, useAmcMeta, type Priority, type TicketStatus } from '../../lib/amc';
import { dateInput, shortDate, todayKey } from '../../lib/ops';
import { AddFiles, Files, useAmcRefresh } from './shared';

interface TicketDetail {
  id: string; code: string; summary: string; details: string | null; status: TicketStatus; priority: Priority; typeKey: string; issueKey: string | null; source: string;
  isComplaint: boolean; isRepeat: boolean; callerName: string | null; callerPhone: string | null; files: string[]; closeFiles: string[];
  dueDate: string | null; scheduledFor: string | null; createdAt: string; closedAt: string | null; resolution: string | null; rescheduleNote: string | null; cancelReason: string | null; overdue: boolean;
  project: { id: string; code: string; name: string; phone: string; email: string | null; address: string | null; city: string | null; pincode: string | null; siteLat: number | null; siteLng: number | null; locationLink: string | null; capacityKw: number | null; systemType: string | null; status: string; salesExec: string | null };
  contract: { id: string; code: string; packageName: string; startDate: string | null; endDate: string | null; status: string } | null;
  visit: { seq: number; of: number; dueDate: string } | null;
  assignedTo: { id: string; name: string; phone: string | null } | null; createdBy: { name: string } | null; closedBy: { name: string } | null;
  events: { id: string; text: string; isNote: boolean; createdAt: string; user: { name: string } | null }[];
  repeatOf: { id: string; code: string; summary: string; createdAt: string; status: TicketStatus } | null;
  history: { id: string; code: string; summary: string; status: TicketStatus; isComplaint: boolean; createdAt: string; closedAt: string | null }[];
  can: { edit: boolean; assign: boolean; start: boolean; reschedule: boolean; close: boolean; reopen: boolean; cancel: boolean; note: boolean };
}

type ModalKind = 'assign' | 'reschedule' | 'close' | 'reopen' | 'cancel' | 'edit' | null;

export function TicketDetailPage() {
  const { id } = useParams();
  const toast = useToast();
  const refresh = useAmcRefresh();
  const { data: meta } = useAmcMeta();
  const [modal, setModal] = useState<ModalKind>(null);
  const [note, setNote] = useState('');
  const { data: t, isLoading, error } = useQuery({ queryKey: ['amc-ticket', id], queryFn: () => get<TicketDetail>(`/amc/tickets/${id}`) });
  const start = useMutation({ mutationFn: () => post(`/amc/tickets/${id}/start`), onSuccess: () => { refresh(); toast('ok', 'Marked in progress'); }, onError: (e) => toast('err', e.message) });
  const addNote = useMutation({ mutationFn: () => post(`/amc/tickets/${id}/notes`, { note }), onSuccess: () => { setNote(''); refresh(); }, onError: (e) => toast('err', e.message) });
  if (isLoading) return <Spinner />;
  if (!t) return <div className="mx-auto max-w-5xl"><ErrorText error={error} /></div>;
  const s = TICKET_STATUS[t.status];
  const p = t.project;
  const back = t.isComplaint ? ['/amc/complaints', 'Complaints centre'] : ['/amc/tickets', 'Ticket centre'];
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {meta?.can.view ? <Link to={back[0]} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> {back[1]}</Link>
        : <Link to="/" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> My day</Link>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">{t.code}</h1>
            <Badge color={s.color}>{s.label}</Badge>
            <Badge color={PRIORITY[t.priority].color}>{PRIORITY[t.priority].label}</Badge>
            {t.isComplaint && <Badge color="amber">Complaint</Badge>}
            {t.isRepeat && <Badge color="red">Repeat</Badge>}
            {t.overdue && <Badge color="red">Overdue</Badge>}
          </div>
          <p className="mt-1 text-lg text-slate-800">{t.summary}</p>
          <p className="text-sm text-slate-500">{nameOf(meta?.types, t.typeKey)}{t.issueKey && ` · ${nameOf(meta?.issues, t.issueKey)}`} · {SOURCE[t.source] ?? t.source} · raised {fmtDate(t.createdAt)}{t.createdBy && ` by ${t.createdBy.name}`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {t.can.edit && <Button variant="secondary" onClick={() => setModal('edit')}><Pencil className="size-4" /> Edit</Button>}
          {t.can.assign && <Button variant={t.assignedTo && t.status !== 'RESCHEDULE' ? 'secondary' : 'primary'} onClick={() => setModal('assign')}><UserPlus className="size-4" /> {t.status === 'RESCHEDULE' ? 'Give a new date' : t.assignedTo ? 'Reassign' : 'Assign'}</Button>}
          {t.can.start && <Button variant="secondary" loading={start.isPending} onClick={() => start.mutate()}><Play className="size-4" /> Start work</Button>}
          {t.can.reschedule && <Button variant="secondary" onClick={() => setModal('reschedule')}><CalendarClock className="size-4" /> Can't make it</Button>}
          {t.can.close && <Button onClick={() => setModal('close')}><Check className="size-4" /> Close ticket</Button>}
          {t.can.reopen && <Button variant="secondary" onClick={() => setModal('reopen')}><RotateCcw className="size-4" /> Reopen</Button>}
          {t.can.cancel && <Button variant="ghost" onClick={() => setModal('cancel')}><X className="size-4" /> Cancel</Button>}
        </div>
      </div>

      {t.status === 'RESCHEDULE' && <Card className="flex items-start gap-2 border-red-200 bg-red-50 p-3 text-sm text-red-800"><CalendarClock className="mt-0.5 size-4 shrink-0" /> {t.assignedTo?.name ?? 'The technician'} can't make {shortDate(t.scheduledFor, true)}: {t.rescheduleNote}</Card>}
      {t.repeatOf && <Card className="flex items-start gap-2 border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><Repeat className="mt-0.5 size-4 shrink-0" /> <span>A repeat of <Link className="font-medium underline" to={`/amc/tickets/${t.repeatOf.id}`}>{t.repeatOf.code}</Link> ({t.repeatOf.summary}, {shortDate(t.repeatOf.createdAt)}). The earlier fix may not have held.</span></Card>}
      {t.status === 'CANCELLED' && t.cancelReason && <Card className="p-3 text-sm text-slate-600">Cancelled: {t.cancelReason}</Card>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {t.status === 'CLOSED' && (
            <Card className="space-y-3 border-green-200 p-4">
              <div className="text-sm font-medium text-green-800">Closed {fmtDate(t.closedAt)}{t.closedBy && ` by ${t.closedBy.name}`}</div>
              <p className="whitespace-pre-wrap text-sm text-slate-700">{t.resolution}</p>
              <Files keys={t.closeFiles} />
            </Card>
          )}
          <Card className="space-y-3 p-4">
            <h2 className="font-medium">What is wrong</h2>
            <p className="whitespace-pre-wrap text-sm text-slate-700">{t.details || <span className="text-slate-400">No details given.</span>}</p>
            {(t.callerName || t.callerPhone) && <p className="text-sm text-slate-600">Caller: {[t.callerName, t.callerPhone].filter(Boolean).join(' · ')}</p>}
            <Files keys={t.files} />
          </Card>
          {t.status !== 'CANCELLED' && (
            <Card className="space-y-3 p-4">
              <h2 className="font-medium">Service forms</h2>
              <FormsPanel base={`/amc/tickets/${t.id}`} emptyText="No service form is set up for this ticket type. Add one in AMC settings." />
            </Card>
          )}
          <Card className="p-4">
            <h2 className="mb-3 font-medium">Activity</h2>
            {t.can.note && (
              <div className="mb-4 flex gap-2">
                <Input placeholder="Add a note: a call made, a part ordered…" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && note.trim().length >= 3 && addNote.mutate()} />
                <Button variant="secondary" disabled={note.trim().length < 3} loading={addNote.isPending} onClick={() => addNote.mutate()}>Add</Button>
              </div>
            )}
            <ol className="space-y-3">
              {t.events.map((e) => (
                <li key={e.id} className="flex gap-3 text-sm">
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', e.isNote ? 'bg-brand-500' : 'bg-slate-300')} />
                  <div><div className={e.isNote ? 'text-slate-800' : 'text-slate-600'}>{e.text}</div><div className="text-xs text-slate-400">{e.user?.name ?? 'System'} · {fmtDate(e.createdAt)}</div></div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="space-y-2 p-4 text-sm">
            <h2 className="font-medium">Visit</h2>
            <Row label="Assigned to">{t.assignedTo ? <>{t.assignedTo.name}{t.assignedTo.phone && <a className="ml-2 text-brand-700" href={`tel:${t.assignedTo.phone}`}>{t.assignedTo.phone}</a>}</> : <span className="text-amber-700">Nobody yet</span>}</Row>
            <Row label="Visit date"><span className={cx(t.overdue && 'font-medium text-red-600')}>{shortDate(t.scheduledFor, true)}</span></Row>
            <Row label="Due by">{shortDate(t.dueDate, true)}</Row>
            {t.visit && <Row label="AMC visit">{t.visit.seq} of {t.visit.of}, due {shortDate(t.visit.dueDate, true)}</Row>}
          </Card>
          <Card className="space-y-2 p-4 text-sm">
            <h2 className="font-medium">Site</h2>
            <div className="font-medium">{p.name}</div>
            <a href={`tel:${p.phone}`} className="inline-flex items-center gap-1 text-brand-700"><Phone className="size-3.5" /> {p.phone}</a>
            {(p.address || p.city) && <div className="text-slate-600">{[p.address, p.city, p.pincode].filter(Boolean).join(', ')}</div>}
            <a href={directionsLink({ ...p, name: p.name })} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700"><MapPin className="size-3.5" /> Directions</a>
            <Row label="Project"><Link className="text-brand-700 hover:underline" to={`/ops/projects/${p.id}`}>{p.code}</Link>{p.capacityKw ? ` · ${p.capacityKw} kW` : ''}{p.systemType ? ` · ${p.systemType}` : ''}</Row>
            <Row label="Sold by">{p.salesExec ?? '—'}</Row>
            <Row label="AMC">{t.contract ? <>{meta?.can.view ? <Link className="text-brand-700 hover:underline" to={`/amc/contracts/${t.contract.id}`}>{t.contract.code}</Link> : t.contract.code} · {t.contract.packageName}{t.contract.status === 'ACTIVE' ? `, until ${shortDate(t.contract.endDate, true)}` : ` (${AMC_STATUS[t.contract.status as AmcStatus]?.label.toLowerCase() ?? t.contract.status.toLowerCase()})`}</> : <span className="text-slate-500">Not under AMC</span>}</Row>
          </Card>
          {t.history.length > 0 && (
            <Card className="p-4 text-sm">
              <h2 className="mb-2 font-medium">Earlier tickets at this site</h2>
              <ul className="space-y-2">
                {t.history.map((h) => (
                  <li key={h.id}><Link className="font-medium hover:text-brand-700" to={`/amc/tickets/${h.id}`}>{h.code}</Link> <Badge color={TICKET_STATUS[h.status].color}>{TICKET_STATUS[h.status].label}</Badge>{h.isComplaint && <span className="ml-1 text-xs text-amber-700">complaint</span>}<div className="truncate text-slate-600">{h.summary}</div><div className="text-xs text-slate-400">{shortDate(h.createdAt, true)}</div></li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      {modal === 'assign' && <AssignModal t={t} onClose={() => setModal(null)} />}
      {modal === 'close' && <CloseModal t={t} onClose={() => setModal(null)} />}
      {modal === 'edit' && <EditModal t={t} onClose={() => setModal(null)} />}
      {(modal === 'reschedule' || modal === 'reopen' || modal === 'cancel') && <ReasonModal t={t} kind={modal} onClose={() => setModal(null)} />}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-3"><span className="text-slate-500">{label}</span><span className="text-right">{children}</span></div>;
}

function AssignModal({ t, onClose }: { t: TicketDetail; onClose: () => void }) {
  const { data: meta } = useAmcMeta();
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [who, setWho] = useState(t.assignedTo?.id ?? '');
  const [date, setDate] = useState(t.status === 'RESCHEDULE' ? '' : dateInput(t.scheduledFor) || (t.dueDate && t.dueDate.slice(0, 10) > todayKey() ? t.dueDate.slice(0, 10) : todayKey()));
  const save = useMutation({
    mutationFn: (body: { assignedToId: string | null; scheduledFor?: string }) => post(`/amc/tickets/${t.id}/assign`, body),
    onSuccess: (_, b) => { refresh(); toast('ok', b.assignedToId ? 'Visit scheduled' : 'Taken back into the queue'); onClose(); },
  });
  return (
    <Modal open title={t.status === 'RESCHEDULE' ? 'Give a new date' : 'Assign the visit'} onClose={onClose}
      footer={<>
        {t.assignedTo && <Button variant="ghost" className="mr-auto" loading={save.isPending} onClick={() => save.mutate({ assignedToId: null })}>Take it back</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={!who || !date} loading={save.isPending} onClick={() => save.mutate({ assignedToId: who, scheduledFor: date })}>Save</Button>
      </>}>
      <div className="space-y-4">
        {t.status === 'RESCHEDULE' && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{t.rescheduleNote}</p>}
        <Field label="Who goes"><Select autoFocus value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose…</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
        <Field label="Visit date" hint={t.dueDate ? `Due by ${shortDate(t.dueDate, true)}` : undefined}><Input type="date" min={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <p className="text-xs text-slate-500">They get a notification, and the visit shows in their My day.</p>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}

function CloseModal({ t, onClose }: { t: TicketDetail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [resolution, setResolution] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const save = useMutation({ mutationFn: () => post(`/amc/tickets/${t.id}/close`, { resolution, files }), onSuccess: () => { refresh(); toast('ok', `${t.code} closed`); onClose(); } });
  return (
    <Modal open title={`Close ${t.code}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={resolution.trim().length < 5} loading={save.isPending} onClick={() => save.mutate()}>Close ticket</Button></>}>
      <div className="space-y-4">
        {t.status === 'OPEN' && <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="mt-0.5 size-4 shrink-0" /> Nobody visited. Close it only if it was solved another way, such as over the phone.</p>}
        <Field label="What was done"><textarea autoFocus rows={4} maxLength={2000} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Work done, parts replaced, readings taken, what the customer was told" value={resolution} onChange={(e) => setResolution(e.target.value)} /></Field>
        <Field label="Photos (optional)" hint="Before and after, the inverter screen, a signed service report."><AddFiles keys={files} onChange={setFiles} /></Field>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}

function ReasonModal({ t, kind, onClose }: { t: TicketDetail; kind: 'reschedule' | 'reopen' | 'cancel'; onClose: () => void }) {
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [note, setNote] = useState('');
  const text = {
    reschedule: { title: "Can't make the visit date", label: 'Why, and when could you go?', button: 'Ask for a new date', done: 'The coordinator was told' },
    reopen: { title: `Reopen ${t.code}`, label: 'Why is it being reopened?', button: 'Reopen', done: 'Reopened' },
    cancel: { title: `Cancel ${t.code}`, label: 'Why is it being cancelled?', button: 'Cancel ticket', done: 'Cancelled' },
  }[kind];
  const save = useMutation({ mutationFn: () => post(`/amc/tickets/${t.id}/${kind}`, { note }), onSuccess: () => { refresh(); toast('ok', text.done); onClose(); } });
  return (
    <Modal open title={text.title} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button variant={kind === 'cancel' ? 'danger' : 'primary'} disabled={note.trim().length < 3} loading={save.isPending} onClick={() => save.mutate()}>{text.button}</Button></>}>
      <Field label={text.label}><textarea autoFocus rows={3} maxLength={1000} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function EditModal({ t, onClose }: { t: TicketDetail; onClose: () => void }) {
  const { data: meta } = useAmcMeta();
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [f, setF] = useState({ typeKey: t.typeKey, issueKey: t.issueKey ?? '', priority: t.priority, summary: t.summary, details: t.details ?? '', callerName: t.callerName ?? '', callerPhone: t.callerPhone ?? '', dueDate: dateInput(t.dueDate) });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => patch(`/amc/tickets/${t.id}`, { ...f, issueKey: f.issueKey || null, details: f.details || null, callerName: f.callerName || null, callerPhone: f.callerPhone || null, dueDate: f.dueDate || null }),
    onSuccess: () => { refresh(); toast('ok', 'Saved'); onClose(); },
  });
  const types = meta?.types.filter((x) => x.active || x.key === t.typeKey) ?? [];
  return (
    <Modal open wide title={`Edit ${t.code}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={f.summary.trim().length < 3} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Type"><Select value={f.typeKey} onChange={(e) => set('typeKey', e.target.value)}>{types.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</Select></Field>
          <Field label="Issue category"><Select value={f.issueKey} onChange={(e) => set('issueKey', e.target.value)}><option value="">—</option>{meta?.issues.filter((x) => x.active || x.key === t.issueKey).map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</Select></Field>
          <Field label="Priority"><Select value={f.priority} onChange={(e) => set('priority', e.target.value)}>{(['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const).map((x) => <option key={x} value={x}>{PRIORITY[x].label}</option>)}</Select></Field>
        </div>
        <Field label="Summary"><Input value={f.summary} maxLength={200} onChange={(e) => set('summary', e.target.value)} /></Field>
        <Field label="Details"><textarea rows={3} maxLength={2000} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={f.details} onChange={(e) => set('details', e.target.value)} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Caller name"><Input value={f.callerName} maxLength={80} onChange={(e) => set('callerName', e.target.value)} /></Field>
          <Field label="Caller phone"><Input value={f.callerPhone} maxLength={20} onChange={(e) => set('callerPhone', e.target.value)} /></Field>
          <Field label="Due by"><Input type="date" value={f.dueDate} onChange={(e) => set('dueDate', e.target.value)} /></Field>
        </div>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}
