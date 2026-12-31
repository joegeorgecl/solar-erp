import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowLeft, FileText, Sun, Zap, Receipt, ClipboardList, Upload, Eye, Calculator, Printer, ArrowRightLeft, CheckCircle2, Circle, FilePenLine, Mail, MapPin, MessageCircle, PencilLine, Phone, PhoneCall, Plus, StickyNote, Trash2, UserRound, Footprints, Sparkles, Handshake, Hourglass, Paperclip, X, Briefcase,
} from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Select, Spinner, cx, fmtDate, inr, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { useCan, useMe } from '../../lib/auth';
import { CALL_OUTCOMES, followUpLabel, fromLocalInput, productLabel, showCustom, stageColor, toLocalInput, useSalesMeta, waLink, type Activity, type CustomFieldDef, type Intent, type LeadDetail, type Task, filesOnLead, type ChecklistDoc } from '../../lib/sales';
import CustomFieldInput, { toFormValue } from './CustomFieldInput';
import { SectionBox } from '../../components/kseb';
import { FormViewModal } from '../../components/forms';
import type { FormResponse } from '../../lib/forms';
import { mapLink, openFile, uploadDocument } from '../../lib/field';
import { LocationActions, locationText, readLocation, SiteLocationInput } from '../../components/location';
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
  const [editing, setEditing] = useState<number | null>(null); // the form step to open at
  const [askingRoom, setAskingRoom] = useState(false);
  const [tab, setTab] = useState<'overview' | 'tools' | 'activity' | 'team'>('overview');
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
    mutationFn: (b: { assignedToId: string | null; role?: 'executive' | 'telecaller' | 'manager' }) => post(`/sales/leads/${id}/assign`, b),
    onSuccess: () => { refresh(); toast('ok', 'Saved'); },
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
          {can('leads.edit') && l.stage.kind !== 'LOST' && <Button variant="secondary" title="Ask for a place on a subsidy scheme whose places are used up" onClick={() => setAskingRoom(true)}>Subsidy room</Button>}
          <Button variant="secondary" onClick={() => startCall(l)}><Phone className="size-4" /> Call</Button>
          {me?.modules?.includes('whatsapp')
            ? <Link to={`/whatsapp?phone=${encodeURIComponent(l.phone)}&name=${encodeURIComponent(l.name)}&lead=${l.id}`}><Button variant="secondary" title="Open the chat in the WhatsApp inbox"><MessageCircle className="size-4" /> WhatsApp</Button></Link>
            : <a href={waLink(l.phone)} target="_blank" rel="noreferrer"><Button variant="secondary"><MessageCircle className="size-4" /> WhatsApp</Button></a>}
          {can('leads.edit') && <Button variant="secondary" onClick={() => setEditing(0)}><PencilLine className="size-4" /> Edit</Button>}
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
            Possible duplicate:{' '}
            {l.duplicates.map((d, i) => (
              <span key={d.id}>{i > 0 && ', '}<Link to={`/sales/leads/${d.id}`} className="font-medium underline">{d.code} {d.name}</Link> ({d.stage.name}; same {d.consumerNumber && d.consumerNumber === l.consumerNumber ? (d.phone === l.phone ? 'phone and consumer number' : 'consumer number') : 'phone'})</span>
            ))}
          </div>
        </div>
      )}

      <div className="flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1" role="tablist">
        {([['overview', 'Overview'], ['tools', 'Tools'], ['activity', 'Activity'], ['team', 'Team']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cx('rounded-lg px-4 py-2 text-sm font-medium', tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-6">
            <Card className="p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-semibold">Lead information</h2>
                {can('leads.edit') && <Button variant="ghost" onClick={() => setEditing(0)}><PencilLine className="size-4" /> Edit lead</Button>}
              </div>
              <dl className="space-y-3 text-sm">
                <Row icon={Phone} label="Phone">{l.phone}{l.altPhone && <span className="text-slate-500"> · {l.altPhone}</span>}</Row>
                {l.email && <Row icon={Mail} label="Email"><a className="text-brand-700 hover:underline" href={`mailto:${l.email}`}>{l.email}</a></Row>}
                <Row icon={MapPin} label="Location">{[l.address, l.city, l.district, l.state, l.pincode].filter(Boolean).join(', ') || dash}{l.region && <span className="text-slate-500"> · {l.region.name}</span>}</Row>
                <Row icon={Zap} label="KSEB consumer number">
                  {l.consumerNumber ? <div className="flex flex-wrap items-center gap-2"><span className="font-mono">{l.consumerNumber}</span><SectionBox value={l.consumerNumber} compact /></div> : <span className="text-slate-400">Not added yet</span>}
                </Row>
                <Row icon={Sparkles} label="Requirement">{l.requirement || dash}</Row>
                <Grid items={[['Source', l.source?.name], ['Est. value', l.estimatedValue != null ? inr(l.estimatedValue) : null], ['Sales executive', l.assignedTo?.name ?? 'Unassigned'], ['Telecaller', l.telecaller?.name ?? '—'], ['Manager', l.manager?.name ?? '—'], ['Last activity', l.lastActivityAt ? fmtDate(l.lastActivityAt) : null]]} />
                {l.lostReason && <Row icon={AlertTriangle} label="Lost reason">{l.lostReason}</Row>}
              </dl>
            </Card>
            <SiteLocationCard lead={l} />
            <BillingCard lead={l} onEdit={() => setEditing(2)} />
          </div>
          <div className="space-y-6">
            <SystemCard lead={l} onEdit={() => setEditing(1)} />
            <ExtraInfoCard lead={l} onSaved={refresh} />
          </div>
        </div>
      )}

      {tab === 'tools' && <ToolsPanel lead={l} onCloseOrder={() => setClosing(true)} onSaved={refresh} />}

      {tab === 'activity' && (
        <div className="space-y-6">
          {can('leads.edit') && <LogActivity lead={l} onDone={refresh} />}
          <Card className="p-5">
            <h2 className="mb-4 font-semibold">History</h2>
            <Timeline items={l.activities} />
          </Card>
        </div>
      )}

      {tab === 'team' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">People & follow-up</h2>
            <div className="space-y-3">
              {([['executive', 'Sales executive', l.assignedToId, l.assignedTo], ['telecaller', 'Telecaller', l.telecallerId, l.telecaller], ['manager', 'Manager', l.managerId, l.manager]] as const).map(([role, label, uid, who]) => (
                <Field key={role} label={label}>
                  {can('leads.assign') ? (
                    <Select value={uid ?? ''} onChange={(e) => assign.mutate({ assignedToId: e.target.value || null, role })} disabled={assign.isPending}>
                      <option value="">{role === 'executive' ? 'Unassigned' : 'Nobody'}</option>
                      {meta.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      {who && !meta.users.some((u) => u.id === uid) && <option value={uid!}>{who.name} (deactivated)</option>}
                    </Select>
                  ) : (
                    <div className="flex items-center gap-2 text-sm"><UserRound className="size-4 text-slate-400" />{who?.name ?? dash}</div>
                  )}
                </Field>
              ))}
            </div>
            <div className="mt-4 text-sm">
              <div className="mb-1 font-medium text-slate-700">Next follow-up</div>
              {fu ? <Badge color={fu.tone}>{fu.text}</Badge> : <span className="text-slate-500">None set. Set one when you log a call.</span>}
            </div>
            {l.createdBy && <p className="mt-4 text-sm text-slate-500">Added by {l.createdBy.name} on {fmtDate(l.createdAt)}</p>}
          </Card>
          <TasksCard lead={l} onChange={refresh} />
        </div>
      )}

      {editing !== null && <LeadForm lead={l} startStep={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast('ok', 'Lead updated'); }} />}

      {askingRoom && <SubsidyRoomModal lead={l} onClose={() => setAskingRoom(false)} />}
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
  if (a.type === 'ASSIGN') return <>{d.role ? <>{d.role} set to</> : <>Assigned to</>} <b>{d.to}</b>{d.auto && ' automatically'}{d.bulk && ' (bulk)'}</>;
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

/** An empty value: a faint dash, so filled-in values stand out. */
const dash = <span className="text-slate-300">—</span>;

function Row({ icon: Icon, label, children }: { icon: typeof Phone; label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-slate-400" />
      <div className="min-w-0"><dt className="mb-0.5 text-xs text-slate-500">{label}</dt><dd className="text-slate-800">{children}</dd></div>
    </div>
  );
}

function Grid({ items }: { items: [string, string | null | undefined][] }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 border-t border-slate-100 pt-4">
      {items.map(([k, v]) => <div key={k}><dt className="mb-0.5 text-xs text-slate-500">{k}</dt><dd className="text-slate-800">{v || dash}</dd></div>)}
    </div>
  );
}

function CardHead({ icon: Icon, title, action }: { icon: typeof Phone; title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-semibold"><Icon className="size-4 text-brand-600" /> {title}</h2>
      {action}
    </div>
  );
}

/** Panel, inverter and what the customer's site and system look like. */
function SystemCard({ lead: l, onEdit }: { lead: LeadDetail; onEdit: () => void }) {
  const can = useCan();
  return (
    <Card className="p-5">
      <CardHead icon={Sun} title="Solar system" action={can('leads.edit') && <Button variant="ghost" onClick={onEdit}><PencilLine className="size-4" /> Edit</Button>} />
      <div className="mb-4 flex items-center gap-4 rounded-xl bg-brand-50/60 px-4 py-3">
        <Zap className="size-8 text-brand-600" />
        <div>
          <div className="text-xs font-medium text-slate-500">System capacity</div>
          <div className="text-2xl font-bold text-slate-900">{l.capacityKw != null ? `${l.capacityKw} kW` : '—'}</div>
        </div>
        <div className="ml-auto text-right text-sm text-slate-600">{[l.systemType, l.segment].filter(Boolean).join(' · ') || 'Type not set'}</div>
      </div>
      <dl className="mb-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <Product label="Panel" p={l.panelProduct} brand={l.panelBrand} />
        <Product label="Inverter" p={l.inverterProduct} brand={l.inverterBrand} />
        {l.batteryBrand && <Product label="Battery" p={null} brand={l.batteryBrand} />}
      </dl>
      <dl className="text-sm">
        <Grid items={[
          ['Roof type', l.roofType], ['Monthly bill', l.monthlyBill != null ? `${inr(l.monthlyBill)}/month` : null],
          ['Monthly units', l.monthlyUnits != null ? `${l.monthlyUnits.toLocaleString('en-IN')} kWh` : null], ['Subsidy', l.subsidy],
          ['Loan needed', l.loanNeeded == null ? null : l.loanNeeded ? 'Yes' : 'No'], ['Connection type', l.segment],
        ]} />
      </dl>
    </Card>
  );
}

function Product({ label, p, brand }: { label: string; p: LeadDetail['panelProduct']; brand: string | null }) {
  return (
    <div className="rounded-lg border border-slate-200 px-3 py-2">
      <dt className="mb-0.5 text-xs text-slate-500">{label}{brand && <> · <span className="font-medium text-slate-700">{brand}</span></>}</dt>
      <dd className={cx('font-medium', p ? 'text-slate-900' : 'text-slate-400')}>{p ? productLabel(p) : brand ? 'Brand only, no product yet' : 'Not selected'}</dd>
      {p && <dd className="text-xs text-slate-500">{inr(p.price)}</dd>}
    </div>
  );
}

function BillingCard({ lead: l, onEdit }: { lead: LeadDetail; onEdit: () => void }) {
  const can = useCan();
  return (
    <Card className="p-5">
      <CardHead icon={Receipt} title="Customer GST" action={can('leads.edit') && <Button variant="ghost" onClick={onEdit}><PencilLine className="size-4" /> Edit</Button>} />
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div><dt className="mb-0.5 text-xs text-slate-500">Customer code</dt><dd className={cx(l.customerCode ? 'font-mono text-slate-900' : 'text-slate-400')}>{l.customerCode ?? 'Given when the order closes'}</dd></div>
        <div><dt className="mb-0.5 text-xs text-slate-500">GST category</dt><dd className="text-slate-800">{l.gstCategory || dash}</dd></div>
        <div className="col-span-2"><dt className="mb-0.5 text-xs text-slate-500">GSTIN</dt><dd className="font-mono text-slate-800">{l.gstin || dash}</dd></div>
      </dl>
    </Card>
  );
}

const groupOf = (f: CustomFieldDef) => f.group?.trim() || 'More details';
const filled = (v: unknown) => v !== undefined && v !== null && v !== '';

/** Company-defined fields, one tab per group, with how many are filled. Calculated fields are worked out by the server. */
function ExtraInfoCard({ lead: l, onSaved }: { lead: LeadDetail; onSaved: () => void }) {
  const { data: meta } = useSalesMeta();
  const can = useCan();
  const fields = meta?.fields ?? [];
  const groups = [...new Set(fields.map(groupOf))];
  const [active, setActive] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  if (!fields.length) {
    return (
      <Card className="p-5">
        <CardHead icon={ClipboardList} title="Additional information" />
        <p className="text-sm text-slate-500">No extra fields yet. Add them, including calculated fields, in Sales settings → Lead fields.</p>
      </Card>
    );
  }
  const group = active && groups.includes(active) ? active : groups[0];
  const typed = fields.filter((f) => f.type !== 'CALCULATED');
  const done = typed.filter((f) => filled(l.custom?.[f.key])).length;
  const shown = fields.filter((f) => groupOf(f) === group);
  return (
    <Card className="p-5">
      <CardHead icon={ClipboardList} title="Additional information" action={<span className="text-xs font-medium text-slate-500">{done} of {typed.length} filled</span>} />
      {groups.length > 1 && (
        <div className="mb-3 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
          {groups.map((g) => {
            const gf = typed.filter((f) => groupOf(f) === g);
            return (
              <button key={g} onClick={() => setActive(g)} className={cx('-mb-px shrink-0 border-b-2 px-3 py-2 text-sm', g === group ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
                {g}{gf.length > 0 && <span className="text-xs text-slate-400"> {gf.filter((f) => filled(l.custom?.[f.key])).length}/{gf.length}</span>}
              </button>
            );
          })}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-3 text-sm">
        {shown.map((f) => {
          const v = f.type === 'CALCULATED' ? l.calculated?.[f.key] : l.custom?.[f.key];
          return (
            <div key={f.id} className={cx(f.type === 'CALCULATED' && 'rounded-lg bg-slate-50 px-2 py-1')}>
              <dt className="flex items-center gap-1 text-xs text-slate-500">
                {f.label}
                {f.type === 'CALCULATED' && <span title={`Calculated: ${f.formula ?? ''}`}><Calculator className="size-3 text-brand-600" aria-label="Calculated" /></span>}
              </dt>
              <dd className="text-slate-800">{showCustom(f, v)}</dd>
            </div>
          );
        })}
      </dl>
      {can('leads.edit') && shown.some((f) => f.type !== 'CALCULATED') && (
        <div className="mt-3 flex justify-end"><Button variant="ghost" onClick={() => setEditingGroup(group)}><PencilLine className="size-4" /> Edit {group.toLowerCase()}</Button></div>
      )}
      {editingGroup && <GroupEditModal lead={l} group={editingGroup} onClose={() => setEditingGroup(null)} onSaved={onSaved} />}
    </Card>
  );
}

function GroupEditModal({ lead, group, onClose, onSaved }: { lead: LeadDetail; group: string; onClose: () => void; onSaved: () => void }) {
  const { data: meta } = useSalesMeta();
  const toast = useToast();
  const fields = (meta?.fields ?? []).filter((f) => groupOf(f) === group && f.type !== 'CALCULATED');
  const [values, setValues] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.key, toFormValue(lead.custom?.[f.key])])));
  const save = useMutation({
    mutationFn: () => patch(`/sales/leads/${lead.id}`, {
      custom: Object.fromEntries(fields.map((f) => { const v = values[f.key]; return [f.key, f.type === 'CHECKBOX' ? v === true : typeof v === 'string' && v.trim() ? v.trim() : null]; })),
    }),
    onSuccess: () => { toast('ok', 'Saved'); onSaved(); onClose(); },
  });
  return (
    <Modal open wide title={group} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => <CustomFieldInput key={f.id} field={f} value={values[f.key]} onChange={(v) => setValues({ ...values, [f.key]: v })} />)}
      </div>
      <ErrorText error={save.error} />
    </Modal>
  );
}

type Tone = 'slate' | 'amber' | 'green' | 'blue';
const TONE: Record<Tone, string> = { slate: 'bg-slate-100 text-slate-600', amber: 'bg-amber-50 text-amber-800', green: 'bg-emerald-50 text-emerald-700', blue: 'bg-sky-50 text-sky-700' };

/** The path from price to paperwork: pricing → site survey → proposal → order closure → documents. */
function ToolsPanel({ lead: l, onCloseOrder, onSaved }: { lead: LeadDetail; onCloseOrder: () => void; onSaved: () => void }) {
  const { data: meta } = useSalesMeta();
  const can = useCan();
  const [step, setStep] = useState(0);
  const [editingGroup, setEditingGroup] = useState(false);
  const surveys = l.visits.filter((v) => /survey/i.test(v.purpose));
  const survey = surveys.find((v) => v.status === 'COMPLETED') ?? surveys[0];
  const shared = l.quotes.find((q) => q.status === 'ACCEPTED') ?? l.quotes.find((q) => q.status === 'SENT') ?? l.quotes.find((q) => q.status === 'APPROVED');
  const closureFields = (meta?.fields ?? []).filter((f) => /order closure/i.test(groupOf(f)) && f.type !== 'CALCULATED');
  const closureFilled = closureFields.filter((f) => filled(l.custom?.[f.key])).length;
  const checklist = meta?.documents ?? [];
  const uploaded = checklist.filter((d) => filesOnLead(d, l.documents) >= d.files).length;
  const won = l.stage.kind === 'WON';

  const steps: { title: string; label: string; tone: Tone }[] = [
    { title: 'Pricing', ...(l.quotes.length ? { label: `${l.quotes.length} quote${l.quotes.length > 1 ? 's' : ''}`, tone: 'green' as Tone } : { label: 'No quote yet', tone: 'slate' as Tone }) },
    { title: 'Site survey', ...(!survey ? { label: 'Not started', tone: 'slate' as Tone } : survey.status === 'COMPLETED' ? { label: 'Completed', tone: 'green' as Tone } : { label: 'Scheduled', tone: 'blue' as Tone }) },
    { title: 'Proposal', ...(!shared ? { label: 'Not submitted', tone: 'slate' as Tone } : shared.status === 'ACCEPTED' ? { label: 'Accepted', tone: 'green' as Tone } : shared.status === 'SENT' ? { label: 'Shared', tone: 'blue' as Tone } : { label: 'Ready to share', tone: 'amber' as Tone }) },
    { title: 'Order closure', ...(won ? { label: 'Order closed', tone: 'green' as Tone } : l.closurePending ? { label: 'Awaiting approval', tone: 'blue' as Tone } : { label: closureFields.length ? `${closureFilled}/${closureFields.length} filled` : 'Open', tone: (closureFilled ? 'amber' : 'slate') as Tone }) },
    { title: 'Documents', label: `${uploaded}/${checklist.length} uploaded`, tone: checklist.length && uploaded === checklist.length ? 'green' : uploaded ? 'amber' : 'slate' },
  ];

  return (
    <div className="grid gap-6 xl:grid-cols-[260px_1fr]">
      <ol className="flex gap-2 overflow-x-auto pb-1 xl:block xl:space-y-2 xl:overflow-visible xl:pb-0">
        {steps.map((st, i) => (
          <li key={st.title} className="min-w-48 shrink-0 xl:min-w-0">
            <button onClick={() => setStep(i)} className={cx('flex w-full items-center gap-3 rounded-xl border bg-white px-3 py-3 text-left transition', i === step ? 'border-brand-500 ring-1 ring-brand-500' : 'border-slate-200 hover:border-slate-300')}>
              <span className={cx('grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold', st.tone === 'green' ? 'bg-emerald-500 text-white' : i === step ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600')}>
                {st.tone === 'green' ? <CheckCircle2 className="size-4" /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-slate-900">{st.title}</span>
                <span className={cx('mt-0.5 inline-block rounded px-1.5 py-0.5 text-xs', TONE[st.tone])}>{st.label}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>

      <div>
        {step === 0 && (
          <Card className="p-5">
            <CardHead icon={FileText} title="Pricing" action={can('quotes.create') && <Link to={`/sales/quotes/new?leadId=${l.id}`}><Button><Plus className="size-4" /> New quote</Button></Link>} />
            <div className="mb-4 rounded-xl bg-slate-50 px-4 py-3">
              <div className="text-xs font-medium text-slate-500">Price{l.capacityKw != null && ` · ${l.capacityKw} kW system`}</div>
              <div className="text-2xl font-bold text-slate-900">{shared ? money(shared.total) : l.quotes[0] ? money(l.quotes[0].total) : 'No quote yet'}</div>
            </div>
            <QuotesList lead={l} />
          </Card>
        )}
        {step === 1 && (
          <div className="space-y-3">
            {!surveys.length && <p className="rounded-lg bg-sky-50 px-4 py-3 text-sm text-sky-900">A site survey is a visit with the purpose "Site survey". Schedule one below; the person going checks in from the phone.</p>}
            <SurveyForms leadId={l.id} />
            <VisitsCard lead={l} />
          </div>
        )}
        {step === 2 && (
          <Card className="p-5">
            <CardHead icon={Printer} title="Proposal" />
            {!l.quotes.length ? <p className="text-sm text-slate-500">Build a quote first. The proposal is printed from it.</p> : (
              <ul className="space-y-2">
                {l.quotes.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                    <span><span className="font-mono text-xs font-medium">{q.number}</span> <Badge color={STATUS[q.status].color}>{STATUS[q.status].label}</Badge> <span className="tabular-nums text-slate-700">{money(q.total)}</span></span>
                    <span className="flex gap-2">
                      <Link to={`/sales/quotes/${q.id}`}><Button variant="ghost">Open</Button></Link>
                      <a href={`/print/quotes/${q.id}`} target="_blank" rel="noreferrer"><Button variant="secondary"><Printer className="size-4" /> Proposal PDF</Button></a>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {step === 3 && (
          <Card className="p-5">
            <CardHead icon={Handshake} title="Order closure"
              action={can('leads.edit') && l.stage.kind === 'OPEN' && !l.closurePending && <Button onClick={onCloseOrder}><Handshake className="size-4" /> Close order</Button>} />
            {won && <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">The order is closed{l.customerCode && <> · customer code <b className="font-mono">{l.customerCode}</b></>}.</p>}
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-slate-500">KSEB consumer number:</span>
              {l.consumerNumber ? <><span className="font-mono">{l.consumerNumber}</span><SectionBox value={l.consumerNumber} compact /></> : <span className="text-amber-700">Not added. Add it with Edit lead.</span>}
            </div>
            {l.closurePending && <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Waiting for an approver. <Link to="/sales/approvals" className="underline">See approvals</Link></p>}
            {closureFields.length ? (
              <>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  {closureFields.map((f) => <div key={f.id}><dt className="mb-0.5 text-xs text-slate-500">{f.label}{f.required && ' *'}</dt><dd className="text-slate-800">{showCustom(f, l.custom?.[f.key])}</dd></div>)}
                </dl>
                {can('leads.edit') && <div className="mt-3 flex justify-end"><Button variant="ghost" onClick={() => setEditingGroup(true)}><PencilLine className="size-4" /> Fill in</Button></div>}
                {editingGroup && <GroupEditModal lead={l} group={groupOf(closureFields[0])} onClose={() => setEditingGroup(false)} onSaved={onSaved} />}
              </>
            ) : <p className="text-sm text-slate-500">Want details such as consumer number or ownership change here? Add lead fields with the group "Order closure" in Sales settings.</p>}
          </Card>
        )}
        {step === 4 && (
          <Card className="p-5">
            <CardHead icon={Paperclip} title="Documents" action={<span className="text-xs font-medium text-slate-500">{uploaded} of {checklist.length} uploaded</span>} />
            <DocumentsList lead={l} />
          </Card>
        )}
      </div>
    </div>
  );
}

function QuotesList({ lead }: { lead: LeadDetail }) {
  if (!lead.quotes.length) return <p className="text-sm text-slate-500">No quotes yet.</p>;
  return (
    <ul className="space-y-1">
      {lead.quotes.map((q) => (
        <li key={q.id}>
          <Link to={`/sales/quotes/${q.id}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
            <span><span className="font-mono text-xs font-medium">{q.number}</span> <Badge color={STATUS[q.status].color}>{STATUS[q.status].label}</Badge>{q.title && <span className="text-slate-500"> · {q.title}</span>}</span>
            <span className="tabular-nums text-slate-700">{money(q.total)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The company's checklist (Aadhaar, electricity bill…) plus any other papers. A paper collected as several files
 * (two photos of a bill) gets one slot per file. Uploading again replaces that file.
 */
function DocumentsList({ lead }: { lead: LeadDetail }) {
  const { data: meta } = useSalesMeta();
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const checklist = meta?.documents ?? [];
  const extraNames = [...new Set(lead.documents.filter((d) => !checklist.some((c) => c.name === d.name)).map((d) => d.name))];
  const rows: ChecklistDoc[] = [
    ...checklist,
    ...extraNames.map((name) => ({ name, required: false, files: Math.max(...lead.documents.filter((d) => d.name === name).map((d) => d.part)) })),
  ];
  const locked = lead.closurePending || !can('leads.edit');
  const refresh = () => qc.invalidateQueries({ queryKey: ['lead', lead.id] });
  const slot = (name: string, part: number) => `${name}#${part}`;

  async function upload(name: string, part: number, f: File) {
    setBusy(slot(name, part));
    try {
      const key = await uploadDocument(f);
      await post(`/sales/leads/${lead.id}/documents`, { name, part, key, fileName: f.name });
      await refresh();
      toast('ok', `${name}${part > 1 ? ` (file ${part})` : ''} uploaded`);
      setOther('');
    } catch (e) {
      toast('err', (e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  const remove = useMutation({
    mutationFn: (id: string) => del(`/sales/leads/${lead.id}/documents/${id}`),
    onSuccess: () => refresh(),
    onError: (e) => toast('err', (e as Error).message),
  });

  const picker = (name: string, part: number, label: string) => (
    <label className={cx('flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:border-brand-400 hover:text-brand-700', (busy !== null || !name.trim()) && 'pointer-events-none opacity-60')}>
      <Upload className="size-4" /> {busy === slot(name.trim(), part) ? 'Uploading…' : label}
      <input type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload(name.trim(), part, file); }} />
    </label>
  );

  return (
    <div className="space-y-2">
      {!rows.length && <p className="text-sm text-slate-500">No checklist yet. Set the documents you collect in Sales settings → Order closure.</p>}
      {rows.map((r, i) => {
        const have = filesOnLead(r, lead.documents);
        const done = have >= r.files;
        const parts = Array.from({ length: r.files }, (_, k) => k + 1);
        return (
          <div key={r.name} className="rounded-lg border border-slate-200 px-3 py-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className={cx('grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold', done ? 'bg-emerald-500 text-white' : have ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600')}>{done ? <CheckCircle2 className="size-4" /> : i + 1}</span>
              <div className="min-w-0 flex-1 text-sm font-medium text-slate-900">
                {r.name}{r.required && <span className="text-red-600"> *</span>}
                {r.files > 1 && <span className="ml-2 text-xs font-normal text-slate-500">{have} of {r.files} files</span>}
              </div>
            </div>
            <div className="mt-1 space-y-1 pl-9">
              {parts.map((part) => {
                const doc = lead.documents.find((d) => d.name === r.name && d.part === part);
                return (
                  <div key={part} className="flex flex-wrap items-center gap-2">
                    <div className="min-w-40 flex-1 text-xs text-slate-500">
                      {r.files > 1 && <span className="mr-1 font-medium text-slate-700">{part === 1 ? 'First' : part === 2 ? 'Second' : `File ${part}`}:</span>}
                      {doc ? `${doc.fileName ?? 'File'} · ${fmtDate(doc.createdAt)}${doc.uploadedBy ? ` · ${doc.uploadedBy.name}` : ''}` : 'Not uploaded'}
                    </div>
                    {doc && <Button variant="ghost" onClick={() => openFile(doc.key)}><Eye className="size-4" /> View</Button>}
                    {!locked && picker(r.name, part, doc ? 'Replace' : 'Upload')}
                    {doc && !locked && <button aria-label={`Remove ${r.name}${r.files > 1 ? ` file ${part}` : ''}`} onClick={() => confirm(`Remove ${r.name}${r.files > 1 ? ` (file ${part})` : ''}?`) && remove.mutate(doc.id)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"><X className="size-4" /></button>}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {!locked && (
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <div className="w-64"><Input aria-label="Other document name" placeholder="Other document, e.g. Purchase order" value={other} onChange={(e) => setOther(e.target.value)} /></div>
          {picker(other, 1, 'Upload')}
        </div>
      )}
    </div>
  );
}

/** Where the site is, kept on the lead and handed to the project; shareable with field staff and the service team. */
function SiteLocationCard({ lead: l }: { lead: LeadDetail }) {
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const known = l.siteLat != null || !!l.locationLink;
  const save = useMutation({
    mutationFn: () => {
      const loc = readLocation(text);
      if (typeof loc === 'string') throw new Error(loc);
      return patch(`/sales/leads/${l.id}`, loc);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['lead', l.id] }); setEditing(false); toast('ok', 'Site location saved'); },
  });
  return (
    <Card className="p-5">
      <CardHead icon={MapPin} title="Site location"
        action={can('leads.edit') && <Button variant="ghost" onClick={() => { setText(locationText(l)); save.reset(); setEditing(true); }}><PencilLine className="size-4" /> {known ? 'Change' : 'Add'}</Button>} />
      {!known ? (
        <p className="text-sm text-slate-500">Not added yet. Paste the Google Maps link of the house, or tap Here when standing at the site. It is also pinned at the first visit check-in.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            {l.siteLat != null ? <span className="font-mono">{l.siteLat}, {l.siteLng}</span> : <span className="break-all">{l.locationLink}</span>}
            {[l.address, l.city].filter(Boolean).length > 0 && <span className="block text-xs text-slate-500">{[l.address, l.city].filter(Boolean).join(', ')}</span>}
          </p>
          <LocationActions place={{ name: l.name, code: l.code, phone: l.phone, address: l.address, city: l.city }} loc={l} />
        </div>
      )}
      {editing && (
        <Modal open title="Site location" onClose={() => setEditing(false)}
          footer={<>
            {known && <Button variant="ghost" className="mr-auto text-red-600" onClick={() => { setText(''); }}>Clear</Button>}
            <Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
            <Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
          </>}>
          <SiteLocationInput value={text} onChange={setText} />
          <ErrorText error={save.error} />
        </Modal>
      )}
    </Card>
  );
}

/** Customer said yes: pick the agreed quote, check the papers, and either win it now or send it for approval. */
function CloseOrderModal({ lead, onClose, onDone }: { lead: LeadDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: meta } = useSalesMeta();
  const settings = useQuery({ queryKey: ['closure-settings'], queryFn: () => get<{ closureApproval: boolean }>('/sales/closure-settings') });
  const usable = lead.quotes.filter((q) => q.status === 'APPROVED' || q.status === 'SENT' || q.status === 'ACCEPTED');
  const [quoteId, setQuoteId] = useState(usable.find((q) => q.status === 'ACCEPTED')?.id ?? usable[0]?.id ?? '');
  const [note, setNote] = useState('');
  // The KSEB checklist: it goes onto the project made from this order.
  const [kseb, setKseb] = useState({ ksebPhone: '', aadhaarNumber: '', ownershipChange: '', nameChange: '', loadChange: '' });
  const yn = (v: string) => (v === '' ? null : v === 'yes');
  const aadhaar = kseb.aadhaarNumber.replace(/\s/g, '');
  const aadhaarBad = aadhaar !== '' && !/^\d{12}$/.test(aadhaar);
  const missing = (meta?.documents ?? []).filter((d) => d.required && filesOnLead(d, lead.documents) < d.files);
  const close = useMutation({
    mutationFn: () => post<{ pending: boolean }>(`/sales/leads/${lead.id}/close-order`, {
      quoteId: quoteId || undefined, documents: [], note: note.trim() || undefined,
      closure: { ksebPhone: kseb.ksebPhone.trim() || null, aadhaarNumber: aadhaar || null, ownershipChange: yn(kseb.ownershipChange), nameChange: yn(kseb.nameChange), loadChange: yn(kseb.loadChange) },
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
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={close.isPending} disabled={!settings.data || missing.length > 0 || aadhaarBad} onClick={() => close.mutate()}>{settings.data?.closureApproval ? 'Send for approval' : 'Close order'}</Button></>}>
      {!settings.data ? <Spinner /> : (
        <>
          <p className="text-sm text-slate-600">{settings.data.closureApproval ? 'An approver checks the documents; the lead becomes won when they approve.' : 'The lead becomes won straight away.'} The quote's total and kW count towards targets and incentives, and the customer gets a customer code.</p>
          <Field label="Agreed quote" hint={usable.length ? 'The quote is marked as accepted.' : 'No sent quote on this lead. The order is closed without a value.'}>
            <Select value={quoteId} onChange={(e) => setQuoteId(e.target.value)}>
              <option value="">No quote</option>
              {usable.map((q) => <option key={q.id} value={q.id}>{q.number}{q.title && ` · ${q.title}`} · {money(q.total)}</option>)}
            </Select>
          </Field>
          <div>
            <div className="mb-1.5 text-sm font-medium text-slate-700">Documents</div>
            <DocumentsList lead={lead} />
          </div>
          <div>
            <div className="mb-1.5 text-sm font-medium text-slate-700">KSEB checklist <span className="font-normal text-slate-500">(goes onto the project)</span></div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Phone registered with KSEB"><Input value={kseb.ksebPhone} onChange={(e) => setKseb({ ...kseb, ksebPhone: e.target.value })} /></Field>
              <Field label="Aadhaar number" hint={aadhaarBad ? 'Aadhaar is 12 digits' : undefined}><Input inputMode="numeric" maxLength={14} value={kseb.aadhaarNumber} onChange={(e) => setKseb({ ...kseb, aadhaarNumber: e.target.value })} /></Field>
              <div />
              {([['ownershipChange', 'Ownership change needed?'], ['nameChange', 'Name change needed?'], ['loadChange', 'Connected load change needed?']] as const).map(([k, label]) => (
                <Field key={k} label={label}>
                  <Select value={kseb[k]} onChange={(e) => setKseb({ ...kseb, [k]: e.target.value })}><option value="">Not asked</option><option value="yes">Yes</option><option value="no">No</option></Select>
                </Field>
              ))}
            </div>
          </div>
          <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Payment terms, install date, anything the approver should know" /></Field>
          {missing.length > 0 && <p className="text-sm text-amber-800">Still to upload: {missing.map((m) => (m.files > 1 ? `${m.name} (${filesOnLead(m, lead.documents)} of ${m.files})` : m.name)).join(', ')}</p>}
          <ErrorText error={close.error} />
        </>
      )}
    </Modal>
  );
}

/** Survey forms filled in on this lead's visits. */
function SurveyForms({ leadId }: { leadId: string }) {
  const { data } = useQuery({ queryKey: ['lead-forms', leadId], queryFn: () => get<FormResponse[]>(`/sales/visits/lead/${leadId}/forms`) });
  const [viewing, setViewing] = useState<FormResponse | null>(null);
  if (!data?.length) return null;
  return (
    <Card className="p-5">
      <CardHead icon={ClipboardList} title="Survey forms" />
      <ul className="space-y-2">
        {data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <div>
              <span className="font-medium">{r.name}</span>{' '}
              {r.complete ? <Badge color="green">Complete</Badge> : <Badge color="amber">Not finished</Badge>}
              <div className="text-xs text-slate-500">{r.filledBy?.name ?? 'Someone'}, {fmtDate(r.updatedAt)}{r.visit && <> · {r.visit.purpose} visit</>}</div>
            </div>
            <Button variant="secondary" onClick={() => setViewing(r)}>View</Button>
          </li>
        ))}
      </ul>
      {viewing && <FormViewModal response={viewing} onClose={() => setViewing(null)} />}
    </Card>
  );
}

type SchemeRoom = { id: string; name: string; quota: { limit: number | null; used: number | null; full: boolean } };

/** Ask an approver for one more place on a subsidy scheme whose places for this period are used up. */
function SubsidyRoomModal({ lead, onClose }: { lead: LeadDetail; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['subsidy-room-schemes'], queryFn: () => get<SchemeRoom[]>('/sales/approvals/subsidy-schemes') });
  const [schemeId, setSchemeId] = useState('');
  const [note, setNote] = useState('');
  const s = data?.find((x) => x.id === schemeId);
  const ask = useMutation({
    mutationFn: () => post('/sales/approvals/subsidy-room', { leadId: lead.id, schemeId, note: note.trim() }),
    onSuccess: () => { toast('ok', 'Sent for approval'); ['lead', 'approvals', 'approvals-count'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); onClose(); },
  });
  return (
    <Modal open title="Ask for subsidy room" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={ask.isPending} disabled={!s?.quota.full || note.trim().length < 3} onClick={() => ask.mutate()}>Send for approval</Button></>}>
      {!data ? <Spinner /> : !data.length ? <p className="text-sm text-slate-500">No subsidy schemes are set up. Add them under Documentation → Settings.</p> : (
        <>
          <Field label="Scheme">
            <Select value={schemeId} onChange={(e) => setSchemeId(e.target.value)}>
              <option value="">Pick a scheme</option>
              {data.map((x) => <option key={x.id} value={x.id}>{x.name}{x.quota.limit != null ? ` — ${x.quota.used} of ${x.quota.limit} used${x.quota.full ? ' (full)' : ''}` : ' — no limit'}</option>)}
            </Select>
          </Field>
          {s && !s.quota.full && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{s.name} still has places this period; no approval is needed.</p>}
          {s?.quota.full && <Field label="Why should this customer get a place?"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Advance paid; customer won't go ahead without subsidy" autoFocus /></Field>}
        </>
      )}
      <ErrorText error={ask.error} />
    </Modal>
  );
}
