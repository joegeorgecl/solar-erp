import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { lakh } from '../../lib/periods';

type Basis = 'self' | 'team' | 'self_team';
type Mode = 'marginal' | 'flat';
type Slab = { from: number; to: number | null; rate: number };
interface Policy {
  id: string; name: string; roleId: string; role: { id: string; name: string }; segment: string | null; validFrom: string; validTo: string;
  status: 'ACTIVE' | 'DRAFT'; basis: Basis; mode: Mode; slabs: Slab[]; perKw: number | null;
}
interface Row {
  userId: string; name: string; role: string; region: string; policy: { id: string; name: string; basis: Basis };
  orders: number; selfRevenue: number; teamRevenue: number; revenue: number; kw: number; fromSlabs: number; fromKw: number; incentive: number;
}
interface Month { month: string; rows: Row[]; total: number; byRole: { role: string; people: number; total: number; average: number }[] }

const BASIS: Record<Basis, string> = { self: 'Own orders', team: "Team's orders", self_team: 'Own + team orders' };
const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const thisMonth = () => new Date().toLocaleDateString('en-CA').slice(0, 7);

/** Same rule as the server: marginal = each slab's rate on the part in it; flat = the reached slab's rate on everything. */
function slabIncentive(amount: number, slabs: Slab[], mode: Mode) {
  const sorted = [...slabs].sort((a, b) => a.from - b.from);
  if (mode === 'flat') {
    const s = sorted.filter((x) => amount >= x.from && (x.to == null || amount < x.to)).pop();
    return { total: s ? Math.round((amount * s.rate) / 100) : 0, parts: sorted.map((x) => ({ ...x, amount: x === s ? Math.round((amount * x.rate) / 100) : 0 })) };
  }
  const parts = sorted.map((x) => ({ ...x, amount: Math.round((Math.max(0, Math.min(amount, x.to ?? Infinity) - x.from) * x.rate) / 100) }));
  return { total: parts.reduce((a, p) => a + p.amount, 0), parts };
}

export default function IncentivesPage() {
  const can = useCan();
  const all = can('incentives.view_all');
  const manage = can('incentives.manage');
  const [tab, setTab] = useState<'month' | 'policies'>('month');
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={all ? 'Incentives' : 'My incentive'} subtitle="Worked out from orders won in the month, using the policy for each person's role." />
      {manage && (
        <div className="mb-4 flex gap-1 border-b border-slate-200">
          {([['month', 'Monthly incentives'], ['policies', 'Policies']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700')}>{l}</button>
          ))}
        </div>
      )}
      {tab === 'month' ? <MonthView all={all} /> : <Policies />}
    </div>
  );
}

function MonthView({ all }: { all: boolean }) {
  const [month, setMonth] = useState(thisMonth());
  const [role, setRole] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['incentives', month], queryFn: () => get<Month>(`/sales/incentives?month=${month}`) });
  const rows = data?.rows.filter((r) => !role || r.role === role) ?? [];

  const exportCsv = () => {
    const head = ['Name', 'Role', 'Region', 'Policy', 'Orders', 'Own revenue', 'Team revenue', 'Revenue counted', 'kW', 'From slabs', 'From kW', 'Incentive'];
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((r) => [r.name, r.role, r.region, r.policy.name, r.orders, r.selfRevenue, r.teamRevenue, r.revenue, r.kw, r.fromSlabs, r.fromKw, r.incentive].map(cell).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + [head.map(cell).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `incentives-${month}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="w-44"><Input type="month" aria-label="Month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
        {all && data && data.byRole.length > 1 && (
          <div className="w-48"><Select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{data.byRole.map((r) => <option key={r.role}>{r.role}</option>)}</Select></div>
        )}
        {all && rows.length > 0 && <Button variant="secondary" className="ml-auto" onClick={exportCsv}><Download className="size-4" /> Export for payroll</Button>}
      </div>
      {isLoading || !data ? <Spinner /> : (
        <>
          {all && (
            <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Card className="bg-brand-600 p-4 text-white"><div className="text-sm text-brand-100">Total incentives</div><div className="mt-1 text-2xl font-semibold tabular-nums">{inr(data.total)}</div></Card>
              {data.byRole.map((r) => (
                <Card key={r.role} className="p-4">
                  <div className="text-sm text-slate-500">Average, {r.role}</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">{inr(r.average)}</div>
                  <div className="text-xs text-slate-500">{r.people} {r.people === 1 ? 'person' : 'people'}</div>
                </Card>
              ))}
            </div>
          )}
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>{['Name', 'Policy', 'Orders', 'Own revenue', 'Team revenue', 'kW', 'Incentive'].map((h, i) => <th key={h} className={cx('px-4 py-3 font-medium', i > 1 && 'text-right')}>{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {rows.map((r) => (
                  <tr key={r.userId}>
                    <td className="px-4 py-3"><div className="font-medium">{r.name}</div><div className="text-xs text-slate-500">{[r.role, r.region].filter(Boolean).join(' · ')}</div></td>
                    <td className="px-4 py-3"><div>{r.policy.name}</div><div className="text-xs text-slate-500">{BASIS[r.policy.basis]}</div></td>
                    <td className="px-4 py-3 text-right">{r.orders}</td>
                    <td className="px-4 py-3 text-right">{lakh(r.selfRevenue)}</td>
                    <td className="px-4 py-3 text-right">{r.policy.basis === 'self' ? '—' : lakh(r.teamRevenue)}</td>
                    <td className="px-4 py-3 text-right">{Math.round(r.kw * 100) / 100}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="font-semibold text-emerald-700">{inr(r.incentive)}</div>
                      {r.fromKw > 0 && <div className="text-xs text-slate-500">{inr(r.fromSlabs)} slabs + {inr(r.fromKw)} per kW</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <p className="p-12 text-center text-sm text-slate-500">{all ? 'Nobody has an incentive policy for this month. Add one under Policies.' : 'Your role has no incentive policy for this month.'}</p>}
          </Card>
          <p className="mt-2 text-xs text-slate-500">Figures change until the month is over, as orders are closed. Revenue is the accepted quote's total including GST.</p>
        </>
      )}
    </>
  );
}

// ── Policies ──

function Policies() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['incentive-policies'], queryFn: () => get<{ items: Policy[]; roles: { id: string; name: string }[] }>('/sales/incentives/policies') });
  const [editing, setEditing] = useState<Policy | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (p: Policy) => del(`/sales/incentives/policies/${p.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['incentive-policies'] }); qc.invalidateQueries({ queryKey: ['incentives'] }); toast('ok', 'Policy deleted'); },
  });
  if (isLoading || !data) return <Spinner />;
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-slate-600">One policy per role and period. If a person has two roles, the newest policy of either applies.</p>
        <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New policy</Button>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>{['Policy', 'Role', 'Valid', 'Counts', 'Slabs', 'Status', ''].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.items.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3 font-medium">{p.name}{p.segment && <div className="text-xs font-normal text-slate-500">{p.segment} only</div>}</td>
                <td className="px-4 py-3">{p.role.name}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{day(p.validFrom)} – {day(p.validTo)}</td>
                <td className="px-4 py-3 text-slate-600">{BASIS[p.basis]}</td>
                <td className="px-4 py-3 text-slate-600">
                  {p.slabs.map((s) => `${lakh(s.from)}–${s.to == null ? '∞' : lakh(s.to)}: ${s.rate}%`).join(', ') || '—'}
                  {p.perKw ? <div className="text-xs">+ {inr(p.perKw)} per kW</div> : null}
                </td>
                <td className="px-4 py-3"><Badge color={p.status === 'ACTIVE' ? 'green' : 'amber'}>{p.status === 'ACTIVE' ? 'Active' : 'Draft'}</Badge></td>
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  <Button variant="ghost" onClick={() => setEditing(p)}>Edit</Button>
                  <Button variant="ghost" aria-label={`Delete ${p.name}`} onClick={() => confirm(`Delete the policy "${p.name}"?`) && remove.mutate(p)}><Trash2 className="size-4" /></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.items.length && <p className="p-12 text-center text-sm text-slate-500">No incentive policies yet.</p>}
      </Card>
      {editing && <PolicyModal policy={editing === 'new' ? null : editing} roles={data.roles} onClose={() => setEditing(null)} />}
    </>
  );
}

type SlabForm = { from: string; to: string; rate: string };
const L = 100_000; // slabs are typed in lakh

function PolicyModal({ policy, roles, onClose }: { policy: Policy | null; roles: { id: string; name: string }[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const fy = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const [f, setF] = useState({
    name: policy?.name ?? '', roleId: policy?.roleId ?? '', segment: policy?.segment ?? '',
    validFrom: policy?.validFrom.slice(0, 10) ?? `${fy}-04-01`, validTo: policy?.validTo.slice(0, 10) ?? `${fy + 1}-03-31`,
    status: policy?.status ?? 'ACTIVE', basis: policy?.basis ?? 'self', mode: policy?.mode ?? 'marginal', perKw: policy?.perKw ? String(policy.perKw) : '',
  });
  const [slabs, setSlabs] = useState<SlabForm[]>(
    policy?.slabs.map((s) => ({ from: String(s.from / L), to: s.to == null ? '' : String(s.to / L), rate: String(s.rate) })) ?? [{ from: '0', to: '10', rate: '1' }, { from: '10', to: '', rate: '1.5' }],
  );
  const [preview, setPreview] = useState('15');

  const parsed: Slab[] = slabs.map((s) => ({ from: Math.round(Number(s.from) * L), to: s.to === '' ? null : Math.round(Number(s.to) * L), rate: Number(s.rate) }));
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, segment: f.segment || null, perKw: f.perKw === '' ? null : Number(f.perKw), slabs: parsed };
      return policy ? patch(`/sales/incentives/policies/${policy.id}`, body) : post('/sales/incentives/policies', body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['incentive-policies'] }); qc.invalidateQueries({ queryKey: ['incentives'] }); toast('ok', 'Policy saved'); onClose(); },
  });
  const setSlab = (i: number, k: keyof SlabForm, v: string) => setSlabs(slabs.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const addSlab = () => {
    const last = slabs[slabs.length - 1];
    setSlabs([...slabs.slice(0, -1), ...(last ? [{ ...last, to: last.to || String(Number(last.from) + 10) }] : []), { from: last ? last.to || String(Number(last.from) + 10) : '0', to: '', rate: '' }]);
  };
  const amount = Number(preview) * L || 0;
  const calc = slabIncentive(amount, parsed.filter((s) => Number.isFinite(s.rate)), f.mode as Mode);
  const valid = f.name.trim() && f.roleId && f.validFrom && f.validTo && slabs.every((s) => s.from !== '' && s.rate !== '');

  return (
    <Modal open wide title={policy ? 'Edit incentive policy' : 'New incentive policy'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>Save policy</Button></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2"><Field label="Policy name *"><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Sales executives FY 26-27" /></Field></div>
        <Field label="Role *"><Select value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })}><option value="">Choose…</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Field label="Valid from *"><Input type="date" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} /></Field>
        <Field label="Valid to *"><Input type="date" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} /></Field>
        <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Policy['status'] })}><option value="ACTIVE">Active</option><option value="DRAFT">Draft (not used)</option></Select></Field>
        <Field label="Revenue counted"><Select value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value as Basis })}>{Object.entries(BASIS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Segment"><Input list="inc-segments" value={f.segment} onChange={(e) => setF({ ...f, segment: e.target.value })} placeholder="All segments" /><datalist id="inc-segments"><option value="Residential" /><option value="Commercial" /></datalist></Field>
        <Field label="Extra per kW sold (₹)"><Input type="number" min={0} value={f.perKw} onChange={(e) => setF({ ...f, perKw: e.target.value })} placeholder="none" /></Field>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold">Revenue slabs (₹ lakh)</h3>
          <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
            {(['marginal', 'flat'] as const).map((m) => (
              <button key={m} onClick={() => setF({ ...f, mode: m })} className={cx('rounded-md px-2.5 py-1', f.mode === m ? 'bg-slate-900 text-white' : 'text-slate-600')}>
                {m === 'marginal' ? 'Each slab on its part' : 'Reached slab on everything'}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          {slabs.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="w-28 shrink-0"><Input aria-label={`Slab ${i + 1} from`} type="number" min={0} value={s.from} onChange={(e) => setSlab(i, 'from', e.target.value)} /></div>
              <span className="text-sm text-slate-500">to</span>
              <div className="w-28 shrink-0"><Input aria-label={`Slab ${i + 1} to`} type="number" min={0} placeholder="and above" value={s.to} onChange={(e) => setSlab(i, 'to', e.target.value)} /></div>
              <span className="whitespace-nowrap text-sm text-slate-500">lakh at</span>
              <div className="w-24 shrink-0"><Input aria-label={`Slab ${i + 1} rate`} type="number" min={0} max={100} step="0.01" value={s.rate} onChange={(e) => setSlab(i, 'rate', e.target.value)} /></div>
              <span className="text-sm text-slate-500">%</span>
              <button aria-label={`Remove slab ${i + 1}`} onClick={() => setSlabs(slabs.filter((_, j) => j !== i))} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <Button variant="secondary" onClick={addSlab}><Plus className="size-4" /> Add slab</Button>
        </div>
      </div>

      <div className="rounded-lg bg-slate-50 p-4">
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Try it: revenue in the month (₹ lakh)"><Input type="number" min={0} className="w-40" value={preview} onChange={(e) => setPreview(e.target.value)} /></Field>
          <div className="pb-2 text-sm">Incentive from slabs: <b className="text-lg tabular-nums text-emerald-700">{inr(calc.total)}</b> {amount > 0 && <span className="text-slate-500">({Math.round((calc.total / amount) * 10000) / 100}% of {lakh(amount)})</span>}</div>
        </div>
        <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
          {calc.parts.map((p, i) => <li key={i} className={cx(!p.amount && 'text-slate-400')}>{lakh(p.from)}–{p.to == null ? 'above' : lakh(p.to)} at {p.rate}%: {inr(p.amount)}</li>)}
        </ul>
      </div>
      <ErrorText error={save.error} />
    </Modal>
  );
}
