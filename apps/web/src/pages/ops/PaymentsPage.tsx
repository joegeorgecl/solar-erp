import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleDollarSign } from 'lucide-react';
import { Card, PageHeader, Spinner, cx } from '../../components/ui';
import { get } from '../../lib/api';
import { rupees, type Payment } from '../../lib/ops';
import { PaymentRow } from './ProjectDetailPage';

type Tab = 'pending' | 'confirmed' | 'rejected' | 'all';

/** Customer payments logged by staff; accounts confirm them against the bank. */
export default function PaymentsPage() {
  const [tab, setTab] = useState<Tab>('pending');
  const { data, isLoading } = useQuery({ queryKey: ['payments', tab], queryFn: () => get<{ items: Payment[]; pending: { count: number; amount: number }; canConfirm: boolean }>(`/ops/payments?status=${tab}`) });
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Customer payments" subtitle={data?.canConfirm ? 'Check each payment has reached the bank, then confirm it. Payment steps on the project tick themselves.' : 'Payments you and others have logged, and whether accounts confirmed them.'} />
      {data && data.pending.count > 0 && (
        <Card className="mb-4 flex items-center gap-3 border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <CircleDollarSign className="size-5" /> {data.pending.count} payment{data.pending.count > 1 ? 's' : ''} ({rupees(data.pending.amount)}) waiting for accounts.
        </Card>
      )}
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {([['pending', 'Waiting'], ['confirmed', 'Confirmed'], ['rejected', 'Rejected'], ['all', 'All']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
        ))}
      </div>
      {isLoading || !data ? <Spinner /> : (
        <div className="space-y-2">
          {data.items.map((x) => <PaymentRow key={x.id} x={x} showProject />)}
          {!data.items.length && <Card className="p-12 text-center text-sm text-slate-500">{tab === 'pending' ? 'Nothing waiting. All logged payments are decided.' : 'No payments here.'}</Card>}
        </div>
      )}
    </div>
  );
}
