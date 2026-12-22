import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ShieldCheck, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Spinner, cx, fmtDate, useToast } from '../../components/ui';
import { get, post } from '../../lib/api';
import { money, type Approval } from '../../lib/quotes';

const COLOR = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red', CANCELLED: 'gray' } as const;

export default function ApprovalsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'pending' | 'all'>('pending');
  const { data, isLoading } = useQuery({ queryKey: ['approvals', tab], queryFn: () => get<{ items: Approval[]; canDecide: boolean }>(`/sales/approvals${tab === 'pending' ? '?status=pending' : ''}`) });
  const [deciding, setDeciding] = useState<{ a: Approval; approve: boolean } | null>(null);
  const [note, setNote] = useState('');

  const decide = useMutation({
    mutationFn: () => post(`/sales/approvals/${deciding!.a.id}/decide`, { approve: deciding!.approve, note: note.trim() || undefined }),
    onSuccess: () => {
      toast('ok', deciding!.approve ? 'Approved' : 'Rejected');
      setDeciding(null);
      ['approvals', 'approvals-count', 'quotes', 'quote'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
  });

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Approvals"
        subtitle={data?.canDecide ? 'Quotes whose discount is above the salesperson’s limit.' : 'Your requests for discounts above your limit.'}
      />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(['pending', 'all'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
            {t === 'pending' ? 'Waiting' : 'All'}
          </button>
        ))}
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
            <Card key={a.id} className="flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {a.quote ? <Link to={`/sales/quotes/${a.quote.id}`} className="font-mono text-sm font-semibold text-slate-900 hover:underline">{a.quote.number}</Link> : <span className="text-sm">Quote deleted</span>}
                  {a.quote && <span className="text-sm text-slate-600">for <Link to={`/sales/leads/${a.quote.lead.id}`} className="hover:underline">{a.quote.lead.name}</Link></span>}
                  <Badge color={COLOR[a.status]}>{a.status.toLowerCase()}</Badge>
                </div>
                <p className="mt-1 text-sm text-slate-700">
                  <b>{a.data.discountPct}%</b> discount (limit {a.data.limit}%) · total {money(a.data.total)}
                  {a.quote && <span className="text-slate-500"> · discount {money(a.quote.discountAmount)}</span>}
                </p>
                <p className="text-xs text-slate-500">
                  Asked by {a.requestedBy.name}, {fmtDate(a.createdAt)}{a.note && <> · “{a.note}”</>}
                  {a.decidedBy && <> · {a.status.toLowerCase()} by {a.decidedBy.name}{a.decisionNote && `: ${a.decisionNote}`}</>}
                </p>
              </div>
              {data.canDecide && a.status === 'PENDING' && (
                <div className="flex gap-2">
                  <Button onClick={() => { setNote(''); decide.reset(); setDeciding({ a, approve: true }); }}><Check className="size-4" /> Approve</Button>
                  <Button variant="secondary" onClick={() => { setNote(''); decide.reset(); setDeciding({ a, approve: false }); }}><X className="size-4" /> Reject</Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!deciding} title={deciding?.approve ? 'Approve discount' : 'Reject discount'} onClose={() => setDeciding(null)}
        footer={<><Button variant="secondary" onClick={() => setDeciding(null)}>Cancel</Button><Button variant={deciding?.approve ? 'primary' : 'danger'} loading={decide.isPending} onClick={() => decide.mutate()}>{deciding?.approve ? 'Approve' : 'Reject'}</Button></>}>
        <Field label="Note for the salesperson (optional)"><Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorText error={decide.error} />
      </Modal>
    </div>
  );
}
