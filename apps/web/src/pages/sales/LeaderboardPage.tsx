import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Medal } from 'lucide-react';
import { Card, Input, PageHeader, Spinner, cx } from '../../components/ui';
import { get } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { lakh, PERIODS, periodRange, type Period } from '../../lib/periods';

type Tele = { rank: number; userId: string; name: string; role: string; calls: number; connected: number; qualified: number; conversion: number | null; tier: Tier | null };
type Sales = { rank: number; userId: string; name: string; role: string; visits: number; quotes: number; orders: number; revenue: number; kw: number; conversion: number | null; tier: Tier | null };
type Tier = 'Gold' | 'Silver' | 'Bronze';
const TIER_STYLE: Record<Tier, string> = { Gold: 'bg-amber-50 text-amber-800 ring-amber-200', Silver: 'bg-slate-100 text-slate-700 ring-slate-200', Bronze: 'bg-orange-50 text-orange-800 ring-orange-200' };
const TierBadge = ({ t }: { t: Tier | null }) => (t ? <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', TIER_STYLE[t])}>{t}</span> : <span className="text-slate-300">—</span>);
type Board = { kind: 'telecalling'; rows: Tele[] } | { kind: 'sales'; rows: Sales[] };

const MEDAL = ['text-amber-500', 'text-slate-400', 'text-orange-700'];

export default function LeaderboardPage() {
  const { data: me } = useMe();
  const [kind, setKind] = useState<'telecalling' | 'sales'>('telecalling');
  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const r = periodRange(period, custom);
  const q = `kind=${kind}&from=${r.from.toISOString()}&to=${r.to.toISOString()}`;
  const { data, isLoading } = useQuery({ queryKey: ['leaderboard', q], queryFn: () => get<Board>(`/sales/performance/leaderboard?${q}`) });

  const head = kind === 'telecalling'
    ? ['Rank', 'Name', 'Calls', 'Connected', 'Visits fixed', 'Conversion', 'Tier']
    : ['Rank', 'Name', 'Visits done', 'Quotes sent', 'Orders', 'Revenue', 'kW', 'Conversion', 'Tier'];

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Leaderboard" subtitle={kind === 'telecalling' ? 'Ranked by visits fixed, then connected calls. Conversion = visits fixed ÷ connected calls. Tier: gold for the top fifth, silver to the half, bronze after.' : 'Ranked by revenue won, then orders. Conversion = orders ÷ visits done. Tier: gold for the top fifth, silver to the half, bronze after.'} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-slate-300 bg-white p-0.5">
          {(['telecalling', 'sales'] as const).map((k) => (
            <button key={k} onClick={() => setKind(k)} className={cx('rounded-md px-3 py-1.5 text-sm font-medium', kind === k ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-50')}>
              {k === 'telecalling' ? 'Telecalling' : 'Field sales'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          {PERIODS.map((p) => (
            <button key={p.key} onClick={() => setPeriod(p.key)} className={cx('rounded-full px-3 py-1 text-sm', period === p.key ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50')}>{p.label}</button>
          ))}
        </div>
        {period === 'custom' && (
          <div className="flex items-center gap-2">
            <Input type="date" aria-label="From" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <span className="text-slate-400">to</span>
            <Input type="date" aria-label="To" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </div>
        )}
      </div>

      {isLoading || !data ? <Spinner /> : (
        <>
          {data.rows.length > 0 && (
            <div className="mb-4 grid gap-3 sm:grid-cols-3">
              {data.rows.slice(0, 3).map((x, i) => (
                <Card key={x.userId} className={cx('flex items-center gap-3 p-4', x.userId === me?.id && 'ring-2 ring-brand-500')}>
                  <Medal className={cx('size-8 shrink-0', MEDAL[i])} />
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{x.name}</div>
                    <div className="text-sm text-slate-500">
                      {data.kind === 'telecalling'
                        ? `${(x as Tele).qualified} visits fixed · ${(x as Tele).connected} connected`
                        : `${lakh((x as Sales).revenue)} · ${(x as Sales).orders} orders`}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
                <tr>{head.map((h, i) => <th key={h} className={cx('px-4 py-3 font-medium', i > 1 && 'text-right')}>{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {data.rows.map((x) => (
                  <tr key={x.userId} className={cx(x.userId === me?.id && 'bg-brand-50/60')}>
                    <td className="px-4 py-3 font-semibold text-slate-500">#{x.rank}</td>
                    <td className="px-4 py-3"><div className="font-medium">{x.name}{x.userId === me?.id && <span className="ml-2 text-xs text-brand-700">you</span>}</div><div className="text-xs text-slate-500">{x.role}</div></td>
                    {data.kind === 'telecalling' ? (
                      <>
                        <td className="px-4 py-3 text-right">{(x as Tele).calls}</td>
                        <td className="px-4 py-3 text-right">{(x as Tele).connected}</td>
                        <td className="px-4 py-3 text-right font-medium">{(x as Tele).qualified}</td>
                        <td className="px-4 py-3 text-right">{(x as Tele).conversion == null ? '—' : `${(x as Tele).conversion}%`}</td>
                        <td className="px-4 py-3 text-right"><TierBadge t={x.tier} /></td>
                      </>
                    ) : (
                      <>
                        <td className="px-4 py-3 text-right">{(x as Sales).visits}</td>
                        <td className="px-4 py-3 text-right">{(x as Sales).quotes}</td>
                        <td className="px-4 py-3 text-right">{(x as Sales).orders}</td>
                        <td className="px-4 py-3 text-right font-medium">{lakh((x as Sales).revenue)}</td>
                        <td className="px-4 py-3 text-right">{Math.round((x as Sales).kw * 100) / 100}</td>
                        <td className="px-4 py-3 text-right">{(x as Sales).conversion == null ? '—' : `${(x as Sales).conversion}%`}</td>
                        <td className="px-4 py-3 text-right"><TierBadge t={x.tier} /></td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.rows.length && <p className="p-12 text-center text-sm text-slate-500">No activity in this period yet.</p>}
          </Card>
        </>
      )}
    </div>
  );
}
