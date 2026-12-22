import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Copy, Pencil, Printer, Send, ShieldCheck, Trash2, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Spinner, fmtDate, useToast } from '../../components/ui';
import { del, get, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { STATUS, money, type Quote } from '../../lib/quotes';
import QuoteDocument from './QuoteDocument';

export default function QuoteDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const can = useCan();
  const { data: q, isError, error } = useQuery({ queryKey: ['quote', id], queryFn: () => get<Quote>(`/sales/quotes/${id}`) });
  const [dialog, setDialog] = useState<'approval' | 'accept' | 'decline' | 'decide' | null>(null);
  const [text, setText] = useState('');
  const [markWon, setMarkWon] = useState(true);
  const [approve, setApprove] = useState(true);
  const closure = useQuery({ queryKey: ['closure-settings'], queryFn: () => get<{ closureApproval: boolean }>('/sales/closure-settings') });
  const needsApproval = !!closure.data?.closureApproval;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['quote', id] });
    qc.invalidateQueries({ queryKey: ['quotes'] });
    qc.invalidateQueries({ queryKey: ['approvals'] });
    qc.invalidateQueries({ queryKey: ['approvals-count'] });
    if (q) qc.invalidateQueries({ queryKey: ['lead', q.lead.id] });
    qc.invalidateQueries({ queryKey: ['leads'] });
  };
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: object }) => post(`/sales/quotes/${id}/${path}`, body ?? {}),
    onSuccess: (_r, v) => {
      refresh();
      setDialog(null);
      toast('ok', { send: 'Marked as sent', 'request-approval': 'Sent for approval', accept: 'Marked as accepted', decline: 'Marked as declined' }[v.path] ?? 'Done');
    },
  });
  const decide = useMutation({
    mutationFn: (approvalId: string) => post(`/sales/approvals/${approvalId}/decide`, { approve, note: text.trim() || undefined }),
    onSuccess: () => { refresh(); setDialog(null); toast('ok', approve ? 'Discount approved' : 'Discount rejected'); },
  });
  const copy = useMutation({
    mutationFn: () => post<{ id: string; number: string }>(`/sales/quotes/${id}/duplicate`),
    onSuccess: (n) => { refresh(); toast('ok', `${n.number} created`); nav(`/sales/quotes/${n.id}/edit`); },
  });
  const remove = useMutation({
    mutationFn: () => del(`/sales/quotes/${id}`),
    onSuccess: () => { refresh(); toast('ok', 'Quote deleted'); nav(q ? `/sales/leads/${q.lead.id}` : '/sales/quotes'); },
    onError: (e) => toast('err', (e as Error).message),
  });

  if (isError) return <Card className="mx-auto max-w-lg p-8 text-center"><ErrorText error={error} /><Link className="mt-3 inline-block text-brand-600 underline" to="/sales/quotes">All quotes</Link></Card>;
  if (!q) return <Spinner />;

  const s = STATUS[q.status];
  const mine = q.canChange;
  const ready = !q.approvalRequired || q.status === 'APPROVED';
  const pending = q.approvals.find((a) => a.status === 'PENDING');
  const open = (d: typeof dialog) => { setText(''); act.reset(); decide.reset(); setDialog(d); };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <Link to={`/sales/leads/${q.lead.id}`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> {q.lead.name}</Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-slate-900">{q.number}</h1>
            <Badge color={s.color}>{s.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {money(q.total)} · {q.title ? `${q.title} · ` : ''}by {q.createdBy.name}, {fmtDate(q.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {q.canEdit && <Link to={`/sales/quotes/${q.id}/edit`}><Button variant="secondary"><Pencil className="size-4" /> Edit</Button></Link>}
          <a href={`/print/quotes/${q.id}`} target="_blank" rel="noreferrer"><Button variant="secondary"><Printer className="size-4" /> Print / PDF</Button></a>
          {can('quotes.create') && <Button variant="secondary" loading={copy.isPending} onClick={() => copy.mutate()}><Copy className="size-4" /> Copy</Button>}
          {q.canEdit && ['DRAFT', 'REJECTED', 'PENDING_APPROVAL'].includes(q.status) && (
            <Button variant="danger" title="Delete quote" onClick={() => confirm(`Delete ${q.number}? This cannot be undone.`) && remove.mutate()}><Trash2 className="size-4" /></Button>
          )}
        </div>
      </div>

      {/* What happens next */}
      <NextStep q={q} mine={mine} ready={ready} canApprove={can('quotes.approve')} pendingId={pending?.id}
        onSend={() => act.mutate({ path: 'send' })} sending={act.isPending && act.variables?.path === 'send'}
        onAsk={() => open('approval')} onAccept={() => { setMarkWon(q.lead.stage.kind !== 'WON'); open('accept'); }} onDecline={() => open('decline')}
        onDecide={(yes) => { setApprove(yes); open('decide'); }} />
      {act.isError && !dialog && <ErrorText error={act.error} />}

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div className="overflow-x-auto rounded-xl border border-slate-200 shadow-sm"><QuoteDocument q={q} /></div>
        <aside className="space-y-4">
          <Card className="p-4 text-sm">
            <h2 className="mb-2 font-semibold">Details</h2>
            <dl className="space-y-1.5">
              <Item k="Lead"><Link to={`/sales/leads/${q.lead.id}`} className="text-brand-700 hover:underline">{q.lead.code} {q.lead.name}</Link></Item>
              <Item k="Discount">{q.discountPct}% ({money(q.discountAmount)})</Item>
              {q.approvedBy && <Item k="Approved by">{q.approvedBy.name}, {fmtDate(q.approvedAt)}</Item>}
              {q.sentAt && <Item k="Sent">{fmtDate(q.sentAt)}</Item>}
              {q.decidedAt && <Item k={q.status === 'ACCEPTED' ? 'Accepted' : 'Declined'}>{fmtDate(q.decidedAt)}</Item>}
              {q.declineReason && <Item k="Reason">{q.declineReason}</Item>}
            </dl>
          </Card>
          {q.approvals.length > 0 && (
            <Card className="p-4 text-sm">
              <h2 className="mb-2 font-semibold">Approval history</h2>
              <ol className="space-y-3">
                {q.approvals.map((a) => (
                  <li key={a.id}>
                    <div className="flex items-center justify-between gap-2">
                      <span>{a.data.discountPct}% asked by {a.requestedBy.name}</span>
                      <Badge color={a.status === 'APPROVED' ? 'green' : a.status === 'REJECTED' ? 'red' : a.status === 'PENDING' ? 'amber' : 'gray'}>{a.status.toLowerCase()}</Badge>
                    </div>
                    {a.note && <p className="text-slate-600">“{a.note}”</p>}
                    {a.decidedBy && <p className="text-xs text-slate-500">{a.decidedBy.name}, {fmtDate(a.decidedAt)}{a.decisionNote && `: ${a.decisionNote}`}</p>}
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </aside>
      </div>

      <Modal open={dialog === 'approval'} title="Ask for discount approval" onClose={() => setDialog(null)}
        footer={<><Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button><Button loading={act.isPending} onClick={() => act.mutate({ path: 'request-approval', body: { note: text.trim() || undefined } })}>Send for approval</Button></>}>
        <p className="text-sm text-slate-600">This quote gives {q.discountPct}% discount ({money(q.discountAmount)}). Your limit is {q.myLimit}%.</p>
        <Field label="Why is the extra discount needed?"><Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Matching a competitor's offer" /></Field>
        <ErrorText error={act.error} />
      </Modal>

      <Modal open={dialog === 'accept'} title="Customer accepted the quote" onClose={() => setDialog(null)}
        footer={<><Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button><Button loading={act.isPending} onClick={() => act.mutate({ path: 'accept', body: { markWon: markWon && !needsApproval } })}>Mark as accepted</Button></>}>
        <p className="text-sm text-slate-600">{q.number} for {money(q.total)}. The lead's value will be set to this amount.</p>
        {q.lead.stage.kind !== 'WON' && needsApproval && (
          <p className="text-sm text-slate-600">To make the lead won, use <Link to={`/sales/leads/${q.lead.id}`} className="font-medium text-brand-700 underline">Close order</Link> on the lead and attach the documents for approval.</p>
        )}
        {q.lead.stage.kind !== 'WON' && !needsApproval && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-brand-600" checked={markWon} onChange={(e) => setMarkWon(e.target.checked)} />
            Also mark the lead as won (it is now “{q.lead.stage.name}”)
          </label>
        )}
        <ErrorText error={act.error} />
      </Modal>

      <Modal open={dialog === 'decline'} title="Customer declined the quote" onClose={() => setDialog(null)}
        footer={<><Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button><Button variant="danger" loading={act.isPending} onClick={() => act.mutate({ path: 'decline', body: { reason: text.trim() || undefined } })}>Mark as declined</Button></>}>
        <Field label="Reason" hint="To revise and send again, use Copy instead."><Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Price too high" /></Field>
        <ErrorText error={act.error} />
      </Modal>

      <Modal open={dialog === 'decide'} title={approve ? 'Approve this discount' : 'Reject this discount'} onClose={() => setDialog(null)}
        footer={<><Button variant="secondary" onClick={() => setDialog(null)}>Cancel</Button><Button variant={approve ? 'primary' : 'danger'} loading={decide.isPending} onClick={() => pending && decide.mutate(pending.id)}>{approve ? 'Approve' : 'Reject'}</Button></>}>
        <p className="text-sm text-slate-600">{q.discountPct}% discount ({money(q.discountAmount)}) on {money(q.subtotal)}, asked by {pending?.requestedBy.name}.{pending?.note && ` “${pending.note}”`}</p>
        <Field label="Note (optional)"><Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={approve ? '' : 'e.g. Up to 6% is fine'} /></Field>
        <ErrorText error={decide.error} />
      </Modal>
    </div>
  );
}

function NextStep(p: {
  q: Quote; mine: boolean; ready: boolean; canApprove: boolean; pendingId?: string; sending: boolean;
  onSend: () => void; onAsk: () => void; onAccept: () => void; onDecline: () => void; onDecide: (yes: boolean) => void;
}) {
  const { q } = p;
  let msg: React.ReactNode = null;
  let actions: React.ReactNode = null;
  if (q.status === 'PENDING_APPROVAL') {
    msg = `Waiting for someone to approve the ${q.discountPct}% discount.`;
    if (p.canApprove && p.pendingId) actions = <><Button onClick={() => p.onDecide(true)}><Check className="size-4" /> Approve</Button><Button variant="secondary" onClick={() => p.onDecide(false)}><X className="size-4" /> Reject</Button></>;
  } else if (!p.mine) {
    return null;
  } else if ((q.status === 'DRAFT' || q.status === 'REJECTED') && !p.ready) {
    msg = q.status === 'REJECTED' ? 'The discount was rejected. Lower it and save, or ask again.' : `The ${q.discountPct}% discount is above your ${q.myLimit}% limit, so it needs approval before you send it.`;
    actions = <Button onClick={p.onAsk}><ShieldCheck className="size-4" /> Ask for approval</Button>;
  } else if (q.status === 'DRAFT' || q.status === 'APPROVED') {
    msg = q.status === 'APPROVED' ? 'Discount approved. Print or save it as PDF, send it to the customer, then mark it as sent.' : 'Print or save it as PDF, send it to the customer, then mark it as sent.';
    actions = <><Button loading={p.sending} onClick={p.onSend}><Send className="size-4" /> Mark as sent</Button><Button variant="secondary" onClick={p.onAccept}>Accepted</Button></>;
  } else if (q.status === 'SENT') {
    msg = 'Waiting for the customer. Record their answer here.';
    actions = <><Button onClick={p.onAccept}><Check className="size-4" /> Accepted</Button><Button variant="secondary" onClick={p.onDecline}><X className="size-4" /> Declined</Button></>;
  } else return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-brand-200 bg-brand-50/60 px-4 py-3">
      <span className="flex-1 text-sm text-slate-700">{msg}</span>
      <div className="flex gap-2">{actions}</div>
    </div>
  );
}

function Item({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right text-slate-800">{children}</dd></div>;
}
