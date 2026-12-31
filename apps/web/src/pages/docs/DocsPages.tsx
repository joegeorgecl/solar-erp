import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Check, Pencil, CheckCircle2, Circle, Clock, FileText, Flag, Lock, MessageSquare, Paperclip, Plus, RotateCcw, Search, Send, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Progress, Select, Spinner, Table, cx, fmtDate, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { openFile, uploadDocument } from '../../lib/field';
import { rupees, shortDate, todayKey, addDaysKey } from '../../lib/ops';
import type { CustomFieldDef } from '../../lib/sales';
import CustomFieldInput, { toFormValue } from '../sales/CustomFieldInput';
import { DOC_ITEM_STATUS, useDocsMeta, type CaseDetail, type CaseList, type CaseStep, type DocItem, type Escalation, type Queue } from '../../lib/docs';

const TABS: [string, string][] = [['open', 'Open'], ['escalated', 'Escalated'], ['done', 'Completed'], ['all', 'All']];

/** The documentation pipeline: every case and where its paperwork stands. */
export function DocsPipelinePage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || 'open';
  const stage = params.get('stage') || '';
  const [q, setQ] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const { data: meta } = useDocsMeta();
  const qs = new URLSearchParams({ status, ...(q.trim() && { q: q.trim() }), ...(ownerId && { ownerId }) });
  const { data, isLoading } = useQuery({ queryKey: ['docs-cases', qs.toString()], queryFn: () => get<CaseList>(`/docs/cases?${qs}`) });
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of data?.items ?? []) if (c.current) m.set(c.current.key, (m.get(c.current.key) ?? 0) + 1);
    return m;
  }, [data]);
  const rows = data?.items.filter((c) => !stage || c.current?.key === stage);
  const setParam = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n); };
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Documentation" subtitle="KSEB, MNRE portal, bank and subsidy paperwork for every project." />
      <div className="mb-4 flex flex-wrap items-center gap-1 border-b border-slate-200">
        {TABS.map(([k, l]) => (
          <button key={k} onClick={() => setParam('status', k === 'open' ? '' : k)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', status === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
        ))}
      </div>
      {!!data?.stages.length && status !== 'done' && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          <button onClick={() => setParam('stage', '')} className={cx('rounded-full border px-3 py-1 text-xs', !stage ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-300 text-slate-600 hover:bg-slate-50')}>All stages <span className="ml-1 tabular-nums">{data.items.length}</span></button>
          {data.stages.map((s) => (
            <button key={s.key} onClick={() => setParam('stage', s.key)} className={cx('rounded-full border px-3 py-1 text-xs', stage === s.key ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-300 text-slate-600 hover:bg-slate-50')}>
              {s.name} <span className="ml-1 tabular-nums text-slate-400">{counts.get(s.key) ?? 0}</span>
            </button>
          ))}
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative w-72"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="Code, customer, phone or consumer no." value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
        {data?.can.viewAll && (
          <div className="w-52"><Select aria-label="Case owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}><option value="">Any case owner</option><option value="none">No owner yet</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></div>
        )}
      </div>
      {isLoading ? <Spinner /> : (
        <Table head={['Case', 'Now at', 'Progress', 'Documents', 'Case owner', 'Subsidy']} empty={!rows?.length}>
          {rows?.map((c) => (
            <tr key={c.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link to={`/docs/cases/${c.id}`} className="font-medium hover:text-brand-700">{c.code} · {c.name}</Link>
                <div className="text-xs text-slate-500">{[c.city ?? c.district, c.capacityKw && `${c.capacityKw} kW`, c.consumerNumber && `Consumer ${c.consumerNumber}`].filter(Boolean).join(' · ')}</div>
              </td>
              <td className="px-4 py-3">
                {c.current ? (
                  <>
                    <div className="flex items-center gap-1.5">{c.current.locked && <Lock className="size-3.5 text-slate-400" />}<span className={cx(c.current.overdue && 'font-medium text-red-600')}>{c.current.name}</span>{c.escalated && <Badge color="red">Escalated</Badge>}</div>
                    <div className="text-xs text-slate-500">{c.current.owner?.name ?? 'Not given out'}{c.current.dueDate && ` · due ${shortDate(c.current.dueDate)}`}{c.current.overdue && ' · late'}</div>
                  </>
                ) : <Badge color="green">Paperwork done</Badge>}
              </td>
              <td className="w-40 px-4 py-3"><Progress used={c.done} limit={c.steps} /><div className="mt-1 text-xs text-slate-500">{c.done} of {c.steps} steps</div></td>
              <td className="px-4 py-3 text-xs">
                {c.docs.outstanding + c.docs.requested + c.docs.received === 0 ? <span className="text-slate-400">No checklist</span> : <>
                  <span className="text-emerald-700">{c.docs.received} collected</span>
                  {c.docs.requested > 0 && <span className="text-amber-700"> · {c.docs.requested} requested</span>}
                  {c.docs.outstanding > 0 && <span className="text-slate-600"> · {c.docs.outstanding} outstanding</span>}
                </>}
              </td>
              <td className="px-4 py-3">{c.docsOwner?.name ?? <span className="text-slate-400">—</span>}</td>
              <td className="px-4 py-3 text-xs">{c.scheme ? <>{c.scheme.name}<div className="text-slate-500">{c.subsidyReceived != null ? `${rupees(c.subsidyReceived)} received` : c.subsidyExpected != null ? `${rupees(c.subsidyExpected)} expected` : ''}</div></> : <span className="text-slate-400">—</span>}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

function useCaseRefresh(id: string) {
  const qc = useQueryClient();
  return () => ['docs-case', 'docs-cases', 'docs-queue', 'docs-escalations'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

/** One case: the paperwork steps, each with its documents, follow-ups and escalation. */
export function DocsCasePage() {
  const { id } = useParams();
  const { data: c, isLoading } = useQuery({ queryKey: ['docs-case', id], queryFn: () => get<CaseDetail>(`/docs/cases/${id}`) });
  const [editing, setEditing] = useState(false);
  const toast = useToast();
  const refresh = useCaseRefresh(id!);
  const sync = useMutation({ mutationFn: () => post<{ added: number }>(`/docs/cases/${id}/sync-checklist`), onSuccess: (r) => { refresh(); toast('ok', r.added ? `${r.added} documents added from the workflow` : 'The checklist is already up to date'); }, onError: (e) => toast('err', e.message) });
  if (isLoading || !c) return <Spinner />;
  const p = c.project;
  const done = c.steps.filter((s) => s.status !== 'PENDING').length;
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Link to="/docs" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Documentation</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{p.code} · {p.name}</h1>
          <p className="mt-1 text-sm text-slate-500">{[p.phone, p.city ?? p.district, p.capacityKw && `${p.capacityKw} kW`, p.systemType].filter(Boolean).join(' · ')} · <Link to={`/ops/projects/${p.id}`} className="underline">Open project</Link></p>
        </div>
        <div className="flex gap-2">
          {c.can.manage && <Button variant="secondary" loading={sync.isPending} onClick={() => sync.mutate()}><RotateCcw className="size-4" /> Load checklist</Button>}
          {c.can.manage && <Button variant="secondary" onClick={() => setEditing(true)}>Owner & subsidy</Button>}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <Card className="p-4"><div className="text-xs text-slate-500">Paperwork</div><div className="mt-1 font-medium">{done} of {c.steps.length} steps</div><div className="mt-2"><Progress used={done} limit={c.steps.length} /></div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Case owner</div><div className="mt-1 font-medium">{p.docsOwner?.name ?? 'Nobody yet'}</div><div className="text-xs text-slate-500">Project manager: {p.manager?.name ?? '—'}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">KSEB</div><div className="mt-1 font-medium">{p.consumerNumber ? `Consumer ${p.consumerNumber}` : 'No consumer number'}</div><div className="text-xs text-slate-500">{p.ksebPhone ? `Registered phone ${p.ksebPhone}` : ''}</div></Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500">Subsidy</div>
          {c.scheme ? <>
            <div className="mt-1 font-medium">{c.scheme.name}</div>
            <div className="text-xs text-slate-500">{p.subsidyReceived != null ? `${rupees(p.subsidyReceived)} received ${shortDate(p.subsidyReceivedOn, true)}` : `${rupees(p.subsidyExpected ?? c.scheme.calculated)} expected`}</div>
          </> : <div className="mt-1 text-sm text-slate-400">No scheme</div>}
        </Card>
      </div>

      <CaseFieldsCard c={c} />

      <div className="space-y-4">
        {c.steps.map((s) => <StepCard key={s.id} c={c} s={s} />)}
        {!c.steps.length && <Card className="p-6 text-sm text-slate-500">This project's workflow has no paperwork steps.</Card>}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Files on the project</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {c.files.map((f) => <li key={f.id} className="flex items-center gap-2 py-2"><FileText className="size-4 text-slate-400" /><button onClick={() => openFile(f.key)} className="flex-1 text-left hover:text-brand-700">{f.name}</button><span className="text-xs text-slate-500">{shortDate(f.createdAt, true)}</span></li>)}
            {!c.files.length && <li className="py-2 text-slate-500">No files yet.</li>}
          </ul>
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">History</h2>
          <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">
            {c.events.map((e) => <li key={e.id}><span>{e.text}</span><div className="text-xs text-slate-500">{fmtDate(e.createdAt)}{e.user && ` · ${e.user.name}`}</div></li>)}
          </ul>
        </Card>
      </div>
      {editing && <CaseModal c={c} onClose={() => setEditing(false)} onDone={refresh} />}
    </div>
  );
}

/** The company's own case fields (application numbers, portal IDs…). Hidden until some are set up in Documentation settings. */
function CaseFieldsCard({ c }: { c: CaseDetail }) {
  const { data: meta } = useDocsMeta();
  const [editing, setEditing] = useState(false);
  const fields = (meta?.fields ?? []).filter((f) => f.active);
  if (!fields.length) return null;
  const v = c.project.docFields ?? {};
  const show = (f: CustomFieldDef) => {
    const x = v[f.key];
    if (x === undefined || x === null || x === '') return <span className="text-slate-300">—</span>;
    if (f.type === 'CHECKBOX') return x ? 'Yes' : 'No';
    if (f.type === 'DATE') return shortDate(String(x), true);
    if (f.type === 'NUMBER') return Number(x).toLocaleString('en-IN');
    return String(x);
  };
  const missing = fields.filter((f) => f.required && (v[f.key] === undefined || v[f.key] === '')).length;
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Case details{missing > 0 && <span className="ml-2 text-xs font-normal text-amber-700">{missing} still to fill in</span>}</h2>
        {c.can.work && <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</Button>}
      </div>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((f) => <div key={f.id}><dt className="mb-0.5 text-xs text-slate-500">{f.label}{f.required && ' *'}</dt><dd className="text-slate-800">{show(f)}</dd></div>)}
      </dl>
      {editing && <CaseFieldsModal c={c} fields={fields} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function CaseFieldsModal({ c, fields, onClose }: { c: CaseDetail; fields: CustomFieldDef[]; onClose: () => void }) {
  const refresh = useCaseRefresh(c.project.id);
  const toast = useToast();
  const [vals, setVals] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.key, toFormValue(c.project.docFields?.[f.key])])));
  const save = useMutation({
    mutationFn: () => patch(`/docs/cases/${c.project.id}/fields`, { values: Object.fromEntries(fields.map((f) => [f.key, vals[f.key] === '' ? null : vals[f.key]])) }),
    onSuccess: () => { refresh(); toast('ok', 'Case details saved'); onClose(); },
  });
  return (
    <Modal open title="Case details" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => <CustomFieldInput key={f.id} field={f} value={vals[f.key]} onChange={(x) => setVals({ ...vals, [f.key]: x })} />)}
      </div>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function StepCard({ c, s }: { c: CaseDetail; s: CaseStep }) {
  const toast = useToast();
  const refresh = useCaseRefresh(c.project.id);
  const { data: meta } = useDocsMeta();
  const { data: me } = useMe();
  const [modal, setModal] = useState<'done' | 'escalate' | 'close' | 'follow' | 'assign' | null>(null);
  const [asking, setAsking] = useState<DocItem | null>(null);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const pending = s.status === 'PENDING';
  const act = useMutation({
    mutationFn: ({ item, action, fileId }: { item: DocItem; action: 'receive' | 'not_needed' | 'reset'; fileId?: string }) => patch(`/docs/items/${item.id}`, { action, fileId }),
    onSuccess: () => refresh(), onError: (e) => toast('err', e.message),
  });
  const addItem = useMutation({ mutationFn: () => post(`/docs/cases/${c.project.id}/items`, { name: adding.trim(), stepId: s.id }), onSuccess: () => { setAdding(''); refresh(); }, onError: (e) => toast('err', e.message) });
  const remove = useMutation({ mutationFn: (itemId: string) => del(`/docs/items/${itemId}`), onSuccess: () => refresh(), onError: (e) => toast('err', e.message) });
  const receiveWith = async (item: DocItem, file: File) => {
    setBusy(item.id);
    try {
      const key = await uploadDocument(file, 'project');
      const f = await post<{ id: string }>(`/docs/cases/${c.project.id}/files`, { name: item.name, key });
      await patch(`/docs/items/${item.id}`, { action: 'receive', fileId: f.id });
      refresh();
      toast('ok', `${item.name} collected`);
    } catch (e) { toast('err', (e as Error).message); } finally { setBusy(null); }
  };
  const openEsc = s.escalation && !s.escalation.closedAt;
  const lastFollow = s.followUps.find((f) => !f.done);
  return (
    <Card className={cx('overflow-hidden', openEsc && 'border-red-200')}>
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
        <div className="flex items-start gap-3">
          {s.status === 'DONE' ? <CheckCircle2 className="mt-0.5 size-5 text-emerald-600" /> : s.status === 'SKIPPED' ? <X className="mt-0.5 size-5 text-slate-400" /> : s.locked ? <Lock className="mt-0.5 size-5 text-slate-300" /> : <Circle className="mt-0.5 size-5 text-brand-500" />}
          <div>
            <div className="flex flex-wrap items-center gap-2 font-medium">{s.name}{s.overdue && <Badge color="red">Late</Badge>}{openEsc && <Badge color="red">Escalated</Badge>}</div>
            <div className="text-xs text-slate-500">
              {s.status === 'DONE' ? `Done ${shortDate(s.doneAt, true)}${s.doneBy ? ` by ${s.doneBy.name}` : ''}${s.note ? ` · ${s.note}` : ''}`
                : <>{s.owner?.name ?? 'Not given out'}{s.dueDate && ` · due ${shortDate(s.dueDate, true)}`}{s.locked && ` · waiting on ${s.waitingOn.join(', ')}`}</>}
            </div>
          </div>
        </div>
        {pending && (
          <div className="flex flex-wrap gap-2">
            {c.can.manage && <Button variant="secondary" onClick={() => setModal('assign')}>Assign</Button>}
            {s.canWork && <Button variant="secondary" onClick={() => setModal('follow')}><MessageSquare className="size-4" /> Follow-up</Button>}
            {s.canWork && !openEsc && <Button variant="secondary" onClick={() => setModal('escalate')}><Flag className="size-4" /> Escalate</Button>}
            {s.canWork && !s.locked && !s.paidBy && <Button onClick={() => setModal('done')}><Check className="size-4" /> Mark done</Button>}
            {s.paidBy && <span className="self-center text-xs text-slate-500">Ticks itself once the “{s.paidBy}” payment is logged and confirmed</span>}
          </div>
        )}
      </div>
      {openEsc && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-red-100 bg-red-50 px-5 py-2.5 text-sm text-red-800">
          <span><AlertTriangle className="mr-1 inline size-4" />Escalated to {s.escalation!.to?.name} by {s.escalation!.by} {shortDate(s.escalation!.at)}: {s.escalation!.note}</span>
          <button onClick={() => setModal('close')} className="text-xs font-medium underline">Close escalation</button>
        </div>
      )}
      {(s.items.length > 0 || (pending && s.canWork)) && (
        <div className="border-t border-slate-100 px-5 py-3">
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Documents</div>
          <ul className="divide-y divide-slate-100">
            {s.items.map((it) => {
              const st = DOC_ITEM_STATUS[it.status];
              const open = it.status === 'OUTSTANDING' || it.status === 'REQUESTED';
              return (
                <li key={it.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    {it.name}{it.docType?.authority && <span className="ml-1 text-xs text-slate-400">{it.docType.authority}</span>}
                    <div className="text-xs text-slate-500">
                      {[
                        it.status === 'REQUESTED' && `Asked ${it.requestedFrom?.name ?? '—'}${it.dueOn ? ` by ${shortDate(it.dueOn)}` : ''}`,
                        it.status === 'RECEIVED' && `Collected ${shortDate(it.receivedAt)}${it.receivedBy ? ` by ${it.receivedBy}` : ''}`,
                        it.note,
                      ].filter(Boolean).join(' · ')}
                    </div>
                  </span>
                  <Badge color={st.color}>{st.label}</Badge>
                  {it.file && <button onClick={() => openFile(it.file!.key)} className="flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs hover:text-brand-700"><FileText className="size-3.5" /> File</button>}
                  {open && s.canWork && <button onClick={() => setAsking(it)} className="rounded px-1.5 py-1 text-xs text-slate-600 hover:bg-slate-100"><Send className="mr-1 inline size-3.5" />{it.status === 'REQUESTED' ? 'Re-request' : 'Request collection'}</button>}
                  {open && (s.canWork || (!!me && it.requestedFrom?.id === me.id)) && (
                    <label className={cx('flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-slate-300 px-2 py-1 text-xs text-slate-600 hover:border-brand-400 hover:text-brand-700', busy === it.id && 'pointer-events-none opacity-60')}>
                      <Paperclip className="size-3.5" /> {busy === it.id ? 'Uploading…' : 'Attach & collect'}
                      <input type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) receiveWith(it, f); }} />
                    </label>
                  )}
                  {open && s.canWork && <button onClick={() => act.mutate({ item: it, action: 'receive' })} className="rounded px-1.5 py-1 text-xs text-emerald-700 hover:bg-emerald-50">Collected</button>}
                  {open && s.canWork && <button onClick={() => act.mutate({ item: it, action: 'not_needed' })} className="rounded px-1.5 py-1 text-xs text-slate-500 hover:bg-slate-100">Not needed</button>}
                  {!open && s.canWork && pending && <button onClick={() => act.mutate({ item: it, action: 'reset' })} className="rounded px-1.5 py-1 text-xs text-slate-500 hover:bg-slate-100">Undo</button>}
                  {c.can.manage && pending && <button aria-label={`Remove ${it.name}`} onClick={() => confirm(`Take ${it.name} off this step?`) && remove.mutate(it.id)} className="rounded p-1 text-slate-400 hover:text-red-600"><X className="size-3.5" /></button>}
                </li>
              );
            })}
          </ul>
          {pending && s.canWork && (
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (adding.trim()) addItem.mutate(); }}>
              <Input list={`dt-${s.id}`} value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add a document to collect" />
              <datalist id={`dt-${s.id}`}>{meta?.docTypes.map((d) => <option key={d.id} value={d.name} />)}</datalist>
              <Button variant="secondary" type="submit" disabled={!adding.trim()} loading={addItem.isPending}><Plus className="size-4" /> Add</Button>
            </form>
          )}
        </div>
      )}
      {s.followUps.length > 0 && (
        <div className="border-t border-slate-100 px-5 py-3">
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Remarks & follow-ups{pending && lastFollow?.nextOn && <span className={cx('ml-2 normal-case', lastFollow.nextOn.slice(0, 10) <= todayKey() ? 'text-amber-700' : 'text-slate-500')}>· next {shortDate(lastFollow.nextOn, true)}</span>}</div>
          <ul className="space-y-1.5 text-sm">
            {s.followUps.slice(0, 5).map((f) => <li key={f.id}>{f.note}<span className="ml-2 text-xs text-slate-500">{f.user?.name} · {fmtDate(f.createdAt)}</span></li>)}
          </ul>
        </div>
      )}
      {modal === 'done' && <StepDoneModal c={c} s={s} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'follow' && <FollowUpModal c={c} s={s} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'escalate' && <EscalateModal c={c} s={s} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'close' && <CloseEscalationModal projectId={c.project.id} stepId={s.id} name={s.name} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'assign' && <AssignStepModal c={c} s={s} onClose={() => setModal(null)} onDone={refresh} />}
      {asking && <RequestModal item={asking} onClose={() => setAsking(null)} onDone={refresh} />}
    </Card>
  );
}

function StepDoneModal({ c, s, onClose, onDone }: { c: CaseDetail; s: CaseStep; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const open = s.items.filter((i) => i.status === 'OUTSTANDING' || i.status === 'REQUESTED');
  const save = useMutation({ mutationFn: () => post(`/docs/cases/${c.project.id}/steps/${s.id}/done`, { note: note || undefined }), onSuccess: () => { onDone(); toast('ok', `${s.name} done`); onClose(); } });
  return (
    <Modal open title={`Mark done: ${s.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={open.length > 0} onClick={() => save.mutate()}>Mark done</Button></>}>
      {open.length > 0 && <p className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-800"><AlertTriangle className="mt-0.5 size-4 shrink-0" /> Still to collect: {open.map((i) => i.name).join(', ')}. Collect them or mark them not needed first.</p>}
      <Field label="Note (optional)" hint="e.g. application number, approval reference"><Input value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function FollowUpModal({ c, s, onClose, onDone }: { c: CaseDetail; s: CaseStep; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [nextOn, setNextOn] = useState(addDaysKey(todayKey(), 2));
  const save = useMutation({ mutationFn: () => post(`/docs/cases/${c.project.id}/steps/${s.id}/follow-ups`, { note, nextOn: nextOn || null }), onSuccess: () => { onDone(); toast('ok', 'Follow-up saved'); onClose(); } });
  return (
    <Modal open title={`Follow-up: ${s.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={note.trim().length < 2} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="What happened"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Called the section office; AE will inspect on Friday" autoFocus /></Field>
      <Field label="Chase again on" hint="Shows in your task queue that day. Leave empty for no reminder."><Input type="date" min={todayKey()} value={nextOn} onChange={(e) => setNextOn(e.target.value)} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function EscalateModal({ c, s, onClose, onDone }: { c: CaseDetail; s: CaseStep; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: meta } = useDocsMeta();
  const [toId, setToId] = useState(c.project.manager?.id ?? '');
  const [note, setNote] = useState('');
  const save = useMutation({ mutationFn: () => post(`/docs/cases/${c.project.id}/steps/${s.id}/escalate`, { toId, note }), onSuccess: () => { onDone(); toast('ok', 'Escalated'); onClose(); } });
  return (
    <Modal open title={`Escalate: ${s.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={save.isPending} disabled={!toId || note.trim().length < 3} onClick={() => save.mutate()}>Escalate</Button></>}>
      <Field label="Escalate to"><Select value={toId} onChange={(e) => setToId(e.target.value)}><option value="">Pick someone</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
      <Field label="Why is it stuck?"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Feasibility pending for 3 weeks at the section office" /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function CloseEscalationModal({ projectId, stepId, name, onClose, onDone }: { projectId: string; stepId: string; name: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const save = useMutation({ mutationFn: () => post(`/docs/cases/${projectId}/steps/${stepId}/escalation/close`, { note: note || undefined }), onSuccess: () => { onDone(); toast('ok', 'Escalation closed'); onClose(); } });
  return (
    <Modal open title={`Close escalation: ${name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Close escalation</Button></>}>
      <Field label="How was it sorted? (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function AssignStepModal({ c, s, onClose, onDone }: { c: CaseDetail; s: CaseStep; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: meta } = useDocsMeta();
  const [ownerId, setOwnerId] = useState(s.owner?.id ?? '');
  const [dueDate, setDueDate] = useState(s.dueDate?.slice(0, 10) ?? '');
  const save = useMutation({ mutationFn: () => patch(`/docs/cases/${c.project.id}/steps/${s.id}`, { ownerId: ownerId || null, dueDate: dueDate || null }), onSuccess: () => { onDone(); toast('ok', 'Saved'); onClose(); } });
  return (
    <Modal open title={`Assign: ${s.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Given to"><Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}><option value="">Nobody</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
      <Field label="Due"><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function RequestModal({ item, onClose, onDone }: { item: DocItem; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: meta } = useDocsMeta();
  const [who, setWho] = useState(item.requestedFrom?.id ?? '');
  const [dueOn, setDueOn] = useState(item.dueOn?.slice(0, 10) ?? addDaysKey(todayKey(), 3));
  const [note, setNote] = useState('');
  const save = useMutation({ mutationFn: () => patch(`/docs/items/${item.id}`, { action: 'request', requestedFromId: who, dueOn: dueOn || null, note: note || null }), onSuccess: () => { onDone(); toast('ok', 'Collection requested'); onClose(); } });
  return (
    <Modal open title={`Request collection: ${item.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!who} onClick={() => save.mutate()}><Send className="size-4" /> Request</Button></>}>
      <p className="text-sm text-slate-500">They get a notification and it shows in their task queue until it is collected.</p>
      <Field label="Who collects it" hint="Usually the sales executive or the site engineer who meets the customer."><Select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Pick someone</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
      <Field label="Needed by"><Input type="date" min={todayKey()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
      <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Both sides, self-attested" /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function CaseModal({ c, onClose, onDone }: { c: CaseDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: meta } = useDocsMeta();
  const p = c.project;
  const [f, setF] = useState({ docsOwnerId: p.docsOwner?.id ?? '', subsidySchemeId: p.subsidySchemeId ?? '', subsidyExpected: p.subsidyExpected != null ? String(p.subsidyExpected) : '', subsidyReceived: p.subsidyReceived != null ? String(p.subsidyReceived) : '', subsidyReceivedOn: p.subsidyReceivedOn?.slice(0, 10) ?? '' });
  const schemeChanged = f.subsidySchemeId !== (p.subsidySchemeId ?? '');
  const save = useMutation({
    mutationFn: () => patch(`/docs/cases/${p.id}`, {
      docsOwnerId: f.docsOwnerId || null, subsidySchemeId: f.subsidySchemeId || null,
      // A new scheme works out the expected amount itself unless one is typed.
      ...(!(schemeChanged && f.subsidyExpected === (p.subsidyExpected != null ? String(p.subsidyExpected) : '')) && { subsidyExpected: f.subsidyExpected ? Number(f.subsidyExpected) : null }),
      subsidyReceived: f.subsidyReceived ? Number(f.subsidyReceived) : null, subsidyReceivedOn: f.subsidyReceivedOn || null,
    }),
    onSuccess: () => { onDone(); toast('ok', 'Saved'); onClose(); },
  });
  return (
    <Modal open title={`Owner & subsidy: ${p.code}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Case owner" hint="Runs this project's paperwork end to end."><Select value={f.docsOwnerId} onChange={(e) => setF({ ...f, docsOwnerId: e.target.value })}><option value="">Nobody</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
      <Field label="Subsidy scheme" hint={schemeChanged && f.subsidySchemeId ? 'The expected amount and paperwork deadlines follow the scheme.' : undefined}><Select value={f.subsidySchemeId} onChange={(e) => setF({ ...f, subsidySchemeId: e.target.value })}><option value="">None</option>{meta?.schemes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Expected (₹)"><Input type="number" min={0} value={f.subsidyExpected} onChange={(e) => setF({ ...f, subsidyExpected: e.target.value })} placeholder={c.scheme ? String(c.scheme.calculated) : ''} /></Field>
        <Field label="Received (₹)"><Input type="number" min={0} value={f.subsidyReceived} onChange={(e) => setF({ ...f, subsidyReceived: e.target.value })} /></Field>
        <Field label="Received on"><Input type="date" value={f.subsidyReceivedOn} onChange={(e) => setF({ ...f, subsidyReceivedOn: e.target.value })} /></Field>
      </div>
      <ErrorText error={save.error} />
    </Modal>
  );
}

/** My task queue: what I have to do on paperwork, today and next. */
export function DocsQueuePage() {
  const { data: q, isLoading } = useQuery({ queryKey: ['docs-queue'], queryFn: () => get<Queue>('/docs/queue') });
  const [tab, setTab] = useState<'today' | 'upcoming' | 'completed'>('today');
  if (isLoading || !q) return <Spinner />;
  const now = [...q.overdue, ...q.today];
  const followDue = q.followUps.filter((f) => f.due);
  const StepRow = ({ s }: { s: Queue['today'][number] }) => (
    <li className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
      <span><Link to={`/docs/cases/${s.project.id}`} className="font-medium hover:text-brand-700">{s.name}</Link><span className="text-slate-500"> · {s.project.code} {s.project.name}{s.project.city && `, ${s.project.city}`}</span></span>
      <span className="flex items-center gap-2 text-xs">{s.locked && <span className="flex items-center gap-1 text-slate-400"><Lock className="size-3.5" /> Waiting</span>}{s.escalated && <Badge color="red">Escalated</Badge>}<span className={cx(s.dueDate && s.dueDate.slice(0, 10) < todayKey() ? 'font-medium text-red-600' : 'text-slate-500')}>{s.dueDate ? `Due ${shortDate(s.dueDate)}` : 'No due date'}</span></span>
    </li>
  );
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="My task queue" subtitle="Paperwork steps given to you, follow-ups to make and documents you were asked to collect." />
      <div className="grid gap-4 sm:grid-cols-4">
        <Card className="p-4"><div className="text-xs text-slate-500">Overdue</div><div className={cx('mt-1 text-2xl font-semibold', q.overdue.length > 0 && 'text-red-600')}>{q.overdue.length}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Due today</div><div className="mt-1 text-2xl font-semibold">{q.today.length}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Follow-ups due</div><div className={cx('mt-1 text-2xl font-semibold', followDue.length > 0 && 'text-amber-700')}>{followDue.length}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Documents to collect</div><div className="mt-1 text-2xl font-semibold">{q.requests.length}</div></Card>
      </div>

      {q.requests.length > 0 && (
        <Card className="divide-y divide-slate-100">
          <h2 className="px-5 py-3 text-sm font-semibold">Documents you were asked to collect</h2>
          {q.requests.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
              <span><Link to={`/docs/cases/${r.project.id}`} className="font-medium hover:text-brand-700">{r.name}</Link><span className="text-slate-500"> · {r.project.code} {r.project.name}{r.note && ` · ${r.note}`}</span></span>
              <span className={cx('text-xs', r.overdue ? 'font-medium text-red-600' : 'text-slate-500')}>{r.dueOn ? `By ${shortDate(r.dueOn)}` : ''}</span>
            </div>
          ))}
        </Card>
      )}

      {q.followUps.length > 0 && (
        <Card className="divide-y divide-slate-100">
          <h2 className="px-5 py-3 text-sm font-semibold">Follow-ups this week</h2>
          {q.followUps.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
              <span><Link to={`/docs/cases/${f.project.id}`} className="font-medium hover:text-brand-700">{f.step.name}</Link><span className="text-slate-500"> · {f.project.code} {f.project.name}</span><div className="text-xs text-slate-500">Last: {f.note}</div></span>
              <span className={cx('flex items-center gap-1 text-xs', f.due ? 'font-medium text-amber-700' : 'text-slate-500')}><Clock className="size-3.5" />{shortDate(f.nextOn)}</span>
            </div>
          ))}
        </Card>
      )}

      <div>
        <div className="mb-3 flex gap-1 border-b border-slate-200">
          {([['today', `Today & overdue (${now.length})`], ['upcoming', `Upcoming (${q.upcoming.length})`], ['completed', `Completed, last 30 days (${q.completed.length})`]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
          ))}
        </div>
        <Card>
          <ul className="divide-y divide-slate-100">
            {tab === 'today' && now.map((s) => <StepRow key={s.id} s={s} />)}
            {tab === 'upcoming' && q.upcoming.map((s) => <StepRow key={s.id} s={s} />)}
            {tab === 'completed' && q.completed.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <span><Link to={`/docs/cases/${s.project.id}`} className="font-medium hover:text-brand-700">{s.name}</Link><span className="text-slate-500"> · {s.project.code} {s.project.name}</span></span>
                <span className="text-xs text-emerald-700">Done {shortDate(s.doneAt)}</span>
              </li>
            ))}
            {((tab === 'today' && !now.length) || (tab === 'upcoming' && !q.upcoming.length) || (tab === 'completed' && !q.completed.length)) && <li className="px-5 py-6 text-sm text-slate-500">Nothing here.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}

/** Escalation tracker. */
export function DocsEscalationsPage() {
  const [status, setStatus] = useState<'open' | 'closed'>('open');
  const [closing, setClosing] = useState<Escalation | null>(null);
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['docs-escalations', status], queryFn: () => get<Escalation[]>(`/docs/escalations?status=${status}`) });
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Escalations" subtitle="Paperwork that is stuck and has been sent up for help." />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(['open', 'closed'] as const).map((k) => (
          <button key={k} onClick={() => setStatus(k)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium capitalize', status === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{k}</button>
        ))}
      </div>
      {isLoading ? <Spinner /> : (
        <Table head={['Case', 'Step', 'Why', 'Raised', 'With', status === 'open' ? 'Open for' : 'Closed', '']} empty={!data?.length}>
          {data?.map((e) => (
            <tr key={e.stepId} className="hover:bg-slate-50">
              <td className="px-4 py-3"><Link to={`/docs/cases/${e.project.id}`} className="font-medium hover:text-brand-700">{e.project.code}</Link><div className="text-xs text-slate-500">{e.project.name}</div></td>
              <td className="px-4 py-3">{e.step}<div className="text-xs text-slate-500">{e.owner?.name ?? 'Not given out'}</div></td>
              <td className="max-w-xs px-4 py-3 text-slate-700">{e.note}</td>
              <td className="px-4 py-3 text-xs">{shortDate(e.at, true)}<div className="text-slate-500">by {e.by ?? '—'}</div></td>
              <td className="px-4 py-3">{e.to?.name ?? '—'}</td>
              <td className={cx('px-4 py-3 tabular-nums', status === 'open' && e.days >= 7 && 'font-medium text-red-600')}>{status === 'open' ? `${e.days} day${e.days === 1 ? '' : 's'}` : shortDate(e.closedAt, true)}</td>
              <td className="px-4 py-3 text-right">{e.canClose && <Button variant="secondary" onClick={() => setClosing(e)}>Close</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {closing && <CloseEscalationModal projectId={closing.project.id} stepId={closing.stepId} name={closing.step} onClose={() => setClosing(null)} onDone={() => ['docs-escalations', 'docs-case', 'docs-cases'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }))} />}
    </div>
  );
}
