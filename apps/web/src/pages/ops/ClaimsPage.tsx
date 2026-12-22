import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Check, Paperclip, Plus, Trash2, Wallet, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { del, get, post } from '../../lib/api';
import { openFile, uploadDocument } from '../../lib/field';
import { CLAIM_CATEGORIES, CLAIM_KIND, downloadCsv, rupees, shortDate, todayKey, useOpsMeta, type ClaimKind, type Ref } from '../../lib/ops';

type View = 'mine' | 'approve' | 'pay' | 'all';
type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID';
interface Claim {
  id: string; kind: ClaimKind; user: Ref; payee: string | null; project: { id: string; code: string; name: string } | null; category: string; amount: number;
  spentOn: string; description: string | null; billKey: string | null; status: Status; decidedBy: Ref | null; decisionNote: string | null; paidAt: string | null; paidRef: string | null; mine: boolean;
}
type Balance = { advances: number; expenses: number; balance: number };
interface List { items: Claim[]; toApprove: number; toPay: number; myAdvance: Balance; balances: Record<string, Balance>; can: { approve: boolean; pay: boolean; forOthers: boolean } }

const STATUS_COLOR = { PENDING: 'amber', APPROVED: 'brand', REJECTED: 'red', PAID: 'green' } as const;

/** Money going out: my expenses and advances, and for managers and accounts, approving and paying them. */
export default function ClaimsPage() {
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View) || 'mine';
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [adding, setAdding] = useState(false);
  const qs = new URLSearchParams({ view, ...(status && { status }), ...(kind && { kind }) });
  const { data, isLoading, error } = useQuery({ queryKey: ['claims', qs.toString()], queryFn: () => get<List>(`/ops/claims?${qs}`) });
  const tabs: [View, string, number?][] = [['mine', 'My claims']];
  if (data?.can.approve) tabs.push(['approve', 'To approve', data.toApprove]);
  if (data?.can.pay) tabs.push(['pay', 'To pay', data.toPay]);
  if (data?.can.approve || data?.can.pay) tabs.push(['all', 'All']);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Claims & payouts" subtitle="Expenses, advances, subcontractor bills and earnings. A manager approves, then accounts pay."
        actions={<>
          {data && (view === 'all' || view === 'pay') && data.items.length > 0 && <Button variant="secondary" onClick={() => downloadCsv(`claims-${view}-${todayKey()}.csv`, ['Date', 'Type', 'Person', 'Payee', 'Project', 'Category', 'Amount', 'Status', 'Paid ref'], data.items.map((c) => [c.spentOn.slice(0, 10), CLAIM_KIND[c.kind], c.user.name, c.payee, c.project?.code, c.category, c.amount, c.status, c.paidRef]))}>Export</Button>}
          <Button onClick={() => setAdding(true)}><Plus className="size-4" /> New claim</Button>
        </>} />

      {view === 'mine' && data && (data.myAdvance.advances > 0 || data.myAdvance.expenses > 0) && (
        <Card className="mb-4 flex flex-wrap items-center gap-6 p-4 text-sm">
          <Wallet className="size-5 text-brand-600" />
          <div><div className="text-xs text-slate-500">Advances received</div><div className="font-semibold tabular-nums">{rupees(data.myAdvance.advances)}</div></div>
          <div><div className="text-xs text-slate-500">Expenses approved</div><div className="font-semibold tabular-nums">{rupees(data.myAdvance.expenses)}</div></div>
          <div><div className="text-xs text-slate-500">{data.myAdvance.balance >= 0 ? 'Advance left with you' : 'Company owes you'}</div><div className={cx('font-semibold tabular-nums', data.myAdvance.balance < 0 && 'text-emerald-700')}>{rupees(Math.abs(data.myAdvance.balance))}</div></div>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-slate-200">
        {tabs.map(([k, l, n]) => (
          <button key={k} onClick={() => setParams(k === 'mine' ? {} : { view: k })} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', view === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
            {l}{!!n && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{n}</span>}
          </button>
        ))}
        <div className="mb-1.5 ml-auto flex gap-2">
          {(view === 'mine' || view === 'all') && <div className="w-36"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option><option value="PENDING">Waiting</option><option value="APPROVED">Approved</option><option value="PAID">Paid</option><option value="REJECTED">Rejected</option></Select></div>}
          <div className="w-44"><Select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All types</option>{Object.entries(CLAIM_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
        </div>
      </div>

      {error ? <ErrorText error={error} /> : isLoading || !data ? <Spinner /> : (
        <div className="space-y-2">
          {data.items.map((c) => <ClaimRow key={c.id} c={c} view={view} balance={data.balances[c.user.id]} />)}
          {!data.items.length && <Card className="p-12 text-center text-sm text-slate-500">{view === 'approve' ? 'Nothing to approve.' : view === 'pay' ? 'Nothing waiting to be paid.' : 'No claims yet.'}</Card>}
        </div>
      )}
      {adding && data && <ClaimModal forOthers={data.can.forOthers} onClose={() => setAdding(false)} />}
    </div>
  );
}

function ClaimRow({ c, view, balance }: { c: Claim; view: View; balance?: Balance }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [act, setAct] = useState<'approve' | 'reject' | 'pay' | null>(null);
  const [note, setNote] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['claims'] });
  const run = useMutation({
    mutationFn: () => act === 'pay' ? post(`/ops/claims/${c.id}/pay`, { reference: note.trim() || undefined }) : post(`/ops/claims/${c.id}/decide`, { approve: act === 'approve', note: note.trim() || undefined }),
    onSuccess: () => { refresh(); toast('ok', act === 'pay' ? 'Marked paid' : act === 'approve' ? 'Approved' : 'Rejected'); setAct(null); },
  });
  const withdraw = useMutation({ mutationFn: () => del(`/ops/claims/${c.id}`), onSuccess: () => { refresh(); toast('ok', 'Claim withdrawn'); }, onError: (e) => toast('err', e.message) });
  return (
    <Card className="flex flex-wrap items-start gap-4 p-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-semibold tabular-nums">{rupees(c.amount)}</span>
          <Badge color="gray">{CLAIM_KIND[c.kind]}</Badge>
          <span className="text-sm text-slate-700">{c.category}</span>
          <Badge color={STATUS_COLOR[c.status]}>{c.status === 'PENDING' ? 'waiting' : c.status.toLowerCase()}</Badge>
        </div>
        <div className="text-xs text-slate-500">
          {shortDate(c.spentOn, true)} · {c.payee ? `${c.payee} (via ${c.user.name})` : c.user.name}
          {c.project && <> · <Link to={`/ops/projects/${c.project.id}`} className="hover:text-brand-700">{c.project.code} {c.project.name}</Link></>}
          {c.decidedBy && <> · {c.status === 'REJECTED' ? 'rejected' : 'approved'} by {c.decidedBy.name}{c.decisionNote && `: ${c.decisionNote}`}</>}
          {c.status === 'PAID' && <> · paid {c.paidAt && shortDate(c.paidAt)}{c.paidRef && ` (${c.paidRef})`}</>}
        </div>
        {c.description && <p className="mt-1 text-sm text-slate-700">{c.description}</p>}
        {view === 'approve' && balance && balance.balance > 0 && c.kind !== 'SUBCONTRACT' && <p className="mt-1 text-xs text-amber-800">{c.user.name} still holds {rupees(balance.balance)} of advances.</p>}
        {c.billKey && <button onClick={() => openFile(c.billKey!)} className="mt-1 flex items-center gap-1 text-xs text-brand-700 hover:underline"><Paperclip className="size-3.5" /> Bill</button>}
      </div>
      <div className="flex gap-2">
        {view === 'approve' && c.status === 'PENDING' && !c.mine && (
          <>
            <Button onClick={() => { setNote(''); run.reset(); setAct('approve'); }}><Check className="size-4" /> Approve</Button>
            <Button variant="secondary" onClick={() => { setNote(''); run.reset(); setAct('reject'); }}><X className="size-4" /> Reject</Button>
          </>
        )}
        {view === 'pay' && c.status === 'APPROVED' && <Button onClick={() => { setNote(''); run.reset(); setAct('pay'); }}><Banknote className="size-4" /> Mark paid</Button>}
        {view === 'mine' && c.mine && c.status === 'PENDING' && <Button variant="ghost" title="Withdraw" onClick={() => confirm('Withdraw this claim?') && withdraw.mutate()}><Trash2 className="size-4" /></Button>}
      </div>
      {act && (
        <Modal open title={act === 'pay' ? `Pay ${rupees(c.amount)}` : act === 'approve' ? 'Approve claim' : 'Reject claim'} onClose={() => setAct(null)}
          footer={<><Button variant="secondary" onClick={() => setAct(null)}>Back</Button><Button variant={act === 'reject' ? 'danger' : 'primary'} loading={run.isPending} disabled={act === 'reject' && note.trim().length < 3} onClick={() => run.mutate()}>{act === 'pay' ? 'Mark paid' : act === 'approve' ? 'Approve' : 'Reject'}</Button></>}>
          <p className="text-sm text-slate-600">{CLAIM_KIND[c.kind]} · {c.category} · {c.payee ?? c.user.name}</p>
          <Field label={act === 'pay' ? 'Payment reference (UTR, cheque no.)' : act === 'reject' ? 'Reason' : 'Note (optional)'}><Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <ErrorText error={run.error} />
        </Modal>
      )}
    </Card>
  );
}

function ClaimModal({ forOthers, onClose }: { forOthers: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useOpsMeta();
  const projects = useQuery({ queryKey: ['projects', 'picker'], queryFn: () => get<{ items: { id: string; code: string; name: string }[] }>('/ops/projects?status=all&size=500') });
  const [f, setF] = useState({ kind: 'EXPENSE' as ClaimKind, userId: '', payee: '', projectId: '', category: '', amount: '', spentOn: todayKey(), description: '' });
  const [bill, setBill] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = useMutation({
    mutationFn: () => post('/ops/claims', {
      kind: f.kind, userId: f.userId || undefined, payee: f.kind === 'SUBCONTRACT' ? f.payee : null, projectId: f.projectId || null,
      category: f.category, amount: Number(f.amount), spentOn: f.spentOn, description: f.description || null, billKey: bill?.key ?? null,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['claims'] }); toast('ok', 'Claim sent for approval'); onClose(); },
  });
  const kinds = (Object.keys(CLAIM_KIND) as ClaimKind[]).filter((k) => forOthers || k === 'EXPENSE' || k === 'ADVANCE');
  const ok = f.category && Number(f.amount) > 0 && (f.kind !== 'SUBCONTRACT' || f.payee.trim()) && (f.kind !== 'EARNING' || f.userId);
  return (
    <Modal open title="New claim" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!ok || busy} onClick={() => save.mutate()}>Send for approval</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ClaimKind, category: '' })}>{kinds.map((k) => <option key={k} value={k}>{CLAIM_KIND[k]}</option>)}</Select></Field>
        <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">Choose…</option>{CLAIM_CATEGORIES[f.kind].map((c) => <option key={c}>{c}</option>)}</Select></Field>
        {f.kind === 'SUBCONTRACT' && <div className="col-span-2"><Field label="Subcontractor"><Input value={f.payee} onChange={(e) => setF({ ...f, payee: e.target.value })} placeholder="Name of the firm or person" /></Field></div>}
        {forOthers && f.kind !== 'SUBCONTRACT' && (
          <div className="col-span-2"><Field label={f.kind === 'EARNING' ? 'Earned by' : 'For'}><Select value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}><option value="">{f.kind === 'EARNING' ? 'Choose…' : 'Me'}</option>{meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field></div>
        )}
        <Field label="Amount (₹)"><Input type="number" min={1} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Date"><Input type="date" max={todayKey()} value={f.spentOn} onChange={(e) => setF({ ...f, spentOn: e.target.value })} /></Field>
        <div className="col-span-2"><Field label="Project (optional)"><Select value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">None</option>{projects.data?.items.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</Select></Field></div>
      </div>
      <Field label="Details"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder={f.kind === 'ADVANCE' ? 'What the advance is for' : 'What it was for'} /></Field>
      <label className={cx('flex cursor-pointer items-center gap-2 text-sm text-slate-600 hover:text-brand-700', busy && 'opacity-60')}>
        <Paperclip className="size-4" /> {bill ? bill.name : busy ? 'Uploading…' : 'Attach bill or receipt (photo or PDF)'}
        <input type="file" accept="application/pdf,image/*" className="hidden" onChange={async (e) => {
          const file = e.target.files?.[0]; e.target.value = '';
          if (!file) return;
          setBusy(true);
          try { setBill({ key: await uploadDocument(file, 'claim'), name: file.name }); } catch (err) { toast('err', (err as Error).message); } finally { setBusy(false); }
        }} />
      </label>
      <ErrorText error={save.error} />
    </Modal>
  );
}
