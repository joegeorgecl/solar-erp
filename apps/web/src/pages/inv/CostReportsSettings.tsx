import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Star, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, cx, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { addDaysKey, downloadCsv, rupees, shortDate, todayKey } from '../../lib/ops';
import { qty, useInvMeta, type Warehouse } from '../../lib/inv';
import type { BrandEntry } from '../../lib/sku-lists';

interface CostRow { id: string; code: string; name: string; city: string | null; status: string; value: number; material: number; other: number; budget: number; total: number }
interface CostDetail {
  project: { id: string; code: string; name: string; status: string; value: number; capacityKw: number | null };
  lines: { item: { id: string; sku: string; name: string; unit: string }; sent: number; back: number; used: number; cost: number }[];
  claims: { id: string; kind: string; category: string; amount: number; payee: string | null; spentOn: string; user: { name: string } }[];
  material: number; other: number; budget: number; total: number; margin: number;
}

/** What each project has cost so far: material sent (less usable returns) plus approved expenses and subcontractor bills. */
export function CostPage() {
  const [status, setStatus] = useState('running');
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['inv-cost', status], queryFn: () => get<CostRow[]>(`/inv/cost?status=${status === 'running' ? '' : status}`) });
  const pct = (r: { value: number; total: number }) => (r.value > 0 && r.total > 0 ? Math.round(((r.value - r.total) / r.value) * 100) : null);
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Project cost" subtitle="Material at the average cost when it left, less what came back usable, plus approved expenses and subcontractor bills."
        actions={data && data.length > 0 && <Button variant="secondary" onClick={() => downloadCsv(`project-cost-${todayKey()}.csv`, ['Project', 'Name', 'Status', 'Value', 'Planned material', 'Material', 'Other', 'Total cost', 'Margin'], data.map((r) => [r.code, r.name, r.status, r.value, r.budget, r.material, r.other, r.total, r.value - r.total]))}>Export</Button>} />
      <div className="mb-4 w-44"><Select aria-label="Projects" value={status} onChange={(e) => setStatus(e.target.value)}><option value="running">Running</option><option value="completed">Completed</option><option value="all">All</option></Select></div>
      {isLoading ? <Spinner /> : (
        <Table head={['Project', 'Value', 'Planned material', 'Material', 'Other', 'Total cost', 'Margin']} empty={!data?.length}>
          {data?.map((r) => {
            const m = pct(r);
            return (
              <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(r.id)}>
                <td className="px-4 py-3"><span className="font-medium">{r.code}</span> · {r.name}<div className="text-xs text-slate-500">{r.city ?? '—'}</div></td>
                <td className="px-4 py-3 tabular-nums">{rupees(r.value)}</td>
                <td className="px-4 py-3 tabular-nums text-slate-500">{r.budget ? rupees(r.budget) : '—'}</td>
                <td className={cx('px-4 py-3 tabular-nums', r.budget > 0 && r.material > r.budget * 1.05 && 'text-red-600')}>{rupees(r.material)}</td>
                <td className="px-4 py-3 tabular-nums">{rupees(r.other)}</td>
                <td className="px-4 py-3 font-medium tabular-nums">{rupees(r.total)}</td>
                <td className={cx('px-4 py-3 tabular-nums', m != null && m < 10 && 'text-red-600')}>{m == null ? '—' : `${rupees(r.value - r.total)} (${m}%)`}</td>
              </tr>
            );
          })}
        </Table>
      )}
      {open && <CostModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function CostModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useQuery({ queryKey: ['inv-cost', 'one', id], queryFn: () => get<CostDetail>(`/inv/cost/${id}`) });
  return (
    <Modal open wide title={data ? `${data.project.code} · ${data.project.name}` : 'Project cost'} onClose={onClose}>
      {!data ? <Spinner /> : <>
        <div className="grid gap-3 sm:grid-cols-4">
          {[['Value', data.project.value], ['Material', data.material], ['Other costs', data.other], ['Margin', data.margin]].map(([l, v]) => (
            <Card key={l as string} className="p-3"><div className="text-xs text-slate-500">{l}</div><div className={cx('mt-0.5 font-semibold tabular-nums', l === 'Margin' && (v as number) < 0 && 'text-red-600')}>{rupees(v as number)}</div></Card>
          ))}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">Material</h3>
          {data.lines.length ? (
            <table className="w-full text-sm"><thead className="text-xs text-slate-500"><tr><th className="pb-1 text-left font-medium">Item</th><th className="pb-1 text-right font-medium">Sent</th><th className="pb-1 text-right font-medium">Back</th><th className="pb-1 text-right font-medium">Used</th><th className="pb-1 text-right font-medium">Cost</th></tr></thead>
              <tbody>{data.lines.map((l) => <tr key={l.item.id} className="border-t border-slate-100"><td className="py-1.5">{l.item.name}</td><td className="py-1.5 text-right tabular-nums">{qty(l.sent)}</td><td className="py-1.5 text-right tabular-nums">{qty(l.back)}</td><td className="py-1.5 text-right tabular-nums">{qty(l.used)} {l.item.unit}</td><td className="py-1.5 text-right tabular-nums">{rupees(l.cost)}</td></tr>)}</tbody></table>
          ) : <p className="text-sm text-slate-500">No material has left for this project yet{data.budget ? `; the list plans ${rupees(data.budget)}` : ''}.</p>}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">Expenses and subcontractor bills</h3>
          {data.claims.length ? (
            <ul className="divide-y divide-slate-100 text-sm">{data.claims.map((c) => <li key={c.id} className="flex justify-between py-1.5"><span>{shortDate(c.spentOn)} · {c.category}{c.payee && ` · ${c.payee}`} <span className="text-xs text-slate-500">({c.user.name})</span></span><span className="tabular-nums">{rupees(c.amount)}</span></li>)}</ul>
          ) : <p className="text-sm text-slate-500">None approved yet.</p>}
        </div>
        <Link to={`/ops/projects/${id}?tab=materials`} className="inline-block text-sm font-medium text-brand-700">Open project →</Link>
      </>}
    </Modal>
  );
}

type Kind = 'stock' | 'movement' | 'purchase' | 'consumption';
const KINDS: Record<Kind, string> = { stock: 'Stock on hand', movement: 'Movement summary', purchase: 'Purchases by vendor', consumption: 'Consumption by item' };

export function InvReportsPage() {
  const { data: meta } = useInvMeta();
  const [kind, setKind] = useState<Kind>('stock');
  const [warehouseId, setWarehouseId] = useState('');
  const [from, setFrom] = useState(addDaysKey(todayKey(), -29));
  const [to, setTo] = useState(todayKey());
  const dated = kind !== 'stock';
  const qs = new URLSearchParams({ kind, ...(warehouseId && { warehouseId }), ...(dated && { from, to }) });
  const { data, isLoading } = useQuery({ queryKey: ['inv-report', qs.toString()], queryFn: () => get<{ rows: Record<string, any>[]; totalValue?: number; placed?: { count: number; total: number } }>(`/inv/reports?${qs}`) });
  const cols: Record<Kind, [string, string, ('q' | 'r')?][]> = {
    stock: [['sku', 'Code'], ['name', 'Item'], ['warehouse', 'Warehouse'], ['onHand', 'On hand', 'q'], ['reserved', 'Reserved', 'q'], ['free', 'Free', 'q'], ['damaged', 'Damaged', 'q'], ['avgCost', 'Avg cost', 'r'], ['value', 'Value', 'r']],
    movement: [['sku', 'Code'], ['name', 'Item'], ['received', 'Received', 'q'], ['adjusted', 'Adjusted', 'q'], ['returned', 'Returned', 'q'], ['transferIn', 'In', 'q'], ['transferOut', 'Out', 'q'], ['dispatched', 'Dispatched', 'q'], ['damaged', 'Damaged', 'q'], ['scrapped', 'Written off', 'q']],
    purchase: [['vendor', 'Vendor'], ['orders', 'Orders'], ['units', 'Units', 'q'], ['value', 'Value received', 'r']],
    consumption: [['sku', 'Code'], ['name', 'Item'], ['projects', 'Projects'], ['sent', 'Sent', 'q'], ['returned', 'Returned', 'q'], ['used', 'Used', 'q'], ['value', 'Cost', 'r']],
  };
  const c = cols[kind];
  const fmt = (v: unknown, t?: 'q' | 'r') => (t === 'q' ? qty(Number(v) || 0) : t === 'r' ? rupees(Number(v) || 0) : String(v ?? '—'));
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Inventory reports" actions={data && data.rows.length > 0 && <Button variant="secondary" onClick={() => downloadCsv(`${kind}-${todayKey()}.csv`, c.map((x) => x[1]), data.rows.map((r) => c.map(([k]) => r[k])))}>Export</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="w-52"><Select aria-label="Report" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{(Object.keys(KINDS) as Kind[]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</Select></div>
        <div className="w-44"><Select aria-label="Warehouse" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">All warehouses</option>{meta?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></div>
        {dated && <>
          <div className="w-40"><Input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <span className="text-sm text-slate-400">to</span>
          <div className="w-40"><Input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </>}
        {data?.totalValue != null && <span className="ml-auto text-sm text-slate-500">Total value <span className="font-medium text-slate-800">{rupees(data.totalValue)}</span></span>}
        {data?.placed && <span className="ml-auto text-sm text-slate-500">{data.placed.count} orders placed in the period · <span className="font-medium text-slate-800">{rupees(data.placed.total)}</span></span>}
      </div>
      {isLoading || !data ? <Spinner /> : (
        <Table head={c.map((x) => x[1])} empty={!data.rows.length}>
          {data.rows.map((r, i) => <tr key={r.id ?? i}>{c.map(([k, , t]) => <td key={k} className={cx('px-4 py-2.5', t && 'tabular-nums')}>{fmt(r[k], t)}</td>)}</tr>)}
        </Table>
      )}
    </div>
  );
}

export function InvSettingsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useInvMeta();
  const [limit, setLimit] = useState<string | null>(null);
  const [always, setAlways] = useState<boolean | null>(null);
  const [editing, setEditing] = useState<Warehouse | 'new' | null>(null);
  const save = useMutation({
    mutationFn: () => patch('/inv/settings', { poApprovalAbove: (always ?? meta?.poApprovalAbove == null) ? null : Number(limit ?? meta?.poApprovalAbove ?? 0) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inv-meta'] }); toast('ok', 'Saved'); setLimit(null); setAlways(null); },
  });
  if (!meta) return <Spinner />;
  if (!can('inventory.settings')) return <Card className="mx-auto max-w-lg p-8 text-center text-sm text-slate-500">Only people with inventory settings rights can change these.</Card>;
  const noLimit = always ?? meta.poApprovalAbove == null;
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title="Inventory settings" />
      <Card className="p-5">
        <h2 className="text-sm font-semibold">Purchase approval</h2>
        <p className="mb-4 text-xs text-slate-500">Orders above this total (with tax) wait for someone with approval rights. The person who raised an order can never approve it.</p>
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={noLimit} onChange={(e) => setAlways(e.target.checked)} /> No approval needed</label>
          {!noLimit && <div className="w-48"><Field label="Approve orders above (₹)"><Input type="number" min={0} value={limit ?? String(meta.poApprovalAbove ?? 50000)} onChange={(e) => setLimit(e.target.value)} /></Field></div>}
          <Button loading={save.isPending} disabled={limit === null && always === null} onClick={() => save.mutate()}>Save</Button>
        </div>
        <ErrorText error={save.error} />
      </Card>
      <SkuListsCard categories={meta.categories} brands={meta.brands} />
      <div>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">Warehouses</h2><Button variant="secondary" onClick={() => setEditing('new')}><Plus className="size-4" /> Add warehouse</Button></div>
        <Table head={['Code', 'Name', 'Place', 'Status', '']}>
          {meta.warehouses.map((w) => (
            <tr key={w.id} className={cx(!w.active && 'text-slate-400')}>
              <td className="px-4 py-3 font-mono text-xs">{w.code}</td>
              <td className="px-4 py-3 font-medium">{w.name}{w.isDefault && <span className="ml-2 inline-flex items-center gap-1 text-xs font-normal text-amber-700"><Star className="size-3" /> Default</span>}</td>
              <td className="px-4 py-3">{w.kind === 'person' ? <span className="text-brand-700">Field stock · {w.holder?.name ?? '—'}</span> : [w.address, w.city].filter(Boolean).join(', ') || '—'}</td>
              <td className="px-4 py-3">{w.active ? <Badge color="green">Open</Badge> : <Badge>Closed</Badge>}</td>
              <td className="px-4 py-3 text-right"><button onClick={() => setEditing(w)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Edit ${w.name}`}><Pencil className="size-4" /></button></td>
            </tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-slate-500">New projects draw from the default warehouse; a project's material list can pick another.</p>
      </div>
      {editing && <WarehouseModal w={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function WarehouseModal({ w, onClose }: { w: Warehouse | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ code: w?.code ?? '', name: w?.name ?? '', address: w?.address ?? '', city: w?.city ?? '', isDefault: w?.isDefault ?? false, active: w?.active ?? true, kind: w?.kind ?? 'warehouse', holderId: w?.holderId ?? '' });
  const { data: meta } = useInvMeta();
  const set = (k: 'code' | 'name' | 'address' | 'city') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => { const b = { ...f, address: f.address || null, city: f.city || null, holderId: f.kind === 'person' ? f.holderId || null : null }; return w ? patch(`/inv/warehouses/${w.id}`, b) : post('/inv/warehouses', b); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inv-meta'] }); toast('ok', 'Warehouse saved'); onClose(); },
  });
  return (
    <Modal open title={w ? `Edit ${w.name}` : 'New warehouse'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.code.trim() || !f.name.trim() || (f.kind === 'person' && !f.holderId)} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Code"><Input value={f.code} onChange={set('code')} maxLength={20} /></Field>
        <div className="col-span-2"><Field label="Name"><Input value={f.name} onChange={set('name')} /></Field></div>
      </div>
      <Field label="Kind" hint={f.kind === 'person' ? 'Stock a technician or site engineer carries: small parts, tools. Give it to them with a stock transfer.' : undefined}>
        <Select value={f.kind} disabled={w?.isDefault} onChange={(e) => setF({ ...f, kind: e.target.value as 'warehouse' | 'person', isDefault: e.target.value === 'person' ? false : f.isDefault })}><option value="warehouse">Warehouse or store</option><option value="person">Field stock held by a person</option></Select>
      </Field>
      {f.kind === 'person' && <Field label="Held by"><Select value={f.holderId} onChange={(e) => setF({ ...f, holderId: e.target.value })}><option value="">Pick a person</option>{meta?.people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>}
      {f.kind !== 'person' && <><Field label="Address"><Input value={f.address} onChange={set('address')} /></Field>
      <Field label="City"><Input value={f.city} onChange={set('city')} /></Field></>}
      {f.kind !== 'person' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isDefault} disabled={w?.isDefault} onChange={(e) => setF({ ...f, isDefault: e.target.checked })} /> Default for new projects</label>}
      {w && !w.isDefault && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Open (a warehouse that still holds stock can't be closed)</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The category and brand lists the SKU master (and a lead's brand choices) pick from. */
function SkuListsCard(props: { categories: string[]; brands: BrandEntry[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [cats, setCats] = useState(props.categories);
  const [brands, setBrands] = useState(props.brands);
  const [newCat, setNewCat] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState('');
  const save = useMutation({
    mutationFn: () => patch('/inv/settings', { itemCategories: cats, itemBrands: brands }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inv-meta'] }); qc.invalidateQueries({ queryKey: ['sales-meta'] }); toast('ok', 'Lists saved'); setDirty(false); },
  });
  const change = (c: string[], b: BrandEntry[]) => { setCats(c); setBrands(b); setDirty(true); setProblem(''); };
  const addCat = () => {
    const v = newCat.trim();
    if (!v) return;
    if (cats.some((c) => same(c, v))) return setProblem(`"${v}" is already a category`);
    change([...cats, v], brands); setNewCat('');
  };
  const addBrand = () => {
    const v = newBrand.trim();
    if (!v) return;
    if (brands.some((b) => same(b.name, v))) return setProblem(`"${v}" is already a brand`);
    change(cats, [...brands, { name: v, categories: [] }]); setNewBrand('');
  };
  const removeCat = (c: string) => change(cats.filter((x) => x !== c), brands.map((b) => ({ ...b, categories: b.categories.filter((x) => x !== c) })));
  const toggle = (b: BrandEntry, c: string) => change(cats, brands.map((x) => x === b ? { ...x, categories: x.categories.includes(c) ? x.categories.filter((y) => y !== c) : [...x.categories, c] } : x));
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">SKU categories and brands</h2>
      <p className="mb-4 text-xs text-slate-500">The choices in the SKU master. Tick the categories each brand makes, so a panel only offers panel brands; a brand with nothing ticked is offered everywhere. Leads pick panel, inverter and battery brands from here. Removing an entry leaves SKUs that use it as they are.</p>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Categories</h3>
      <div className="mb-3 flex flex-wrap gap-2">
        {cats.map((c) => (
          <span key={c} className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-1 pl-3 pr-1 text-sm">{c}
            <button onClick={() => removeCat(c)} className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700" aria-label={`Remove category ${c}`}><X className="size-3.5" /></button>
          </span>
        ))}
        {!cats.length && <span className="text-sm text-slate-400">No categories: SKUs can use any.</span>}
      </div>
      <form className="mb-6 flex gap-2" onSubmit={(e) => { e.preventDefault(); addCat(); }}>
        <div className="w-64"><Input aria-label="New category" placeholder="New category, e.g. Junction Box" value={newCat} maxLength={60} onChange={(e) => setNewCat(e.target.value)} /></div>
        <Button type="submit" variant="secondary" disabled={!newCat.trim()}><Plus className="size-4" /> Add</Button>
      </form>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Brands</h3>
      <div className="mb-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
        {brands.map((b) => (
          <div key={b.name} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <span className="w-40 text-sm font-medium">{b.name}</span>
            <div className="flex flex-1 flex-wrap gap-1">
              {cats.map((c) => (
                <button key={c} type="button" onClick={() => toggle(b, c)} aria-pressed={b.categories.includes(c)}
                  className={cx('rounded-full border px-2 py-0.5 text-xs', b.categories.includes(c) ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-500 hover:border-slate-300')}>{c}</button>
              ))}
            </div>
            {!b.categories.length && <span className="text-xs text-slate-400">Any category</span>}
            <button onClick={() => change(cats, brands.filter((x) => x !== b))} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Remove brand ${b.name}`}><X className="size-4" /></button>
          </div>
        ))}
        {!brands.length && <p className="px-3 py-2 text-sm text-slate-400">No brands: SKUs can use any.</p>}
      </div>
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); addBrand(); }}>
        <div className="w-64"><Input aria-label="New brand" placeholder="New brand, e.g. Luminous" value={newBrand} maxLength={60} onChange={(e) => setNewBrand(e.target.value)} /></div>
        <Button type="submit" variant="secondary" disabled={!newBrand.trim()}><Plus className="size-4" /> Add</Button>
      </form>
      <div className="flex items-center gap-3">
        <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>Save lists</Button>
        {dirty && <Button variant="secondary" onClick={() => { setCats(props.categories); setBrands(props.brands); setDirty(false); setProblem(''); }}>Undo changes</Button>}
        {problem && <span className="text-sm text-red-600">{problem}</span>}
      </div>
      <ErrorText error={save.error} />
    </Card>
  );
}
