import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Plus, Search } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan, useMe } from '../../lib/auth';
import { useSalesMeta } from '../../lib/sales';
import { brandsForKind } from '../../lib/sku-lists';
import { money, type PriceBook, type Product } from '../../lib/quotes';

type Form = {
  name: string; sku: string; category: string; description: string; unit: string; price: string; taxRate: string; hsn: string;
  segment: string; systemType: string; capacityKw: string; active: boolean; itemId: string; kind: string; brand: string;
};
const empty: Form = { name: '', sku: '', category: '', description: '', unit: 'Nos', price: '', taxRate: '18', hsn: '', segment: '', systemType: '', capacityKw: '', active: true, itemId: '', kind: '', brand: '' };
const KINDS: Record<string, string> = { PANEL: 'Panel', INVERTER: 'Inverter', BATTERY: 'Battery' };
const GST = ['0', '5', '12', '18', '28'];
const SEGMENTS = ['Residential', 'Commercial', 'Industrial'];
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

export default function ProductsPage() {
  const can = useCan();
  const manage = can('products.manage');
  const [tab, setTab] = useState<'products' | 'books'>('products');
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Price book" subtitle="What you sell and at what price. Prices are before GST." />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {([['products', 'Products'], ['books', 'Price list versions']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700')}>{l}</button>
        ))}
      </div>
      {tab === 'products' ? <Products manage={manage} /> : <Books manage={manage} />}
    </div>
  );
}

function Products({ manage }: { manage: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [segment, setSegment] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ['products', 'all'],
    queryFn: () => get<{ items: Product[]; categories: string[]; book: { name: string; validFrom: string; validTo: string | null } | null }>('/sales/products?active=all'),
  });
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [form, setForm] = useState<Form>(empty);
  const { data: salesMeta } = useSalesMeta();
  const brandChoices = brandsForKind(salesMeta?.skuBrands ?? [], form.kind === 'PANEL' ? 'panel' : form.kind === 'INVERTER' ? 'inverter' : 'battery');
  const brandList = form.kind ? brandChoices : (salesMeta?.skuBrands ?? []).map((b) => b.name);
  const { data: me } = useMe();
  const invOn = !!me?.modules?.includes('inventory');
  const { data: stock } = useQuery({ queryKey: ['inv-meta'], queryFn: () => get<{ items: { id: string; sku: string; name: string }[] }>('/inv/meta'), enabled: invOn && manage, staleTime: 60_000 });

  const body = (f: Form, active = f.active) => ({
    name: f.name, sku: f.sku || null, category: f.category || null, description: f.description || null, unit: f.unit || 'Nos',
    price: Number(f.price), taxRate: Number(f.taxRate), hsn: f.hsn || null, segment: f.segment || null, systemType: f.systemType || null,
    capacityKw: f.capacityKw === '' ? null : Number(f.capacityKw), active, kind: f.kind || null, brand: f.brand || null,
    ...(invOn && { itemId: f.itemId || null }),
  });
  const save = useMutation({
    mutationFn: () => (editing === 'new' ? post('/sales/products', body(form)) : patch(`/sales/products/${(editing as Product).id}`, body(form))),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['products'] }); qc.invalidateQueries({ queryKey: ['price-books'] }); toast('ok', 'Saved'); setEditing(null); },
  });
  const toggle = useMutation({
    mutationFn: (p: Product) => patch(`/sales/products/${p.id}`, body(toForm(p), !p.active)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });

  if (isLoading || !data) return <Spinner />;
  const s = q.trim().toLowerCase();
  const items = data.items.filter(
    (p) => (showHidden || p.active) && (!category || p.category === category) && (!segment || p.segment === segment) && (!s || [p.name, p.sku, p.category, p.hsn, p.systemType, p.brand].some((v) => v?.toLowerCase().includes(s))),
  );
  const segments = [...new Set(data.items.map((p) => p.segment).filter(Boolean) as string[])].sort();
  const open = (p: Product | 'new') => {
    save.reset();
    setForm(p === 'new' ? empty : toForm(p));
    setEditing(p);
  };
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  const valid = form.name.trim() && form.price !== '' && Number(form.price) >= 0;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input className="pl-9" placeholder="Search name, SKU, HSN, type" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {data.categories.length > 0 && (
          <div className="w-44"><Select value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{data.categories.map((c) => <option key={c}>{c}</option>)}</Select></div>
        )}
        {segments.length > 0 && (
          <div className="w-44"><Select value={segment} onChange={(e) => setSegment(e.target.value)}><option value="">All segments</option>{segments.map((c) => <option key={c}>{c}</option>)}</Select></div>
        )}
        {manage && (
          <label className="ml-2 flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" className="accent-brand-600" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden
          </label>
        )}
        <div className="ml-auto flex items-center gap-3">
          {data.book && <span className="text-xs text-slate-500">Prices from <b className="font-medium text-slate-700">{data.book.name}</b> (from {day(data.book.validFrom)})</span>}
          {manage && <Button onClick={() => open('new')}><Plus className="size-4" /> Add product</Button>}
        </div>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              {['Product', 'Segment / type', 'kW', 'Unit', 'List price', 'Floor', 'GST', ''].map((h, i) => (
                <th key={i} className={cx('whitespace-nowrap px-4 py-3 font-medium', ['List price', 'Floor', 'GST', 'kW'].includes(h) && 'text-right')}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((p) => (
              <tr key={p.id} className={cx(!p.active && 'text-slate-400')}>
                <td className="px-4 py-3">
                  <div className="font-medium">{p.name} {!p.active && <Badge>hidden</Badge>}</div>
                  <div className="text-xs text-slate-500">{[p.category, p.sku, p.hsn && `HSN ${p.hsn}`].filter(Boolean).join(' · ')}</div>
                </td>
                <td className="px-4 py-3 text-slate-600">{[p.kind && KINDS[p.kind], p.brand, p.segment, p.systemType].filter(Boolean).join(' · ') || '—'}</td>
                <td className="px-4 py-3 text-right tabular-nums text-slate-600">{p.capacityKw ?? '—'}</td>
                <td className="px-4 py-3 text-slate-600">{p.unit}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(p.listPrice)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-500">{p.floorPrice != null ? money(p.floorPrice) : '—'}</td>
                <td className="px-4 py-3 text-right tabular-nums">{p.taxRate}%</td>
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  {manage && (
                    <>
                      <Button variant="ghost" onClick={() => open(p)}>Edit</Button>
                      <Button variant="ghost" onClick={() => toggle.mutate(p)}>{p.active ? 'Hide' : 'Show'}</Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && <p className="p-12 text-center text-sm text-slate-500">{data.items.length ? 'No products match.' : manage ? 'No products yet. Add the things you sell, so quotes are quick to make.' : 'No products yet.'}</p>}
      </Card>
      <p className="mt-2 text-xs text-slate-500">Selling below the floor price needs approval. Floor prices are set per price list version.</p>

      <Modal open={!!editing} wide title={editing === 'new' ? 'Add product' : 'Edit product'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="Name *"><Input autoFocus value={form.name} onChange={set('name')} /></Field></div>
          <Field label="Category"><Input list="product-categories" value={form.category} onChange={set('category')} /><datalist id="product-categories">{data.categories.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="SKU / code"><Input value={form.sku} onChange={set('sku')} /></Field>
          <div className="sm:col-span-2"><Field label="Description" hint="Printed under the item on quotes."><Input value={form.description} onChange={set('description')} /></Field></div>
          <Field label="Used as" hint="Panels and inverters can be picked on a lead's solar system">
            <Select value={form.kind} onChange={set('kind')}>
              <option value="">Other product</option>
              {Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </Field>
          <Field label="Brand" hint="Spell it as in the brand list so leads can narrow by brand"><Input list="product-brands" value={form.brand} onChange={set('brand')} placeholder="e.g. Waaree, Deye" /><datalist id="product-brands">{brandList.map((b) => <option key={b} value={b} />)}</datalist></Field>
          <Field label="Segment"><Input list="product-segments" value={form.segment} onChange={set('segment')} placeholder="e.g. Residential" /><datalist id="product-segments">{SEGMENTS.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Type" hint="e.g. On-grid, Hybrid, Off-grid"><Input value={form.systemType} onChange={set('systemType')} /></Field>
          <Field label="Capacity per unit (kW)" hint="Used for kW targets and per-kW incentives"><Input type="number" min={0} step="0.001" value={form.capacityKw} onChange={set('capacityKw')} /></Field>
          <Field label="Unit" hint="e.g. Nos, kW, m, set"><Input value={form.unit} onChange={set('unit')} /></Field>
          {invOn && <Field label="Stock item" hint="What this draws from the store. Accepted quotes count towards demand planning."><Select value={form.itemId} onChange={set('itemId')}><option value="">Not stocked (service, kit…)</option>{stock?.items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}</Select></Field>}
          <Field label="List price before GST (₹) *" hint={editing !== 'new' ? 'Also updates the price list in force today' : undefined}>
            <Input type="number" min={0} step="0.01" value={form.price} onChange={set('price')} />
          </Field>
          <Field label="GST %">
            <Select value={GST.includes(form.taxRate) ? form.taxRate : 'other'} onChange={(e) => setForm({ ...form, taxRate: e.target.value === 'other' ? '' : e.target.value })}>
              {GST.map((g) => <option key={g} value={g}>{g}%</option>)}
              <option value="other">Other…</option>
            </Select>
            {!GST.includes(form.taxRate) && <Input className="mt-2" type="number" min={0} max={100} step="0.01" value={form.taxRate} onChange={set('taxRate')} placeholder="GST %" />}
          </Field>
          <Field label="HSN / SAC code"><Input value={form.hsn} onChange={set('hsn')} /></Field>
        </div>
        <ErrorText error={save.error} />
      </Modal>
    </>
  );
}

function toForm(p: Product): Form {
  return {
    name: p.name, sku: p.sku ?? '', category: p.category ?? '', description: p.description ?? '', unit: p.unit, price: String(p.listPrice ?? p.price),
    taxRate: String(p.taxRate), hsn: p.hsn ?? '', segment: p.segment ?? '', systemType: p.systemType ?? '', capacityKw: p.capacityKw == null ? '' : String(p.capacityKw), active: p.active, itemId: p.itemId ?? '', kind: p.kind ?? '', brand: p.brand ?? '',
  };
}

// ── Price list versions ──

const STATUS: Record<PriceBook['status'], { label: string; color: 'green' | 'gray' | 'amber' }> = {
  ACTIVE: { label: 'Active', color: 'green' }, DRAFT: { label: 'Draft', color: 'amber' }, ARCHIVED: { label: 'Archived', color: 'gray' },
};

function Books({ manage }: { manage: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['price-books'], queryFn: () => get<{ items: PriceBook[] }>('/sales/price-books') });
  const [dates, setDates] = useState<{ book: PriceBook | null; copyFrom?: string } | null>(null);
  const [prices, setPrices] = useState<PriceBook | null>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ['price-books'] }); qc.invalidateQueries({ queryKey: ['products'] }); };
  const status = useMutation({
    mutationFn: ({ b, s }: { b: PriceBook; s: string }) => post(`/sales/price-books/${b.id}/status`, { status: s }),
    onSuccess: () => { done(); toast('ok', 'Updated'); },
  });

  if (isLoading || !data) return <Spinner />;
  const current = data.items.find((b) => b.current);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">New quotes use the newest <b>active</b> version whose dates include today. Plan a price change ahead by adding a version that starts later.</p>
        {manage && (
          <Button onClick={() => setDates({ book: null, copyFrom: current?.id })}><Copy className="size-4" /> New version{current ? ' (copy of current)' : ''}</Button>
        )}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>{['Version', 'Valid', 'Status', 'Products', ''].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.items.map((b) => (
              <tr key={b.id}>
                <td className="px-4 py-3 font-medium">{b.name} {b.current && <Badge color="brand">In use today</Badge>}</td>
                <td className="px-4 py-3 text-slate-600">{day(b.validFrom)} – {b.validTo ? day(b.validTo) : 'no end'}</td>
                <td className="px-4 py-3"><Badge color={STATUS[b.status].color}>{STATUS[b.status].label}</Badge></td>
                <td className="px-4 py-3 tabular-nums">{b.itemCount}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  <Button variant="ghost" onClick={() => setPrices(b)}>{manage ? 'Edit prices' : 'View prices'}</Button>
                  {manage && (
                    <>
                      <Button variant="ghost" onClick={() => setDates({ book: b })}>Dates</Button>
                      <Button variant="ghost" onClick={() => setDates({ book: null, copyFrom: b.id })}>Copy</Button>
                      {b.status !== 'ACTIVE' && <Button variant="ghost" onClick={() => status.mutate({ b, s: 'ACTIVE' })}>Activate</Button>}
                      {b.status === 'ACTIVE' && <Button variant="ghost" onClick={() => status.mutate({ b, s: 'ARCHIVED' })}>Archive</Button>}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.items.length && <p className="p-12 text-center text-sm text-slate-500">No price list versions yet. Products use their own prices until you add one.</p>}
      </Card>
      {dates && <BookModal book={dates.book} copyFrom={dates.copyFrom} onClose={() => setDates(null)} onDone={done} />}
      {prices && <PricesModal book={prices} manage={manage} onClose={() => setPrices(null)} onDone={done} />}
    </>
  );
}

function BookModal({ book, copyFrom, onClose, onDone }: { book: PriceBook | null; copyFrom?: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const today = new Date().toLocaleDateString('en-CA');
  const [f, setF] = useState({ name: book?.name ?? '', validFrom: book?.validFrom.slice(0, 10) ?? today, validTo: book?.validTo?.slice(0, 10) ?? '' });
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name, validFrom: f.validFrom, validTo: f.validTo || null };
      return book ? patch(`/sales/price-books/${book.id}`, body) : post(`/sales/price-books${copyFrom ? `?copyFrom=${copyFrom}` : ''}`, body);
    },
    onSuccess: () => { onDone(); toast('ok', book ? 'Saved' : 'Version added as a draft. Check the prices, then activate it.'); onClose(); },
  });
  return (
    <Modal open title={book ? 'Version dates' : 'New price list version'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!f.name.trim() || !f.validFrom} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Name *"><Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. 2027 prices" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Valid from *"><Input type="date" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} /></Field>
        <Field label="Valid to" hint="Leave empty for no end"><Input type="date" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} /></Field>
      </div>
      {!book && copyFrom && <p className="text-sm text-slate-500">Starts with the same prices as the version it is copied from.</p>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

type Row = { productId: string; on: boolean; listPrice: string; floorPrice: string };

function PricesModal({ book, manage, onClose, onDone }: { book: PriceBook; manage: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const products = useQuery({ queryKey: ['products', 'all'], queryFn: () => get<{ items: Product[] }>('/sales/products?active=all') });
  const detail = useQuery({
    queryKey: ['price-book', book.id],
    queryFn: () => get<{ items: { productId: string; listPrice: number; floorPrice: number | null }[] }>(`/sales/price-books/${book.id}`),
  });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!products.data || !detail.data || rows) return;
    setRows(products.data.items.map((p) => {
      const it = detail.data.items.find((i) => i.productId === p.id);
      return { productId: p.id, on: !!it, listPrice: it ? String(it.listPrice) : String(p.listPrice), floorPrice: it?.floorPrice != null ? String(it.floorPrice) : '' };
    }));
  }, [products.data, detail.data, rows]);
  const save = useMutation({
    mutationFn: () =>
      post(`/sales/price-books/${book.id}/items`, {
        items: rows!.filter((r) => r.on).map((r) => ({ productId: r.productId, listPrice: Number(r.listPrice), floorPrice: r.floorPrice === '' ? null : Number(r.floorPrice) })),
      }),
    onSuccess: () => { onDone(); toast('ok', 'Prices saved'); onClose(); },
  });
  const set = (id: string, change: Partial<Row>) => setRows((rs) => rs!.map((r) => (r.productId === id ? { ...r, ...change } : r)));
  const byId = new Map(products.data?.items.map((p) => [p.id, p]));
  const s = q.trim().toLowerCase();
  const shown = rows?.filter((r) => !s || byId.get(r.productId)?.name.toLowerCase().includes(s)) ?? [];
  const bad = rows?.some((r) => r.on && (r.listPrice === '' || (r.floorPrice !== '' && Number(r.floorPrice) > Number(r.listPrice))));

  return (
    <Modal open wide title={`${book.name}: prices`} onClose={onClose}
      footer={manage ? <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!rows || bad} loading={save.isPending} onClick={() => save.mutate()}>Save prices</Button></> : undefined}>
      {!rows ? <Spinner /> : (
        <>
          <Input placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="max-h-[55vh] overflow-y-auto rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-3 py-2">In list</th><th className="px-3 py-2">Product</th><th className="px-3 py-2 text-right">List price</th><th className="px-3 py-2 text-right">Floor price</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((r) => {
                  const p = byId.get(r.productId)!;
                  const floorBad = r.floorPrice !== '' && Number(r.floorPrice) > Number(r.listPrice);
                  return (
                    <tr key={r.productId} className={cx(!r.on && 'text-slate-400')}>
                      <td className="px-3 py-2"><input type="checkbox" aria-label={`${p.name} in this list`} className="accent-brand-600" disabled={!manage} checked={r.on} onChange={(e) => set(r.productId, { on: e.target.checked })} /></td>
                      <td className="px-3 py-2"><div className="font-medium">{p.name}</div><div className="text-xs text-slate-500">{[p.segment, p.systemType, p.capacityKw && `${p.capacityKw} kW`].filter(Boolean).join(' · ')}</div></td>
                      <td className="px-3 py-2"><Input aria-label={`${p.name} list price`} className="ml-auto w-32 text-right" type="number" min={0} step="0.01" disabled={!manage || !r.on} value={r.listPrice} onChange={(e) => set(r.productId, { listPrice: e.target.value })} /></td>
                      <td className="px-3 py-2">
                        <Input aria-label={`${p.name} floor price`} className={cx('ml-auto w-32 text-right', floorBad && 'border-red-400')} type="number" min={0} step="0.01" placeholder="none" disabled={!manage || !r.on} value={r.floorPrice} onChange={(e) => set(r.productId, { floorPrice: e.target.value })} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {bad && <p className="text-sm text-red-600">Every product in the list needs a list price, and a floor price cannot be higher than the list price.</p>}
          <ErrorText error={save.error} />
        </>
      )}
    </Modal>
  );
}
