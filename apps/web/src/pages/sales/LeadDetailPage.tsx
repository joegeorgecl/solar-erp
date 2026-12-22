import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowLeft, FileText, ArrowRightLeft, CheckCircle2, Circle, FilePenLine, Mail, MapPin, MessageCircle, PencilLine, Phone, PhoneCall, Plus, StickyNote, Trash2, UserRound, Footprints, Sparkles, Handshake, Hourglass, Paperclip, X, Briefcase,
} from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Select, Spinner, cx, fmtDate, inr, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { useCan, useMe } from '../../lib/auth';
import { CALL_OUTCOMES, followUpLabel, fromLocalInput, showCustom, stageColor, toLocalInput, useSalesMeta, waLink, type Activity, type Intent, type LeadDetail, type Task } from '../../lib/sales';
import { mapLink, openFile, uploadDocument } from '../../lib/field';
import { ScheduleVisitModal, startCall, VisitDetailModal, VisitStatusBadge } from '../../components/field';
import { STATUS, money } from '../../lib/quotes';
import { PROJECT_STATUS } from '../../lib/ops';
import { NewProjectModal } from '../ops/ProjectsPage';
import LeadForm from './LeadForm';
import { IntentBadge, StageBadge } from './LeadsPage';

export default function LeadDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const can = useCan();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useSalesMeta();
  const lead = useQuery({ queryKey: ['lead', id], queryFn: () => get<LeadDetail>(`/sales/leads/${id}`) });
  const [editing, setEditing] = useState(false);
  const [startingProject, setStartingProject] = useState(false);
  const [lostFor, setLostFor] = useState<string | null>(null);
  const [lostReason, setLostReason] = useState('');
  const [closing, setClosing] = useState(false);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['lead', id] });
    qc.invalidateQueries({ queryKey: ['leads'] });
  };

  const stage = useMutation({
    mutationFn: (b: { stageId: string; lostReason?: string }) => post(`/sales/leads/${id}/stage`, b),
    onSuccess: () => { refresh(); setLostFor(null); toast('ok', 'Stage updated'); },
    onError: (e) => toast('err', (e as Error).message),
  });
  const assign = useMutation({
    mutationFn: (assignedToId: string | null) => post(`/sales/leads/${id}/assign`, { assignedToId }),
    onSuccess: () => { refresh(); toast('ok', 'Lead reassigned'); },
    onError: (e) => toast('err', (e as Error).message),
  });
  const remove = useMutation({
    mutationFn: () => del(`/sales/leads/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['leads'] }); qc.invalidateQueries({ queryKey: ['usage'] }); toast('ok', 'Lead deleted'); nav('/sales/leads'); },
  });

  if (lead.isError) return <Card className="mx-auto max-w-lg p-10 text-center text-slate-600">This lead doesn't exist or you don't have access to it. <Link className="text-brand-600 underline" to="/sales/leads">Back to leads</Link></Card>;
  if (!lead.data || !meta) return <Spinner />;
  const l = lead.data;
  const fu = followUpLabel(l.nextFollowUpAt);

  function changeStage(stageId: string) {
    const s = meta!.stages.find((x) => x.id === stageId)!;
    if (s.kind === 'LOST') { setLostReason(''); setLostFor(stageId); }
    else if (s.kind === 'WON') setClosing(true); // winning goes through Close order, so the value and papers are recorded
    else stage.mutate({ stageId });
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <Link to="/sales/leads" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Leads</Link>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-slate-900">{l.name}</h1>
            <IntentBadge intent={l.intent} />
            <StageBadge stage={l.stage} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            <span className="font-mono">{l.code}</span> · added {fmtDate(l.createdAt)}{l.createdBy && ` by ${l.createdBy.name}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('leads.edit') && l.stage.kind === 'OPEN' && !l.closurePending && <Button onClick={() => setClosing(true)}><Handshake className="size-4" /> Close order</Button>}
          <Button variant="secondary" onClick={() => startCall(l)}><Phone className="size-4" /> Call</Button>
          <a href={waLink(l.phone)} target="_blank" rel="noreferrer"><Button variant="secondary"><MessageCircle className="size-4" /> WhatsApp</Button></a>
          {can('leads.edit') && <Button variant="secondary" onClick={() => setEditing(true)}><PencilLine className="size-4" /> Edit</Button>}
          {can('leads.delete') && <Button variant="danger" title="Delete lead" onClick={() => confirm(`Delete ${l.code} ${l.name}? Its history is deleted too. This cannot be undone.`) && remove.mutate()}><Trash2 className="size-4" /></Button>}
        </div>
      </div>

      {/* Stage path */}
      <div className="flex gap-1 overflow-x-auto pb-1">
        {meta.stages.map((s) => {
          const current = s.id === l.stageId;
          return (
            <button
              key={s.id}
              disabled={!can('leads.edit') || current || stage.isPending || l.closurePending}
              onClick={() => changeStage(s.id)}
              title={current ? 'Current stage' : `Move to ${s.name}`}
              className={cx(
                'shrink-0 rounded-md border px-3 py-1.5 text-xs font-medium transition',
                current ? cx(stageColor(s.color).badge, 'border-transparent ring-2 ring-offset-1 ring-brand-500') : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-700 disabled:hover:border-slate-200 disabled:hover:text-slate-600',
              )}
            >
              {s.name}
            </button>
          );
        })}
      </div>

      {l.stage.kind === 'WON' && me?.modules?.includes('operations') && (l.project || can('projects.manage')) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <Briefcase className="size-4 shrink-0" />
          {l.project ? (
            <span className="flex-1">Handed over to operations as project <Link to={`/ops/projects/${l.project.id}`} className="font-medium underline">{l.project.code}</Link> <Badge color={PROJECT_STATUS[l.project.status].color}>{PROJECT_STATUS[l.project.status].label}</Badge></span>
          ) : (
            <><span className="flex-1">This order has no project yet.</span><Button onClick={() => setStartingProject(true)}>Start project</Button></>
          )}
        </div>
      )}
      {startingProject && <NewProjectModal leadId={l.id} onClose={() => setStartingProject(false)} />}

      {l.closurePending && (
        <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          <Hourglass className="mt-0.5 size-4 shrink-0" />
          <div>The order is waiting for approval. The lead moves to won once an approver says yes; until then its stage can't be changed. <Link to="/sales/approvals" className="font-medium underline">See approvals</Link></div>
        </div>
      )}

      {l.duplicates.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            Same phone number as:{' '}
            {l.duplicates.map((d, i) => (
              <span key={d.id}>{i > 0 && ', '}<Link to={`/sales/leads/${d.id}`} className="font-medium underline">{d.code} {d.name}</Link> ({d.stage.name})</span>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left: details */}
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="mb-4 font-semibold">Details</h2>
            <dl className="space-y-3 text-sm">
              <Row icon={Phone} label="Phone">{l.phone}{l.altPhone && <span className="text-slate-500"> · {l.altPhone}</span>}</Row>
              {l.email && <Row icon={Mail} label="Email"><a className="text-brand-700 hover:underline" href={`mailto:${l.email}`}>{l.email}</a></Row>}
              <Row icon={MapPin} label="Location">{[l.address, l.city, l.pincode].filter(Boolean).join(', ') || '—'}{l.region && <span className="text-slate-500"> · {l.region.name}</span>}</Row>
              <Row icon={Sparkles} label="Requirement">{l.requirement || '—'}</Row>
              <Grid items={[['Source', l.source?.name], ['Segment', l.segment], ['Est. value', l.estimatedValue != null ? inr(l.estimatedValue) : null], ['Last activity', l.lastActivityAt ? fmtDate(l.lastActivityAt) : null]]} />
              {meta.fields.length > 0 && <Grid items={meta.fields.map((f) => [f.label, showCustom(f, l.custom?.[f.key])])} />}
              {l.lostReason && <Row icon={AlertTriangle} label="Lost reason">{l.lostReason}</Row>}
            </dl>
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Owner & follow-up</h2>
            <Field label="Assigned to">
              {can('leads.assign') ? (
                <Select value={l.assignedToId ?? ''} onChange={(e) => assign.mutate(e.target.value || null)} disabled={assign.isPending}>
                  <option value="">Unassigned</option>
                  {meta.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  {l.assignedTo && !meta.users.some((u) => u.id === l.assignedToId) && <option value={l.assignedToId!}>{l.assignedTo.name} (deactivated)</option>}
                </Select>
              ) : (
                <div className="flex items-center gap-2 text-sm"><UserRound className="size-4 text-slate-400" />{l.assignedTo?.name ?? 'Unassigned'}</div>
              )}
            </Field>
            <div className="mt-4 text-sm">
              <div className="mb-1 font-medium text-slate-700">Next follow-up</div>
              {fu ? <Badge color={fu.tone}>{fu.text}</Badge> : <span className="text-slate-500">None set. Set one when you log a call.</span>}
            </div>
          </Card>

          {me?.modules?.includes('sales') && <VisitsCard lead={l} />}
          <QuotesCard lead={l} />
          <TasksCard lead={l} onChange={refresh} />
        </div>

        {/* Right: log + timeline */}
        <div className="space-y-6 lg:col-span-2">
          {can('leads.edit') && <LogActivity lead={l} onDone={refresh} />}
          <Card className="p-5">
            <h2 className="mb-4 font-semibold">History</h2>
            <Timeline items={l.activities} />
          </Card>
        </div>
      </div>

      {editing && <LeadForm lead={l} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); toast('ok', 'Lead updated'); }} />}

      {closing && <CloseOrderModal lead={l} onClose={() => setClosing(false)} onDone={refresh} />}
      <Modal open={!!lostFor} title="Why was this lead lost?" onClose={() => setLostFor(null)}
        footer={<><Button variant="secondary" onClick={() => setLostFor(null)}>Cancel</Button><Button loading={stage.isPending} onClick={() => stage.mutate({ stageId: lostFor!, lostReason: lostReason || undefined })}>Mark as lost</Button></>}>
        <Field label="Reason" hint="Helps you see later why deals are lost.">
          <Input list="lost-reasons" autoFocus value={lostReason} onChange={(e) => setLostReason(e.target.value)} />
          <datalist id="lost-reasons">
            {['Price too high', 'Went with competitor', 'Not interested any more', 'Budget not available', 'Site not suitable', 'Could not reach'].map((r) => <option key={r} value={r} />)}
          </datalist>
        </Field>
      </Modal>
    </div>
  );
}

function LogActivity({ lead, onDone }: { lead: LeadDetail; onDone: () => void }) {
  const toast = useToast();
  const { data: meta } = useSalesMeta();
  const [type, setType] = useState<'CALL' | 'VISIT' | 'NOTE'>('CALL');
  const [outcome, setOutcome] = useState('');
  const [remark, setRemark] = useState('');
  const [next, setNext] = useState(toLocalInput(lead.nextFollowUpAt));
  const [intent, setIntent] = useState<Intent>(lead.intent);
  const [stageId, setStageId] = useState('');

  const save = useMutation({
    mutationFn: () =>
      post(`/sales/leads/${lead.id}/activities`, {
        type,
        outcome: type === 'NOTE' ? undefined : outcome || undefined,
        remark: remark.trim() || undefined,
        nextFollowUpAt: fromLocalInput(next),
        intent: intent !== lead.intent ? intent : undefined,
        stageId: stageId || undefined,
      }),
    onSuccess: () => { setRemark(''); setOutcome(''); setStageId(''); toast('ok', type === 'CALL' ? 'Call logged' : type === 'VISIT' ? 'Visit logged' : 'Note added'); onDone(); },
  });

  // Quick follow-up buttons: later today, tomorrow 10am, in 3 days, next week.
  const quick = (days: number, hour = 10) => {
    const d = new Date();
    if (days === 0) d.setHours(d.getHours() + 2, 0, 0, 0);
    else { d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); }
    setNext(toLocalInput(d.toISOString()));
  };

  const tabs = [
    { k: 'CALL' as const, label: 'Log call', icon: PhoneCall },
    { k: 'VISIT' as const, label: 'Log visit', icon: Footprints },
    { k: 'NOTE' as const, label: 'Add note', icon: StickyNote },
  ];

  return (
    <Card className="p-5">
      <div className="mb-4 flex gap-1 rounded-lg bg-slate-100 p-1">
        {tabs.map((t) => (
          <button key={t.k} onClick={() => setType(t.k)} className={cx('flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium', type === t.k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}>
            <t.icon className="size-4" /> {t.label}
          </button>
        ))}
      </div>
      <div className="space-y-3">
        {type === 'CALL' && (
          <div className="flex flex-wrap gap-1.5">
            {CALL_OUTCOMES.map((o) => (
              <button key={o} onClick={() => setOutcome(outcome === o ? '' : o)} className={cx('rounded-full border px-3 py-1 text-xs', outcome === o ? 'border-brand-500 bg-brand-600 text-white' : 'border-slate-200 text-slate-700 hover:bg-slate-50')}>{o}</button>
            ))}
          </div>
        )}
        <textarea
          value={remark}
          onChange={(e) => setRemark(e.target.value)}
          rows={3}
          placeholder={type === 'NOTE' ? 'Write a note…' : 'What happened? What did the customer say?'}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Next follow-up">
            <Input type="datetime-local" value={next} onChange={(e) => setNext(e.target.value)} />
            <div className="mt-1 flex flex-wrap gap-x-2 text-xs">
              <button className="text-brand-600 hover:underline" onClick={() => quick(0)}>In 2 hrs</button>
              <button className="text-brand-600 hover:underline" onClick={() => quick(1)}>Tomorrow</button>
              <button className="text-brand-600 hover:underline" onClick={() => quick(3)}>3 days</button>
              <button className="text-brand-600 hover:underline" onClick={() => quick(7)}>1 week</button>
              {next && <button className="text-slate-500 hover:underline" onClick={() => setNext('')}>None</button>}
            </div>
          </Field>
          <Field label="Intent">
            <Select value={intent} onChange={(e) => setIntent(e.target.value as Intent)}>
              <option value="HOT">Hot</option><option value="WARM">Warm</option><option value="COLD">Cold</option>
            </Select>
          </Field>
          <Field label="Move to stage">
            <Select value={stageId} onChange={(e) => setStageId(e.target.value)}>
              <option value="">Keep “{lead.stage.name}”</option>
              {meta?.stages.filter((s) => s.id !== lead.stageId && s.kind === 'OPEN').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
        </div>
        <ErrorText error={save.error} />
        <div className="flex justify-end">
          <Button loading={save.isPending} disabled={!remark.trim() && !outcome} onClick={() => save.mutate()}>Save</Button>
        </div>
      </div>
    </Card>
  );
}

const ACT: Record<Activity['type'], { icon: typeof Phone; color: string; label: string }> = {
  CREATED: { icon: Plus, color: 'bg-slate-100 text-slate-600', label: 'Lead created' },
  NOTE: { icon: StickyNote, color: 'bg-amber-50 text-amber-700', label: 'Note' },
  CALL: { icon: PhoneCall, color: 'bg-blue-50 text-blue-700', label: 'Call' },
  VISIT: { icon: Footprints, color: 'bg-emerald-50 text-emerald-700', label: 'Visit' },
  STAGE: { icon: ArrowRightLeft, color: 'bg-violet-50 text-violet-700', label: 'Stage changed' },
  ASSIGN: { icon: UserRound, color: 'bg-indigo-50 text-indigo-700', label: 'Assigned' },
  EDIT: { icon: FilePenLine, color: 'bg-slate-100 text-slate-600', label: 'Details edited' },
  QUOTE: { icon: FileText, color: 'bg-indigo-50 text-indigo-700', label: 'Quote' },
};

function describe(a: Activity) {
  const d = a.data ?? {};
  if (a.type === 'STAGE') return <>Moved from <b>{d.from}</b> to <b>{d.to}</b>{d.lostReason && <> · reason: {d.lostReason}</>}</>;
  if (a.type === 'ASSIGN') return <>Assigned to <b>{d.to}</b>{d.auto && ' automatically'}{d.bulk && ' (bulk)'}</>;
  if (a.type === 'EDIT') return <>Changed {(d.fields ?? []).map((f: string) => (f === 'custom' ? 'more details' : f)).join(', ')}</>;
  if (a.type === 'QUOTE') return d.quoteId && d.event !== 'deleted' ? <Link to={`/sales/quotes/${d.quoteId}`} className="hover:underline">{a.remark}</Link> : a.remark;
  if (a.type === 'CREATED') return d.imported ? 'Imported from a file' : 'Lead created';
  return ACT[a.type].label + (a.outcome ? `: ${a.outcome}` : '');
}

function Timeline({ items }: { items: Activity[] }) {
  if (!items.length) return <p className="text-sm text-slate-500">Nothing yet.</p>;
  return (
    <ol className="relative space-y-5 before:absolute before:bottom-2 before:left-4 before:top-2 before:w-px before:bg-slate-200">
      {items.map((a) => {
        const s = ACT[a.type];
        return (
          <li key={a.id} className="relative flex gap-3">
            <div className={cx('z-10 grid size-8 shrink-0 place-items-center rounded-full ring-4 ring-white', s.color)}><s.icon className="size-4" /></div>
            <div className="min-w-0 flex-1 pt-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="text-slate-800">{describe(a)}</span>
                <span className="text-xs text-slate-400">{fmtDate(a.createdAt)}{a.user && ` · ${a.user.name}`}</span>
              </div>
              {a.remark && a.type !== 'QUOTE' && <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{a.remark}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function VisitsCard({ lead }: { lead: LeadDetail }) {
  const [scheduling, setScheduling] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Visits</h2>
        <Button variant="ghost" onClick={() => setScheduling(true)}><Plus className="size-4" /> Schedule</Button>
      </div>
      {!lead.visits.length && <p className="text-sm text-slate-500">No visits yet.</p>}
      <ul className="space-y-1">
        {lead.visits.map((v) => (
          <li key={v.id}>
            <button onClick={() => setViewing(v.id)} className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-50">
              <span>
                <span className="font-medium">{v.purpose}</span>
                <span className="block text-xs text-slate-500">{fmtDate(v.checkInAt ?? v.scheduledAt)}{v.assignedTo && ` · ${v.assignedTo.name}`}{v.photos.length > 0 && ` · ${v.photos.length} photo${v.photos.length > 1 ? 's' : ''}`}</span>
              </span>
              <VisitStatusBadge v={v} />
            </button>
          </li>
        ))}
      </ul>
      {lead.siteLat != null && (
        <a href={mapLink(lead.siteLat, lead.siteLng!)} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-brand-600 hover:underline"><MapPin className="size-3.5" /> Site location on map</a>
      )}
      <ScheduleVisitModal open={scheduling} onClose={() => setScheduling(false)} lead={lead} />
      <VisitDetailModal id={viewing} onClose={() => setViewing(null)} />
    </Card>
  );
}

function QuotesCard({ lead }: { lead: LeadDetail }) {
  const can = useCan();
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Quotes</h2>
        {can('quotes.create') && <Link to={`/sales/quotes/new?leadId=${lead.id}`}><Button variant="ghost"><Plus className="size-4" /> New</Button></Link>}
      </div>
      {!lead.quotes.length && <p className="text-sm text-slate-500">No quotes yet.</p>}
      <ul className="space-y-2">
        {lead.quotes.map((q) => (
          <li key={q.id}>
            <Link to={`/sales/quotes/${q.id}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
              <span><span className="font-mono text-xs font-medium">{q.number}</span> <Badge color={STATUS[q.status].color}>{STATUS[q.status].label}</Badge></span>
              <span className="tabular-nums text-slate-700">{money(q.total)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function TasksCard({ lead, onChange }: { lead: LeadDetail; onChange: () => void }) {
  const can = useCan();
  const { data: me } = useMe();
  const { data: meta } = useSalesMeta();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', dueAt: '', assignedToId: '' });
  const done = () => { onChange(); qc.invalidateQueries({ queryKey: ['tasks'] }); };

  const create = useMutation({
    mutationFn: () => post('/tasks', { title: form.title, dueAt: fromLocalInput(form.dueAt), assignedToId: form.assignedToId || undefined, leadId: lead.id }),
    onSuccess: () => { setOpen(false); done(); },
  });
  const toggle = useMutation({ mutationFn: (t: Task) => patch(`/tasks/${t.id}`, { status: t.status === 'OPEN' ? 'DONE' : 'OPEN' }), onSuccess: done });

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Tasks</h2>
        <Button variant="ghost" onClick={() => { create.reset(); setForm({ title: '', dueAt: '', assignedToId: '' }); setOpen(true); }}><Plus className="size-4" /> Add</Button>
      </div>
      {!lead.tasks.length && <p className="text-sm text-slate-500">No tasks for this lead.</p>}
      <ul className="space-y-2">
        {lead.tasks.map((t) => {
          const mine = t.assignedTo.id === me?.id || t.createdBy?.id === me?.id;
          return (
            <li key={t.id} className="flex items-start gap-2 text-sm">
              <button disabled={!mine} onClick={() => toggle.mutate(t)} className="mt-0.5 text-slate-400 hover:text-brand-600 disabled:cursor-default" title={t.status === 'OPEN' ? 'Mark done' : 'Reopen'}>
                {t.status === 'DONE' ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Circle className="size-4" />}
              </button>
              <div className={cx(t.status === 'DONE' && 'text-slate-400 line-through')}>
                {t.title}
                <div className="text-xs text-slate-500 no-underline">{t.assignedTo.name}{t.dueAt && ` · due ${fmtDate(t.dueAt)}`}</div>
              </div>
            </li>
          );
        })}
      </ul>
      <Modal open={open} title="New task" onClose={() => setOpen(false)}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} onClick={() => create.mutate()}>Add task</Button></>}>
        <Field label="What needs doing?"><Input autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Send quotation" /></Field>
        <Field label="Due"><Input type="datetime-local" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></Field>
        {can('tasks.assign') && (
          <Field label="For">
            <Select value={form.assignedToId} onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}>
              <option value="">Me</option>
              {meta?.users.filter((u) => u.id !== me?.id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
        )}
        <ErrorText error={create.error} />
      </Modal>
    </Card>
  );
}

function Row({ icon: Icon, label, children }: { icon: typeof Phone; label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-slate-400" />
      <div className="min-w-0"><dt className="text-xs text-slate-500">{label}</dt><dd className="text-slate-800">{children}</dd></div>
    </div>
  );
}

function Grid({ items }: { items: [string, string | null | undefined][] }) {
  return (
    <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3">
      {items.map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="text-slate-800">{v || '—'}</dd></div>)}
    </div>
  );
}

type Doc = { name: string; key: string | null; file?: string; busy?: boolean };

/** Customer said yes: pick the agreed quote, attach the papers, and either win it now or send it for approval. */
function CloseOrderModal({ lead, onClose, onDone }: { lead: LeadDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['closure-settings'], queryFn: () => get<{ closureApproval: boolean; closureDocs: string[] }>('/sales/closure-settings') });
  const usable = lead.quotes.filter((q) => q.status === 'APPROVED' || q.status === 'SENT' || q.status === 'ACCEPTED');
  const [quoteId, setQuoteId] = useState(usable.find((q) => q.status === 'ACCEPTED')?.id ?? usable[0]?.id ?? '');
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [note, setNote] = useState('');
  if (settings.data && !docs) setDocs([...settings.data.closureDocs.map((name) => ({ name, key: null })), ...(settings.data.closureDocs.length ? [] : [{ name: 'Purchase order', key: null }])]);

  const upload = async (i: number, f: File) => {
    setDocs((d) => d!.map((x, j) => (j === i ? { ...x, busy: true } : x)));
    try {
      const key = await uploadDocument(f);
      setDocs((d) => d!.map((x, j) => (j === i ? { ...x, key, file: f.name, busy: false } : x)));
    } catch (e) {
      toast('err', (e as Error).message);
      setDocs((d) => d!.map((x, j) => (j === i ? { ...x, busy: false } : x)));
    }
  };
  const required = new Set(settings.data?.closureApproval ? settings.data.closureDocs : []);
  const missing = (docs ?? []).filter((d) => required.has(d.name) && !d.key);
  const close = useMutation({
    mutationFn: () => post<{ pending: boolean }>(`/sales/leads/${lead.id}/close-order`, {
      quoteId: quoteId || undefined,
      documents: (docs ?? []).filter((d) => d.key && d.name.trim()).map((d) => ({ name: d.name.trim(), key: d.key })),
      note: note.trim() || undefined,
    }),
    onSuccess: (r) => {
      toast('ok', r.pending ? 'Sent for approval' : 'Order closed. The lead is won.');
      ['quotes', 'quote', 'approvals', 'approvals-count', 'targets', 'incentives'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onDone();
      onClose();
    },
  });

  return (
    <Modal open wide title="Close the order" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={close.isPending} disabled={!settings.data || missing.length > 0 || (docs ?? []).some((d) => d.busy)} onClick={() => close.mutate()}>{settings.data?.closureApproval ? 'Send for approval' : 'Close order'}</Button></>}>
      {!settings.data || !docs ? <Spinner /> : (
        <>
          <p className="text-sm text-slate-600">{settings.data.closureApproval ? 'An approver checks the documents; the lead becomes won when they approve.' : 'The lead becomes won straight away.'} The quote's total and kW count towards targets and incentives.</p>
          <Field label="Agreed quote" hint={usable.length ? 'The quote is marked as accepted.' : 'No sent quote on this lead. The order is closed without a value.'}>
            <Select value={quoteId} onChange={(e) => setQuoteId(e.target.value)}>
              <option value="">No quote</option>
              {usable.map((q) => <option key={q.id} value={q.id}>{q.number}{q.title && ` · ${q.title}`} · {money(q.total)}</option>)}
            </Select>
          </Field>
          <div>
            <div className="mb-1.5 text-sm font-medium text-slate-700">Documents</div>
            <div className="space-y-2">
              {docs.map((d, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  {required.has(d.name) ? <span className="w-48 text-sm">{d.name} <span className="text-red-600">*</span></span>
                    : <div className="w-48 shrink-0"><Input aria-label={`Document ${i + 1} name`} placeholder="Document name" value={d.name} onChange={(e) => setDocs(docs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></div>}
                  {d.key ? (
                    <button onClick={() => openFile(d.key!)} className="flex items-center gap-1.5 text-sm text-brand-700 hover:underline"><CheckCircle2 className="size-4 text-emerald-600" /> {d.file ?? 'Attached'}</button>
                  ) : (
                    <label className={cx('flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:border-brand-400 hover:text-brand-700', d.busy && 'pointer-events-none opacity-60')}>
                      <Paperclip className="size-4" /> {d.busy ? 'Uploading…' : 'Attach PDF or photo'}
                      <input type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(i, f); }} />
                    </label>
                  )}
                  {(d.key || !required.has(d.name)) && (
                    <button aria-label={`Remove ${d.name || 'document'}`} onClick={() => setDocs(required.has(d.name) ? docs.map((x, j) => (j === i ? { ...x, key: null, file: undefined } : x)) : docs.filter((_, j) => j !== i))} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"><X className="size-4" /></button>
                  )}
                </div>
              ))}
              <Button variant="ghost" onClick={() => setDocs([...docs, { name: '', key: null }])}><Plus className="size-4" /> Another document</Button>
            </div>
          </div>
          <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Payment terms, install date, anything the approver should know" /></Field>
          {missing.length > 0 && <p className="text-sm text-amber-800">Still to attach: {missing.map((m) => m.name).join(', ')}</p>}
          <ErrorText error={close.error} />
        </>
      )}
    </Modal>
  );
}
