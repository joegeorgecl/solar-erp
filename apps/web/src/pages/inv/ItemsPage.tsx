import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Barcode, Pencil, Plus, Search, Upload } from 'lucide-react';
import { ImportSkusModal } from './ImportSkus';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, fmtDate, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { downloadCsv, rupees, todayKey } from '../../lib/ops';
import { BOOK_ONLY, HEALTH, MOVE, qty, useInvMeta, type ItemStatus, type MoveType } from '../../lib/inv';
import { SERIAL_STATUS, type SerialStatus } from '../../components/serials';
import { brandsFor, ITEM_STATUS_LABEL, notInList, withCurrent } from '../../lib/sku-lists';

interface Row {
  id: string; sku: string; name: string; brand: string | null; category: string | null; unit: string; hsn: string | null; avgCost: number; minStock: number; reorderQty: number;
  model: string | null; gstRate: number | null; minOrderQty: number | null; barcode: string | null; serialTracked: boolean; serialsInStock: number | null;
  status: ItemStatus; notes: string | null; onHand: number; reserved: number; free: number; damaged: number; onOrder: number; value: number; health: keyof typeof HEALTH; linkedProducts: number;
}

/** The SKU master: every stocked item with what is on hand, held for projects and on order. */
export default function ItemsPage() {
  const can = useCan();
  const { data: meta } = useInvMeta();
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [params] = useSearchParams();
  const [health, setHealth] = useState(params.get('health') ?? '');
  const [status, setStatus] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const qs = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(category && { category }), ...(brand && { brand }), ...(health && { health }), ...(status && { status }), ...(warehouseId && { warehouseId }) });
  const { data, isLoading } = useQuery({ queryKey: ['inv-items', qs.toString()], queryFn: () => get<Row[]>(`/inv/items?${qs}`) });
  const total = data?.reduce((a, r) => a + r.value, 0) ?? 0;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="SKU master" subtitle="Every item you stock, one SKU each. Free = on hand less what is held for confirmed projects."
        actions={<>
          {data && data.length > 0 && <Button variant="secondary" onClick={() => downloadCsv(`sku-master-${todayKey()}.csv`, [...SKU_COLUMNS.map((c) => c[0]), 'On hand', 'Reserved', 'Free', 'Damaged', 'On order', 'Value'], data.map((r) => [...skuCells(r), r.onHand, r.reserved, r.free, r.damaged, r.onOrder, Math.round(r.value)]))}>Export</Button>}
          {can('items.manage') && <Button variant="secondary" onClick={() => setImporting(true)}><Upload className="size-4" /> Import CSV</Button>}
          {can('items.manage') && <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New SKU</Button>}
        </>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="Name, SKU, brand, model or barcode" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
        <div className="w-44"><Select aria-label="Warehouse" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">All warehouses</option>{meta?.warehouses.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></div>
        <div className="w-40"><Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{meta && [...new Set([...meta.categories, ...meta.usedCategories])].map((c) => <option key={c}>{c}</option>)}</Select></div>
        <div className="w-40"><Select aria-label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)}><option value="">All brands</option>{meta && [...new Set([...brandsFor(meta.brands, category), ...meta.usedBrands])].map((b) => <option key={b}>{b}</option>)}</Select></div>
        <div className="w-36"><Select aria-label="Stock health" value={health} onChange={(e) => setHealth(e.target.value)}><option value="">Any stock</option><option value="low">Low</option><option value="out">Out of stock</option><option value="healthy">Healthy</option></Select></div>
        <div className="w-36"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">In use</option><option value="ACTIVE">Available</option><option value="INACTIVE">Inactive</option><option value="DISCONTINUED">Discontinued</option><option value="all">All</option></Select></div>
        {data && <span className="ml-auto text-sm text-slate-500">{data.length} items · stock value <span className="font-medium text-slate-800">{rupees(total)}</span></span>}
      </div>

      {isLoading ? <Spinner /> : (
        <Table head={['Item', 'Category', 'Avg cost', 'On hand', 'Reserved', 'Free', 'On order', 'Min', 'Health', '']} empty={!data?.length}>
          {data?.map((r) => (
            <tr key={r.id} className="hover:bg-slate-50">
              <td className="px-4 py-3"><Link to={`/inv/items/${r.id}`} className="font-medium hover:text-brand-700">{r.name}</Link><div className="text-xs text-slate-500">{r.sku}{r.brand && ` · ${r.brand}`}{r.model && ` · ${r.model}`}</div>{r.serialTracked && <div className="mt-0.5 inline-flex items-center gap-1 text-xs text-brand-700"><Barcode className="size-3" /> Serial numbers{r.serialsInStock !== null && ` · ${r.serialsInStock} on record`}</div>}</td>
              <td className="px-4 py-3 text-slate-600">{r.category ?? '—'}</td>
              <td className="px-4 py-3 tabular-nums">{rupees(r.avgCost)}</td>
              <td className="px-4 py-3 tabular-nums">{qty(r.onHand)} <span className="text-xs text-slate-400">{r.unit}</span>{r.damaged > 0 && <div className="text-xs text-red-600">+{qty(r.damaged)} damaged</div>}</td>
              <td className="px-4 py-3 tabular-nums text-slate-600">{qty(r.reserved)}</td>
              <td className="px-4 py-3 font-medium tabular-nums">{qty(r.free)}</td>
              <td className="px-4 py-3 tabular-nums text-slate-600">{r.onOrder ? qty(r.onOrder) : '—'}</td>
              <td className="px-4 py-3 tabular-nums text-slate-600">{qty(r.minStock)}</td>
              <td className="px-4 py-3">{r.status !== 'ACTIVE' ? <Badge>{ITEM_STATUS_LABEL[r.status]}</Badge> : <Badge color={HEALTH[r.health].color}>{HEALTH[r.health].label}</Badge>}</td>
              <td className="px-4 py-3 text-right">{can('items.manage') && <button onClick={() => setEditing(r)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Edit ${r.name}`}><Pencil className="size-4" /></button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {editing && <ItemModal item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {importing && <ImportSkusModal onClose={() => setImporting(false)} />}
    </div>
  );
}

/** The columns of the SKU master file: exported, and read back by Import CSV. */
export const SKU_COLUMNS: [string, string][] = [
  ['SKU code', 'sku'], ['Name', 'name'], ['Brand', 'brand'], ['Model / spec', 'model'], ['Category', 'category'], ['Unit', 'unit'], ['HSN', 'hsn'], ['GST %', 'gstRate'],
  ['Avg cost', 'avgCost'], ['Min stock', 'minStock'], ['Reorder qty', 'reorderQty'], ['Min order qty', 'minOrderQty'], ['Barcode', 'barcode'], ['Serial numbers', 'serialTracked'], ['Status', 'status'], ['Notes', 'notes'],
];
const skuCells = (r: Row) => [r.sku, r.name, r.brand, r.model, r.category, r.unit, r.hsn, r.gstRate, r.avgCost, r.minStock, r.reorderQty, r.minOrderQty, r.barcode, r.serialTracked ? 'Yes' : 'No', ITEM_STATUS_LABEL[r.status], r.notes];

type ItemForm = { sku: string; name: string; brand: string; model: string; category: string; unit: string; hsn: string; gstRate: string; minStock: string; reorderQty: string; minOrderQty: string; barcode: string; serialTracked: boolean; avgCost: string; status: ItemStatus; notes: string };

export function ItemModal({ item, onClose, onSaved }: { item: Omit<Row, 'onHand' | 'reserved' | 'free' | 'damaged' | 'onOrder' | 'value' | 'health' | 'linkedProducts' | 'serialsInStock'> | null; onClose: () => void; onSaved?: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useInvMeta();
  const [f, setF] = useState<ItemForm>({
    sku: item?.sku ?? '', name: item?.name ?? '', brand: item?.brand ?? '', model: item?.model ?? '', category: item?.category ?? '', unit: item?.unit ?? 'Nos', hsn: item?.hsn ?? '',
    gstRate: item?.gstRate != null ? String(item.gstRate) : '', minOrderQty: item?.minOrderQty != null ? String(item.minOrderQty) : '', barcode: item?.barcode ?? '', serialTracked: item?.serialTracked ?? false,
    minStock: String(item?.minStock ?? 0), reorderQty: String(item?.reorderQty ?? 0), avgCost: item ? String(item.avgCost) : '', status: item?.status ?? 'ACTIVE', notes: item?.notes ?? '',
  });
  const set = (k: keyof ItemForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const can = useCan();
  const cats = withCurrent(meta?.categories ?? [], item?.category);
  const fitting = brandsFor(meta?.brands ?? [], f.category);
  const brands = withCurrent(fitting, f.brand || item?.brand);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...(f.sku.trim() && { sku: f.sku.trim() }), name: f.name, brand: f.brand || null, model: f.model || null, category: f.category || null, unit: f.unit, hsn: f.hsn || null,
        gstRate: f.gstRate === '' ? null : Number(f.gstRate), minOrderQty: f.minOrderQty === '' ? null : Number(f.minOrderQty), barcode: f.barcode || null, serialTracked: f.serialTracked,
        minStock: Number(f.minStock) || 0, reorderQty: Number(f.reorderQty) || 0, status: f.status, notes: f.notes || null,
        ...(f.avgCost !== '' && (!item || Number(f.avgCost) !== item.avgCost) && { avgCost: Number(f.avgCost) }),
      };
      return item ? patch<{ id: string }>(`/inv/items/${item.id}`, body) : post<{ id: string }>('/inv/items', body);
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['inv-items'] });
      qc.invalidateQueries({ queryKey: ['inv-item'] });
      qc.invalidateQueries({ queryKey: ['inv-meta'] });
      toast('ok', item ? 'Item saved' : 'Item added');
      onSaved?.(r.id);
      onClose();
    },
  });
  return (
    <Modal open title={item ? `Edit ${item.name}` : 'New SKU'} onClose={onClose} wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim() || !f.unit.trim()} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2"><Field label="Name"><Input value={f.name} onChange={set('name')} autoFocus /></Field></div>
        <Field label="SKU code" hint={item ? undefined : 'Leave blank for the next number'}><Input value={f.sku} onChange={set('sku')} placeholder="Auto" /></Field>
        <Field label="Category" hint={notInList(meta?.categories ?? [], f.category) ? 'No longer in the category list' : undefined}>
          <Select value={f.category} onChange={set('category')}><option value="">Not set</option>{cats.map((c) => <option key={c}>{c}</option>)}</Select>
        </Field>
        <Field label="Brand" hint={notInList(fitting, f.brand) ? 'Not listed for this category' : f.category && fitting.length < (meta?.brands.length ?? 0) ? 'Brands listed for ' + f.category : undefined}>
          <Select value={f.brand} onChange={set('brand')}><option value="">Not set</option>{brands.map((b) => <option key={b}>{b}</option>)}</Select>
        </Field>
        <Field label="Model / spec"><Input value={f.model} onChange={set('model')} placeholder="e.g. 545W Mono PERC" /></Field>
        <Field label="Unit"><Input value={f.unit} onChange={set('unit')} list="inv-units" /></Field>
        <Field label="HSN code"><Input value={f.hsn} onChange={set('hsn')} /></Field>
        <Field label="GST rate (%)" hint="Filled in on purchase orders"><Input type="number" min={0} max={100} value={f.gstRate} onChange={set('gstRate')} placeholder="e.g. 18" /></Field>
        <Field label="Min. order qty" hint="The vendor's smallest order"><Input type="number" min={0} value={f.minOrderQty} onChange={set('minOrderQty')} /></Field>
        <Field label="Barcode / vendor code"><Input value={f.barcode} onChange={set('barcode')} placeholder="Scan or type" /></Field>
        <Field label="Minimum stock" hint="For the whole company"><Input type="number" min={0} value={f.minStock} onChange={set('minStock')} /></Field>
        <Field label="Usual reorder qty"><Input type="number" min={0} value={f.reorderQty} onChange={set('reorderQty')} /></Field>
        <Field label="Average cost (₹)" hint={item ? 'Set by purchases once the item moves' : 'Optional, before any stock'}><Input type="number" min={0} value={f.avgCost} onChange={set('avgCost')} /></Field>
        <Field label="Status"><Select value={f.status} onChange={set('status')}><option value="ACTIVE">Available</option><option value="INACTIVE">Inactive (not bought now)</option><option value="DISCONTINUED">Discontinued</option></Select></Field>
        <div className="sm:col-span-2"><Field label="Notes"><Input value={f.notes} onChange={set('notes')} /></Field></div>
        <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-sm sm:col-span-3">
          <input type="checkbox" className="mt-0.5" checked={f.serialTracked} onChange={(e) => setF({ ...f, serialTracked: e.target.checked })} />
          <span><span className="font-medium">Track each unit by serial number</span><span className="block text-xs text-slate-500">Serial numbers are entered when goods are received and when they leave for a site, so every panel or inverter can be traced to its customer for warranty. Moves in whole units only.</span></span>
        </label>
      </div>
      <datalist id="inv-units">{meta?.units.map((u) => <option key={u} value={u} />)}</datalist>
      {can('inventory.settings') && <p className="mt-3 text-xs text-slate-500">Category or brand missing? <Link to="/inv/settings" className="font-medium text-brand-700 hover:underline">Add it to the lists</Link> in Inventory settings.</p>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

interface ItemDetail {
  item: Row & { products: { id: string; name: string }[] };
  serials: Partial<Record<SerialStatus, number>>;
  stock: { id: string; onHand: number; reserved: number; damaged: number; warehouse: { id: string; name: string } }[];
  moves: { id: string; type: MoveType; qty: number; unitCost: number | null; reference: string | null; note: string | null; createdAt: string; warehouse: { name: string }; user: { name: string } | null; project: { id: string; code: string; name: string } | null }[];
  held: { id: string; qty: number; reserved: number; dispatched: number; project: { id: string; code: string; name: string } }[];
}

export function ItemDetailPage() {
  const { id } = useParams();
  const can = useCan();
  const [editing, setEditing] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['inv-item', id], queryFn: () => get<ItemDetail>(`/inv/items/${id}`) });
  if (isLoading || !data) return <Spinner />;
  const { item } = data;
  const sum = (k: 'onHand' | 'reserved' | 'damaged') => data.stock.reduce((a, s) => a + s[k], 0);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Link to="/inv/items" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> SKU master</Link>
      <PageHeader title={item.name} subtitle={[item.sku, item.brand, item.model, item.category, item.hsn && `HSN ${item.hsn}`, item.gstRate != null && `GST ${item.gstRate}%`, item.barcode && `Barcode ${item.barcode}`].filter(Boolean).join(' · ')}
        actions={can('items.manage') && <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</Button>} />
      <div className="grid gap-3 sm:grid-cols-5">
        {[['On hand', qty(sum('onHand')) + ' ' + item.unit], ['Reserved', qty(sum('reserved'))], ['Free', qty(sum('onHand') - sum('reserved'))], ['Damaged', qty(sum('damaged'))], ['Average cost', rupees(item.avgCost)]].map(([l, v]) => (
          <Card key={l} className="p-4"><div className="text-xs text-slate-500">{l}</div><div className="mt-1 text-xl font-semibold tabular-nums">{v}</div></Card>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">By warehouse</h2>
          {data.stock.length ? (
            <table className="w-full text-sm"><thead className="text-xs text-slate-500"><tr><th className="pb-2 text-left font-medium">Warehouse</th><th className="pb-2 text-right font-medium">On hand</th><th className="pb-2 text-right font-medium">Reserved</th><th className="pb-2 text-right font-medium">Damaged</th></tr></thead>
              <tbody>{data.stock.map((s) => <tr key={s.id} className="border-t border-slate-100"><td className="py-2">{s.warehouse.name}</td><td className="py-2 text-right tabular-nums">{qty(s.onHand)}</td><td className="py-2 text-right tabular-nums">{qty(s.reserved)}</td><td className="py-2 text-right tabular-nums">{qty(s.damaged)}</td></tr>)}</tbody></table>
          ) : <p className="text-sm text-slate-500">Never stocked yet.</p>}
          <p className="mt-3 text-xs text-slate-500">Minimum {qty(item.minStock)} · reorder {qty(item.reorderQty)} at a time{item.minOrderQty ? ` · vendor minimum ${qty(item.minOrderQty)}` : ''}{data.item.products.length > 0 && ` · sold as ${data.item.products.map((p) => p.name).join(', ')}`}</p>
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Held for projects</h2>
          {data.held.length ? (
            <ul className="divide-y divide-slate-100 text-sm">{data.held.map((h) => (
              <li key={h.id} className="flex justify-between py-2"><Link to={`/ops/projects/${h.project.id}?tab=materials`} className="hover:text-brand-700">{h.project.code} · {h.project.name}</Link><span className="tabular-nums">{qty(h.reserved)} of {qty(h.qty)}</span></li>
            ))}</ul>
          ) : <p className="text-sm text-slate-500">Nothing held right now.</p>}
        </Card>
      </div>
      {(item.serialTracked || Object.keys(data.serials).length > 0) && (
        <Card className="flex flex-wrap items-center gap-3 p-5">
          <Barcode className="size-5 text-brand-600" />
          <h2 className="text-sm font-semibold">Serial numbers</h2>
          {(Object.keys(SERIAL_STATUS) as SerialStatus[]).filter((k) => data.serials[k]).map((k) => <Badge key={k} color={SERIAL_STATUS[k].color}>{SERIAL_STATUS[k].label}: {data.serials[k]}</Badge>)}
          {!Object.keys(data.serials).length && <span className="text-sm text-slate-500">None recorded yet. They are entered when goods are received.</span>}
          <Link to={`/inv/serials?itemId=${item.id}`} className="ml-auto text-sm font-medium text-brand-700 hover:underline">See all</Link>
        </Card>
      )}
      <div>
        <h2 className="mb-3 text-sm font-semibold">Latest movements</h2>
        <MovesTable moves={data.moves} unit={item.unit} />
      </div>
      {editing && <ItemModal item={item} onClose={() => setEditing(false)} />}
    </div>
  );
}

export function MovesTable({ moves, unit, showItem }: { moves: (ItemDetail['moves'][number] & { item?: { id: string; sku: string; name: string; unit: string } })[]; unit?: string; showItem?: boolean }) {
  return (
    <Table head={['When', ...(showItem ? ['Item'] : []), 'Type', 'Qty', 'Warehouse', 'Reference', 'By']} empty={!moves.length}>
      {moves.map((m) => (
        <tr key={m.id} className={BOOK_ONLY.includes(m.type) ? 'text-slate-500' : undefined}>
          <td className="whitespace-nowrap px-4 py-2.5 text-xs">{fmtDate(m.createdAt)}</td>
          {showItem && <td className="px-4 py-2.5">{m.item && <Link to={`/inv/items/${m.item.id}`} className="hover:text-brand-700">{m.item.name}</Link>}</td>}
          <td className="px-4 py-2.5"><Badge color={MOVE[m.type].color}>{MOVE[m.type].label}</Badge></td>
          <td className={`px-4 py-2.5 tabular-nums font-medium ${m.qty > 0 ? 'text-emerald-700' : 'text-red-600'}`}>{m.qty > 0 ? '+' : ''}{qty(m.qty)} <span className="text-xs font-normal text-slate-400">{m.item?.unit ?? unit}</span></td>
          <td className="px-4 py-2.5">{m.warehouse.name}</td>
          <td className="px-4 py-2.5">
            {m.project ? <Link to={`/ops/projects/${m.project.id}?tab=materials`} className="hover:text-brand-700">{m.project.code}</Link> : m.reference ?? '—'}
            {m.note && <div className="text-xs text-slate-500">{m.note}</div>}
          </td>
          <td className="px-4 py-2.5 text-slate-600">{m.user?.name ?? '—'}</td>
        </tr>
      ))}
    </Table>
  );
}
