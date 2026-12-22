import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Target } from 'lucide-react';
import { Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { get, put } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { fyLabel, fyOf, lakh, monthLabel } from '../../lib/periods';
import { useSalesMeta } from '../../lib/sales';

type Metric = 'orders' | 'revenue' | 'kw';
type Scope = 'company' | 'region' | 'user';
type Line = { id: string; name: string; target: number; achieved: number; monthly: { target: number; achieved: number }[] };
type Progress = { metric: Metric; scope: Scope; months: { month: string; target: number; achieved: number }[]; regions: Line[]; users: Line[] };

const METRICS: { key: Metric; label: string }[] = [
  { key: 'revenue', label: 'Revenue' },
  { key: 'orders', label: 'Orders' },
  { key: 'kw', label: 'kW sold' },
];
const SEGMENTS = ['Residential', 'Commercial', 'Industrial'];
/** Periods inside a financial year, as indexes into its 12 months (April = 0). */
const PERIODS: { key: string; label: string; idx: number[] }[] = [
  { key: 'year', label: 'Full year', idx: [...Array(12).keys()] },
  { key: 'q1', label: 'Q1 (Apr–Jun)', idx: [0, 1, 2] },
  { key: 'q2', label: 'Q2 (Jul–Sep)', idx: [3, 4, 5] },
  { key: 'q3', label: 'Q3 (Oct–Dec)', idx: [6, 7, 8] },
  { key: 'q4', label: 'Q4 (Jan–Mar)', idx: [9, 10, 11] },
];

const fmtMetric = (m: Metric, n: number) => (m === 'revenue' ? lakh(n) : m === 'kw' ? `${Math.round(n * 100) / 100} kW` : String(n));
const pct = (a: number, t: number) => (t ? Math.round((a / t) * 1000) / 10 : null);

export default function TargetsPage() {
  const can = useCan();
  const manage = can('targets.manage');
  const { data: meta } = useSalesMeta();
  const [metric, setMetric] = useState<Metric>('revenue');
  const [fy, setFy] = useState(fyOf());
  const [segment, setSegment] = useState('');
  const [scope, setScope] = useState<Scope>(manage ? 'company' : 'user');
  const [refKey, setRefKey] = useState('');
  const [period, setPeriod] = useState('year');
  const [setting, setSetting] = useState(false);

  const ready = scope === 'company' || !manage || !!refKey;
  const q = new URLSearchParams({ metric, fy: String(fy), scope, ...(refKey && { refKey }), ...(segment && { segment }) });
  const { data, isLoading } = useQuery({ queryKey: ['targets', q.toString()], queryFn: () => get<Progress>(`/sales/targets/progress?${q}`), enabled: ready });

  const idx = PERIODS.find((p) => p.key === period)!.idx;
  const sum = (arr: { target: number; achieved: number }[]) => idx.reduce((a, i) => ({ target: a.target + arr[i].target, achieved: a.achieved + arr[i].achieved }), { target: 0, achieved: 0 });
  const tot = data ? sum(data.months) : { target: 0, achieved: 0 };
  const p = pct(tot.achieved, tot.target);
  const refs = scope === 'region' ? meta?.regions ?? [] : meta?.users ?? [];

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={manage ? 'Targets' : 'My target'} subtitle="Target against orders won. An order counts in the month it was closed, for the person it was assigned to and the lead's region."
        actions={manage && <Button onClick={() => setSetting(true)}><Target className="size-4" /> Set targets</Button>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {manage && (
          <div className="flex rounded-lg border border-slate-300 bg-white p-0.5">
            {(['company', 'region', 'user'] as const).map((s) => (
              <button key={s} onClick={() => { setScope(s); setRefKey(''); }} className={cx('rounded-md px-3 py-1.5 text-sm', scope === s ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50')}>
                {s === 'company' ? 'Company' : s === 'region' ? 'Region' : 'Person'}
              </button>
            ))}
          </div>
        )}
        {manage && scope !== 'company' && (
          <div className="w-48">
            <Select aria-label={scope === 'region' ? 'Region' : 'Person'} value={refKey} onChange={(e) => setRefKey(e.target.value)}>
              <option value="">{scope === 'region' ? 'Choose a region' : 'Choose a person'}</option>
              {refs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </div>
        )}
        <div className="w-36"><Select aria-label="Measure" value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>{METRICS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select></div>
        <div className="w-36"><Select aria-label="Segment" value={segment} onChange={(e) => setSegment(e.target.value)}><option value="">All segments</option>{SEGMENTS.map((s) => <option key={s}>{s}</option>)}</Select></div>
        <div className="w-32"><Select aria-label="Financial year" value={fy} onChange={(e) => setFy(Number(e.target.value))}>{[fyOf() - 1, fyOf(), fyOf() + 1].map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}</Select></div>
        <div className="w-40"><Select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>{PERIODS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select></div>
      </div>

      {!ready ? <Card className="p-10 text-center text-sm text-slate-500">Choose a {scope === 'region' ? 'region' : 'person'} to see their target.</Card> : isLoading || !data ? <Spinner /> : (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="Target" value={fmtMetric(metric, tot.target)} />
            <Stat label="Achieved" value={fmtMetric(metric, tot.achieved)} tone="green" />
            <Card className="p-4">
              <div className="text-sm text-slate-500">Achievement</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{p == null ? '—' : `${p}%`}</div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className={cx('h-full rounded-full', (p ?? 0) >= 100 ? 'bg-emerald-500' : 'bg-brand-500')} style={{ width: `${Math.min(100, p ?? 0)}%` }} /></div>
            </Card>
            <Stat label={tot.achieved >= tot.target ? 'Ahead of target by' : 'Still to go'} value={fmtMetric(metric, Math.abs(tot.target - tot.achieved))} tone={tot.achieved >= tot.target && tot.target ? 'green' : undefined} />
          </div>

          <MonthChart metric={metric} months={data.months} highlight={idx} />
          {!tot.target && <p className="text-sm text-slate-500">No target set for this {period === 'year' ? 'year' : 'period'}{manage ? '. Use "Set targets" to add one.' : '.'}</p>}

          {data.regions.length > 0 && <Breakdown title="By region" metric={metric} rows={data.regions} sum={sum} />}
          {data.users.length > 0 && <Breakdown title="By person" metric={metric} rows={data.users} sum={sum} />}
        </div>
      )}

      {setting && <SetTargets onClose={() => setSetting(false)} initial={{ metric, fy, segment, scope, refKey }} />}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'green' }) {
  return (
    <Card className="p-4">
      <div className="text-sm text-slate-500">{label}</div>
      <div className={cx('mt-1 text-2xl font-semibold tabular-nums', tone === 'green' && 'text-emerald-700')}>{value}</div>
    </Card>
  );
}

/** Target and achieved, month by month. The months of the chosen period are in full colour. */
function MonthChart({ metric, months, highlight }: { metric: Metric; months: Progress['months']; highlight: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...months.flatMap((m) => [m.target, m.achieved]));
  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h2 className="text-sm font-semibold">Month by month</h2>
        <span className="flex items-center gap-1.5 text-xs text-slate-600"><span className="size-2.5 rounded-sm bg-slate-300" /> Target</span>
        <span className="flex items-center gap-1.5 text-xs text-slate-600"><span className="size-2.5 rounded-sm bg-brand-600" /> Achieved</span>
        {hover != null && (
          <span className="ml-auto text-xs text-slate-600">
            <b>{monthLabel(months[hover].month)}</b>: target {fmtMetric(metric, months[hover].target)} · achieved {fmtMetric(metric, months[hover].achieved)}
          </span>
        )}
      </div>
      <div className="flex h-48 items-end gap-2" onMouseLeave={() => setHover(null)}>
        {months.map((m, i) => (
          <div key={m.month} className={cx('flex h-full flex-1 cursor-default flex-col justify-end', !highlight.includes(i) && 'opacity-35')} onMouseEnter={() => setHover(i)}>
            <div className="flex flex-1 items-end justify-center gap-0.5">
              <div className="w-1/2 max-w-5 rounded-t bg-slate-300" style={{ height: `${(m.target / max) * 100}%`, minHeight: m.target ? 3 : 0 }} />
              <div className="w-1/2 max-w-5 rounded-t bg-brand-600" style={{ height: `${(m.achieved / max) * 100}%`, minHeight: m.achieved ? 3 : 0 }} />
            </div>
            <div className={cx('mt-1 text-center text-[11px]', hover === i ? 'font-medium text-slate-900' : 'text-slate-500')}>{monthLabel(m.month)}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Breakdown({ title, metric, rows, sum }: { title: string; metric: Metric; rows: Line[]; sum: (a: Line['monthly']) => { target: number; achieved: number } }) {
  const list = rows.map((r) => ({ ...r, ...sum(r.monthly) })).sort((a, b) => b.achieved - a.achieved);
  return (
    <Card className="overflow-x-auto">
      <h2 className="px-5 pt-4 text-sm font-semibold">{title}</h2>
      <table className="mt-2 w-full text-sm">
        <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr><th className="px-5 py-2 font-medium">Name</th><th className="px-4 py-2 text-right font-medium">Target</th><th className="px-4 py-2 text-right font-medium">Achieved</th><th className="w-64 px-5 py-2 font-medium">Progress</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {list.map((r) => {
            const p = pct(r.achieved, r.target);
            return (
              <tr key={r.id}>
                <td className="px-5 py-2.5 font-medium">{r.name}</td>
                <td className="px-4 py-2.5 text-right">{r.target ? fmtMetric(metric, r.target) : '—'}</td>
                <td className="px-4 py-2.5 text-right">{fmtMetric(metric, r.achieved)}</td>
                <td className="px-5 py-2.5">
                  {p == null ? <span className="text-xs text-slate-400">No target</span> : (
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className={cx('h-full rounded-full', p >= 100 ? 'bg-emerald-500' : 'bg-brand-500')} style={{ width: `${Math.min(100, p)}%` }} /></div>
                      <span className="w-12 text-right text-xs text-slate-600">{p}%</span>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

/** Twelve monthly figures for one line (company, region or person), with a helper to spread a yearly figure evenly. */
function SetTargets({ onClose, initial }: { onClose: () => void; initial: { metric: Metric; fy: number; segment: string; scope: Scope; refKey: string } }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useSalesMeta();
  const [k, setK] = useState(initial);
  const [values, setValues] = useState<string[] | null>(null);
  const [yearly, setYearly] = useState('');
  const ready = k.scope === 'company' || !!k.refKey;
  const q = new URLSearchParams({ metric: k.metric, fy: String(k.fy), scope: k.scope, ...(k.refKey && { refKey: k.refKey }), ...(k.segment && { segment: k.segment }) });
  const existing = useQuery({ queryKey: ['target-setup', q.toString()], queryFn: () => get<{ months: { month: string; value: number }[] }>(`/sales/targets/setup?${q}`), enabled: ready });
  useEffect(() => { setValues(existing.data ? existing.data.months.map((m) => (m.value ? String(m.value) : '')) : null); }, [existing.data]);

  const unit = k.metric === 'revenue' ? '₹' : k.metric === 'kw' ? 'kW' : 'orders';
  const save = useMutation({
    mutationFn: () => put('/sales/targets/setup', { metric: k.metric, scope: k.scope, refKey: k.refKey || undefined, segment: k.segment, fy: k.fy, values: values!.map((v) => Number(v) || 0) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['targets'] }); qc.invalidateQueries({ queryKey: ['target-setup'] }); toast('ok', 'Targets saved'); onClose(); },
  });
  const spread = () => {
    const total = Number(yearly);
    if (!(total > 0)) return;
    const each = k.metric === 'orders' ? Math.floor(total / 12) : Math.round((total / 12) * 100) / 100;
    const rest = Math.round((total - each * 11) * 100) / 100; // March takes the rounding difference
    setValues(Array.from({ length: 12 }, (_, i) => String(i === 11 ? rest : each)));
  };
  const total = values?.reduce((a, v) => a + (Number(v) || 0), 0) ?? 0;
  const months = existing.data?.months ?? [];
  const refs = k.scope === 'region' ? meta?.regions ?? [] : meta?.users ?? [];

  return (
    <Modal open wide title="Set targets" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ready || !values} loading={save.isPending} onClick={() => save.mutate()}>Save targets</Button></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="For">
          <Select value={k.scope} onChange={(e) => setK({ ...k, scope: e.target.value as Scope, refKey: '' })}>
            <option value="company">The whole company</option><option value="region">A region</option><option value="user">A person</option>
          </Select>
        </Field>
        {k.scope !== 'company' ? (
          <Field label={k.scope === 'region' ? 'Region' : 'Person'}>
            <Select value={k.refKey} onChange={(e) => setK({ ...k, refKey: e.target.value })}><option value="">Choose…</option>{refs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
          </Field>
        ) : <div className="hidden sm:block" />}
        <Field label="Financial year"><Select value={k.fy} onChange={(e) => setK({ ...k, fy: Number(e.target.value) })}>{[fyOf() - 1, fyOf(), fyOf() + 1].map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}</Select></Field>
        <Field label="Measure"><Select value={k.metric} onChange={(e) => setK({ ...k, metric: e.target.value as Metric })}>{METRICS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select></Field>
        <Field label="Segment"><Select value={k.segment} onChange={(e) => setK({ ...k, segment: e.target.value })}><option value="">All segments</option>{SEGMENTS.map((s) => <option key={s}>{s}</option>)}</Select></Field>
      </div>
      {!ready ? <p className="text-sm text-slate-500">Choose who this target is for.</p> : !values ? <Spinner /> : (
        <>
          <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3">
            <Field label={`Yearly total (${unit})`}><Input type="number" min={0} value={yearly} onChange={(e) => setYearly(e.target.value)} /></Field>
            <Button variant="secondary" onClick={spread} disabled={!(Number(yearly) > 0)}>Spread over 12 months</Button>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            {months.map((m, i) => (
              <Field key={m.month} label={`${monthLabel(m.month)} ${m.month.slice(2, 4)}`}>
                <Input type="number" min={0} step={k.metric === 'orders' ? 1 : 0.01} value={values[i]} onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))} />
              </Field>
            ))}
          </div>
          <p className="text-sm text-slate-600">Year total: <b className="tabular-nums">{fmtMetric(k.metric, total)}</b>. Months left empty have no target.</p>
        </>
      )}
      <ErrorText error={save.error} />
    </Modal>
  );
}
