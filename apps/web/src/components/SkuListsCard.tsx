import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { Button, Card, ErrorText, Input, cx, useToast } from './ui';
import { patch } from '../lib/api';
import { sameName as same, type BrandEntry } from '../lib/sku-lists';


/** The category and brand lists the SKU master (and a lead's brand choices) pick from. */
export function SkuListsCard(props: { categories: string[]; brands: BrandEntry[]; endpoint: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [cats, setCats] = useState(props.categories);
  const [brands, setBrands] = useState(props.brands);
  const [newCat, setNewCat] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState('');
  const save = useMutation({
    mutationFn: () => patch(props.endpoint, { itemCategories: cats, itemBrands: brands }),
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
