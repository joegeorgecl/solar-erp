import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react';
import { Badge, Button, Card, Input, PageHeader, Spinner, cx } from '../../components/ui';
import { get } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { STATUS, money, type QuoteStatus, type QuoteSummary } from '../../lib/quotes';

type List = { items: QuoteSummary[]; total: number; page: number; pageSize: number; counts: Partial<Record<QuoteStatus, number>> };
const TABS: (QuoteStatus | '')[] = ['', 'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED', 'DECLINED', 'REJECTED'];
const d = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' });

export default function QuotesPage() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const can = useCan();
  const status = (params.get('status') ?? '') as QuoteStatus | '';
  const page = Number(params.get('page') ?? 1);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const qs = new URLSearchParams({ page: String(page), ...(status && { status }), ...(params.get('q') && { q: params.get('q')! }) });
  const { data, isLoading } = useQuery({ queryKey: ['quotes', qs.toString()], queryFn: () => get<List>(`/sales/quotes?${qs}`), placeholderData: keepPreviousData });
  const set = (k: string, v: string | null) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); if (k !== 'page') p.delete('page'); setParams(p); };

  if (isLoading || !data) return <Spinner />;
  const all = Object.values(data.counts).reduce((a, b) => a + (b ?? 0), 0);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Quotes" subtitle="Quotes for leads you can see." actions={can('quotes.create') && <Link to="/sales/quotes/new"><Button><Plus className="size-4" /> New quote</Button></Link>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map((t) => {
          const n = t ? data.counts[t] ?? 0 : all;
          if (t && !n && t !== 'DRAFT' && t !== 'SENT') return null;
          return (
            <button key={t || 'all'} onClick={() => set('status', t || null)}
              className={cx('rounded-full border px-3 py-1 text-xs', status === t ? 'border-brand-500 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50')}>
              {t ? STATUS[t].label : 'All'} <b className="font-semibold">{n}</b>
            </button>
          );
        })}
        <form className="relative ml-auto w-72" onSubmit={(e) => { e.preventDefault(); set('q', search.trim() || null); }}>
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input className="pl-9" placeholder="Search number, title or customer" value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => search !== (params.get('q') ?? '') && set('q', search.trim() || null)} />
        </form>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>{['Quote', 'Customer', 'Status', 'Discount', 'Total', 'By', 'Created', 'Valid until'].map((h) => <th key={h} className={cx('whitespace-nowrap px-4 py-3 font-medium', (h === 'Total' || h === 'Discount') && 'text-right')}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.items.map((q) => {
              const expired = q.validUntil && new Date(q.validUntil) < new Date() && ['DRAFT', 'APPROVED', 'SENT'].includes(q.status);
              return (
                <tr key={q.id} onClick={() => nav(`/sales/quotes/${q.id}`)} className="cursor-pointer hover:bg-slate-50">
                  <td className="px-4 py-3"><div className="font-mono text-xs font-medium text-slate-900">{q.number}</div>{q.title && <div className="text-xs text-slate-500">{q.title}</div>}</td>
                  <td className="px-4 py-3"><div className="font-medium">{q.lead.name}</div><div className="font-mono text-xs text-slate-400">{q.lead.code}</div></td>
                  <td className="whitespace-nowrap px-4 py-3"><Badge color={STATUS[q.status].color}>{STATUS[q.status].label}</Badge></td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-600">{q.discountPct ? `${q.discountPct}%` : '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{money(q.total)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{q.createdBy.name}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-500">{d(q.createdAt)}</td>
                  <td className={cx('whitespace-nowrap px-4 py-3', expired ? 'font-medium text-red-600' : 'text-slate-500')}>{q.validUntil ? d(q.validUntil) : '—'}{expired && ' (expired)'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!data.items.length && <p className="p-12 text-center text-sm text-slate-500">No quotes here yet. Make one from a lead's page.</p>}
      </Card>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-3 text-sm text-slate-600">
          Page {page} of {pages}
          <Button variant="secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}><ChevronLeft className="size-4" /></Button>
          <Button variant="secondary" disabled={page >= pages} onClick={() => set('page', String(page + 1))}><ChevronRight className="size-4" /></Button>
        </div>
      )}
    </div>
  );
}
