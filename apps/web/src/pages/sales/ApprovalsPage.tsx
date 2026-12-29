import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FileText, Handshake, Landmark, Percent, ShieldCheck, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Spinner, cx, fmtDate, useToast } from '../../components/ui';
import { get, post } from '../../lib/api';
import { openFile } from '../../lib/field';
import { money, type Approval } from '../../lib/quotes';

const COLOR = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red', CANCELLED: 'gray' } as const;
type Kind = '' | 'QUOTE_DISCOUNT' | 'ORDER_CLOSURE' | 'SUBSIDY_ROOM';

export default function ApprovalsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'pending' | 'all'>('pending');
  const [kind, setKind] = useState<Kind>('');
  const params = new URLSearchParams({ ...(tab === 'pending' && { status: 'pending' }), ...(kind && { type: kind }) });
  const { data, isLoading } = useQuery({ queryKey: ['approvals', params.toString()], queryFn: () => get<{ items: Approval[]; canDecide: boolean; types: string[] }>(`/sales/approvals?${params}`) });
  const [deciding, setDeciding] = useState<{ a: Approval; approve: boolean } | null>(null);
  const [note, setNote] = useState('');

  const decide = useMutation({
    mutationFn: () => post(`/sales/approvals/${deciding!.a.id}/decide`, { approve: deciding!.approve, note: note.trim() || undefined }),
    onSuccess: () => {
      toast('ok', deciding!.approve ? 'Approved' : 'Rejected');
      setDeciding(null);
      ['approvals', 'approvals-count', 'quotes', 'quote', 'lead', 'leads'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
  });
  const closure = deciding?.a.type === 'ORDER_CLOSURE';

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Approvals" subtitle={data?.canDecide ? 'Discounts above a salesperson’s limit or below the floor price, orders waiting to be closed, and extra places on a full subsidy scheme.' : 'What you have sent for approval.'} />
      <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-slate-200">
        {(['pending', 'all'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
            {t === 'pending' ? 'Waiting' : 'All'}
          </button>
        ))}
        <div className="mb-1.5 ml-auto flex gap-1">
          {([['', 'Everything'], ['QUOTE_DISCOUNT', 'Discounts'], ['ORDER_CLOSURE', 'Order closures'], ['SUBSIDY_ROOM', 'Subsidy room']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setKind(k)} className={cx('rounded-full px-3 py-1 text-sm', kind === k ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50')}>{l}</button>
          ))}
        </div>
      </div>
      {isLoading || !data ? <Spinner /> : (
        <div className="space-y-3">
          {!data.items.length && (
            <Card className="flex flex-col items-center p-12 text-center text-sm text-slate-500">
              <ShieldCheck className="mb-2 size-8 text-slate-300" />
              {tab === 'pending' ? 'Nothing waiting for approval.' : 'No approval requests yet.'}
            </Card>
          )}
          {data.items.map((a) => (
            <Card key={a.id} className="flex flex-wrap items-start gap-4 p-4">
              <div className={cx('grid size-9 shrink-0 place-items-center rounded-lg', a.type === 'ORDER_CLOSURE' ? 'bg-emerald-50 text-emerald-700' : a.type === 'SUBSIDY_ROOM' ? 'bg-sky-50 text-sky-700' : 'bg-amber-50 text-amber-700')}>
                {a.type === 'ORDER_CLOSURE' ? <Handshake className="size-5" /> : a.type === 'SUBSIDY_ROOM' ? <Landmark className="size-5" /> : <Percent className="size-5" />}
              </div>
              <div className="min-w-0 flex-1">
                {a.type === 'ORDER_CLOSURE' ? <ClosureBody a={a} /> : a.type === 'SUBSIDY_ROOM' ? <RoomBody a={a} /> : <DiscountBody a={a} />}
                <p className="mt-1 text-xs text-slate-500">
                  Asked by {a.requestedBy.name}, {fmtDate(a.createdAt)}{a.note && <> · “{a.note}”</>}
                  {a.decidedBy && <> · {a.status.toLowerCase()} by {a.decidedBy.name}{a.decisionNote && `: ${a.decisionNote}`}</>}
                </p>
              </div>
              {a.canDecide && a.status === 'PENDING' && (
                <div className="flex gap-2">
                  <Button onClick={() => { setNote(''); decide.reset(); setDeciding({ a, approve: true }); }}><Check className="size-4" /> Approve</Button>
                  <Button variant="secondary" onClick={() => { setNote(''); decide.reset(); setDeciding({ a, approve: false }); }}><X className="size-4" /> Reject</Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!deciding} title={deciding?.approve ? (closure ? 'Approve and close the order' : 'Approve discount') : (closure ? 'Send the order back' : 'Reject discount')} onClose={() => setDeciding(null)}
        footer={<><Button variant="secondary" onClick={() => setDeciding(null)}>Cancel</Button><Button variant={deciding?.approve ? 'primary' : 'danger'} loading={decide.isPending} onClick={() => decide.mutate()}>{deciding?.approve ? 'Approve' : 'Reject'}</Button></>}>
        {deciding?.a.type === 'SUBSIDY_ROOM' && <p className="text-sm text-slate-600">{deciding.approve ? 'This customer may go on the scheme even though this period’s places are used up.' : 'The customer will need another scheme, or to wait for the next period.'}</p>}
        {closure && <p className="text-sm text-slate-600">{deciding?.approve ? 'The lead moves to Won and the order counts towards targets and incentives.' : 'The lead stays open so the salesperson can fix the documents and send it again.'}</p>}
        <Field label={closure && !deciding?.approve ? 'What needs fixing?' : 'Note for the salesperson (optional)'}><Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorText error={decide.error} />
      </Modal>
    </div>
  );
}

function DiscountBody({ a }: { a: Approval }) {
  const below = a.data.belowFloor ?? [];
  const overLimit = (a.data.discountPct ?? 0) > (a.data.limit ?? 0);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Discount</span>
        {a.quote ? <Link to={`/sales/quotes/${a.quote.id}`} className="font-mono text-sm font-semibold text-slate-900 hover:underline">{a.quote.number}</Link> : <span className="text-sm">Quote deleted</span>}
        {a.quote && <span className="text-sm text-slate-600">for <Link to={`/sales/leads/${a.quote.lead.id}`} className="hover:underline">{a.quote.lead.name}</Link></span>}
        <Badge color={COLOR[a.status]}>{a.status.toLowerCase()}</Badge>
      </div>
      <p className="mt-1 text-sm text-slate-700">
        <b className={cx(overLimit && 'text-amber-800')}>{a.data.discountPct}%</b> discount (limit {a.data.limit}%) · total {money(a.data.total ?? 0)}
        {a.quote && <span className="text-slate-500"> · discount {money(a.quote.discountAmount)}</span>}
      </p>
      {below.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-sm text-amber-800">
          {below.map((b, i) => <li key={i}>Below floor: {b.name} at {money(b.price)} (floor {money(b.floor)})</li>)}
        </ul>
      )}
    </>
  );
}

function ClosureBody({ a }: { a: Approval }) {
  const docs = a.data.documents ?? [];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Order closure</span>
        {a.lead ? <Link to={`/sales/leads/${a.lead.id}`} className="text-sm font-semibold text-slate-900 hover:underline">{a.lead.name}</Link> : <span className="text-sm">Lead deleted</span>}
        {a.lead && <span className="text-xs text-slate-500">{a.lead.code}{a.lead.city && ` · ${a.lead.city}`}</span>}
        <Badge color={COLOR[a.status]}>{a.status.toLowerCase()}</Badge>
      </div>
      <p className="mt-1 text-sm text-slate-700">
        {a.data.value != null ? <>Order value <b>{money(a.data.value)}</b></> : 'No quote attached'}
        {a.data.kw != null && <> · {a.data.kw} kW</>}
        {a.quote && <> · quote <Link to={`/sales/quotes/${a.quote.id}`} className="font-mono hover:underline">{a.quote.number}</Link></>}
      </p>
      {docs.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {docs.map((d) => (
            <button key={d.key} onClick={() => openFile(d.key)} className="flex items-center gap-1.5 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:border-brand-300 hover:bg-brand-50">
              <FileText className="size-3.5" /> {d.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function RoomBody({ a }: { a: Approval }) {
  const d = a.data as { scheme?: string; used?: number; limit?: number };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">Subsidy room</span>
        {a.lead ? <Link to={`/sales/leads/${a.lead.id}`} className="text-sm font-semibold text-slate-900 hover:underline">{a.lead.name}</Link> : <span className="text-sm">Lead deleted</span>}
        {a.lead && <span className="text-xs text-slate-500">{a.lead.code}{a.lead.city && ` · ${a.lead.city}`}</span>}
        <Badge color={COLOR[a.status]}>{a.status.toLowerCase()}</Badge>
      </div>
      <p className="mt-1 text-sm text-slate-700"><b>{d.scheme}</b> has used {d.used} of {d.limit} places this period; one more is asked for.</p>
    </>
  );
}
