import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { money, type Product } from '../../lib/quotes';

type Form = { name: string; sku: string; category: string; description: string; unit: string; price: string; taxRate: string; hsn: string; active: boolean };
const empty: Form = { name: '', sku: '', category: '', description: '', unit: 'Nos', price: '', taxRate: '18', hsn: '', active: true };
const GST = ['0', '5', '12', '18', '28'];

export default function ProductsPage() {
  const can = useCan();
  const manage = can('products.manage');
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['products', 'all'], queryFn: () => get<{ items: Product[]; categories: string[] }>('/sales/products?active=all') });
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [form, setForm] = useState<Form>(empty);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name, sku: form.sku || null, category: form.category || null, description: form.description || null, unit: form.unit || 'Nos',
        price: Number(form.price), taxRate: Number(form.taxRate), hsn: form.hsn || null, active: form.active,
      };
      return editing === 'new' ? post('/sales/products', body) : patch(`/sales/products/${(editing as Product).id}`, body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['products'] }); toast('ok', 'Saved'); setEditing(null); },
  });
  const toggle = useMutation({
    mutationFn: (p: Product) =>
      patch(`/sales/products/${p.id}`, { name: p.name, sku: p.sku, category: p.category, description: p.description, unit: p.unit, price: p.price, taxRate: p.taxRate, hsn: p.hsn, active: !p.active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });

  if (isLoading || !data) return <Spinner />;
  const s = q.trim().toLowerCase();
  const items = data.items.filter((p) => (showHidden || p.active) && (!category || p.category === category) && (!s || [p.name, p.sku, p.category, p.hsn].some((v) => v?.toLowerCase().includes(s))));
  const open = (p: Product | 'new') => {
    save.reset();
    setForm(p === 'new' ? empty : { name: p.name, sku: p.sku ?? '', category: p.category ?? '', description: p.description ?? '', unit: p.unit, price: String(p.price), taxRate: String(p.taxRate), hsn: p.hsn ?? '', active: p.active });
    setEditing(p);
  };
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  const valid = form.name.trim() && form.price !== '' && Number(form.price) >= 0;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Price book" subtitle="Products and services you quote. Prices are before GST." actions={manage && <Button onClick={() => open('new')}><Plus className="size-4" /> Add product</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input className="pl-9" placeholder="Search name, SKU, HSN" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {data.categories.length > 0 && (
          <div className="w-48">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {data.categories.map((c) => <option key={c}>{c}</option>)}
            </Select>
          </div>
        )}
        {manage && (
          <label className="ml-2 flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" className="accent-brand-600" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden
          </label>
        )}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              {['Product', 'Category', 'HSN', 'Unit', 'Price', 'GST', 'With GST', ''].map((h, i) => <th key={i} className={cx('whitespace-nowrap px-4 py-3 font-medium', ['Price', 'GST', 'With GST'].includes(h) && 'text-right')}>{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((p) => (
              <tr key={p.id} className={cx(!p.active && 'text-slate-400')}>
                <td className="px-4 py-3">
                  <div className="font-medium">{p.name} {!p.active && <Badge>hidden</Badge>}</div>
                  <div className="text-xs text-slate-500">{[p.sku, p.description].filter(Boolean).join(' · ')}</div>
                </td>
                <td className="px-4 py-3 text-slate-600">{p.category ?? '—'}</td>
                <td className="px-4 py-3 text-slate-600">{p.hsn ?? '—'}</td>
                <td className="px-4 py-3 text-slate-600">{p.unit}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(p.price)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{p.taxRate}%</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-500">{money(Math.round(p.price * (1 + p.taxRate / 100) * 100) / 100)}</td>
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

      <Modal open={!!editing} wide title={editing === 'new' ? 'Add product' : 'Edit product'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="Name *"><Input autoFocus value={form.name} onChange={set('name')} /></Field></div>
          <Field label="Category"><Input list="product-categories" value={form.category} onChange={set('category')} /><datalist id="product-categories">{data.categories.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="SKU / code"><Input value={form.sku} onChange={set('sku')} /></Field>
          <div className="sm:col-span-2"><Field label="Description" hint="Printed under the item on quotes."><Input value={form.description} onChange={set('description')} /></Field></div>
          <Field label="Price before GST (₹) *"><Input type="number" min={0} step="0.01" value={form.price} onChange={set('price')} /></Field>
          <Field label="Unit" hint="e.g. Nos, kW, m, set"><Input value={form.unit} onChange={set('unit')} /></Field>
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
    </div>
  );
}
