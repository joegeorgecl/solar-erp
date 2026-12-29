import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, PackagePlus, Plus, Search, Trash2 } from 'lucide-react';
import { Button, Card, ErrorText, Field, Input, PageHeader, Spinner, cx } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { computeTotals, money, type Product, type Quote, type QuoteItem } from '../../lib/quotes';
import type { LeadList } from '../../lib/sales';

type Line = Omit<QuoteItem, 'qty' | 'unitPrice' | 'taxRate'> & { key: number; qty: string; unitPrice: string; taxRate: string };
let keySeq = 1;
const toLine = (it: QuoteItem): Line => ({ ...it, key: keySeq++, qty: String(it.qty), unitPrice: String(it.unitPrice), taxRate: String(it.taxRate) });
const blank = (): Line => ({ key: keySeq++, productId: null, name: '', description: null, hsn: null, qty: '1', unit: 'Nos', unitPrice: '', taxRate: '18' });
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
const dateOnly = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

/** New quote (/sales/quotes/new?leadId=…) or edit (/sales/quotes/:id/edit). */
export default function QuoteEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const editing = !!id;

  const existing = useQuery({ queryKey: ['quote', id], queryFn: () => get<Quote>(`/sales/quotes/${id}`), enabled: editing });
  const settings = useQuery({ queryKey: ['quote-settings'], queryFn: () => get<{ quoteTerms: string | null; quoteValidityDays: number }>('/sales/quote-settings'), enabled: !editing });
  const limit = useQuery({ queryKey: ['my-limit'], queryFn: () => get<{ limit: number }>('/sales/quotes/my-limit') });
  const products = useQuery({ queryKey: ['products'], queryFn: () => get<{ items: Product[] }>('/sales/products') });

  const [lead, setLead] = useState<{ id: string; code: string; name: string } | null>(null);
  const [title, setTitle] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [discount, setDiscount] = useState('0');
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState('');
  const [fig, setFig] = useState({ unitsPerDay: '', ksebCharges: '', subsidyAmount: '' });
  const [lines, setLines] = useState<Line[]>([]);
  const loaded = useRef(false);

  // Fill the form once, from the quote being edited or from the company's defaults.
  useEffect(() => {
    if (loaded.current) return;
    if (editing && existing.data) {
      const q = existing.data;
      setLead(q.lead);
      setTitle(q.title ?? '');
      setValidUntil(dateOnly(q.validUntil));
      setDiscount(String(q.discountPct));
      setNotes(q.notes ?? '');
      setTerms(q.terms ?? '');
      setFig({ unitsPerDay: q.unitsPerDay == null ? '' : String(q.unitsPerDay), ksebCharges: q.ksebCharges == null ? '' : String(q.ksebCharges), subsidyAmount: q.subsidyAmount == null ? '' : String(q.subsidyAmount) });
      setLines(q.items.map(toLine));
      loaded.current = true;
    } else if (!editing && settings.data) {
      const d = new Date(Date.now() + settings.data.quoteValidityDays * 86_400_000);
      setValidUntil(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
      setTerms(settings.data.quoteTerms ?? '');
      setLines([]);
      loaded.current = true;
    }
  }, [editing, existing.data, settings.data]);

  const leadId = params.get('leadId');
  const leadQuery = useQuery({ queryKey: ['lead', leadId], queryFn: () => get<{ id: string; code: string; name: string }>(`/sales/leads/${leadId}`), enabled: !editing && !!leadId });
  useEffect(() => { if (leadQuery.data && !lead) setLead({ id: leadQuery.data.id, code: leadQuery.data.code, name: leadQuery.data.name }); }, [leadQuery.data, lead]);

  const parsed = lines.map((l) => ({ qty: num(l.qty), unitPrice: num(l.unitPrice), taxRate: num(l.taxRate) }));
  const d = num(discount);
  const totals = computeTotals(parsed.map((p) => ({ qty: p.qty || 0, unitPrice: p.unitPrice || 0, taxRate: p.taxRate || 0 })), Number.isFinite(d) ? d : 0);
  const overLimit = limit.data && Number.isFinite(d) && d > limit.data.limit;
  // Floor prices and kW come from the price book in force today. Approvers (no limit) may go below floor.
  const byProduct = new Map(products.data?.items.map((p) => [p.id, p]));
  const net = (i: number) => Math.round((parsed[i].unitPrice || 0) * (1 - (Number.isFinite(d) ? d : 0) / 100) * 100) / 100;
  const floorOf = (l: Line) => (l.productId ? byProduct.get(l.productId)?.floorPrice ?? null : null);
  const belowFloor = lines.filter((l, i) => { const f = floorOf(l); return f != null && net(i) < f; });
  const floorNeedsApproval = belowFloor.length > 0 && (limit.data?.limit ?? 0) < 100;
  const kw = lines.reduce((sum, l, i) => sum + (l.productId ? (byProduct.get(l.productId)?.capacityKw ?? 0) * (parsed[i].qty || 0) : 0), 0);

  const problems: string[] = [];
  if (!lead) problems.push('Pick the lead this quote is for');
  if (!lines.length) problems.push('Add at least one item');
  lines.forEach((l, i) => {
    const p = parsed[i];
    if (!l.name.trim()) problems.push(`Line ${i + 1}: item name is missing`);
    if (!(p.qty > 0)) problems.push(`Line ${i + 1}: quantity must be more than 0`);
    if (!(p.unitPrice >= 0)) problems.push(`Line ${i + 1}: enter a rate`);
    if (!(p.taxRate >= 0 && p.taxRate <= 100)) problems.push(`Line ${i + 1}: GST % must be 0 to 100`);
  });
  if (!(d >= 0 && d <= 100)) problems.push('Discount must be 0 to 100%');

  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: title.trim() || null,
        validUntil: validUntil ? new Date(validUntil + 'T00:00:00').toISOString() : null,
        discountPct: Math.round(d * 100) / 100,
        notes: notes.trim() || null,
        terms: terms.trim() || null,
        // Units a day left blank: the server uses about 4 a day per kW.
        ...(fig.unitsPerDay.trim() !== '' && { unitsPerDay: Number(fig.unitsPerDay) }),
        ksebCharges: fig.ksebCharges.trim() === '' ? null : Number(fig.ksebCharges),
        subsidyAmount: fig.subsidyAmount.trim() === '' ? null : Number(fig.subsidyAmount),
        items: lines.map((l, i) => ({
          productId: l.productId, name: l.name.trim(), description: l.description?.trim() || null, hsn: l.hsn?.trim() || null,
          qty: Math.round(parsed[i].qty * 1000) / 1000, unit: l.unit.trim() || 'Nos', unitPrice: Math.round(parsed[i].unitPrice * 100) / 100, taxRate: parsed[i].taxRate,
        })),
      };
      return editing ? patch<Quote>(`/sales/quotes/${id}`, body) : post<Quote>('/sales/quotes', { ...body, leadId: lead!.id });
    },
    onSuccess: (q) => {
      qc.invalidateQueries({ queryKey: ['quotes'] });
      qc.invalidateQueries({ queryKey: ['quote', q.id] });
      qc.invalidateQueries({ queryKey: ['lead', q.lead?.id ?? lead?.id] });
      nav(`/sales/quotes/${q.id}`);
    },
  });

  const setLine = (key: number, patchL: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patchL } : l)));
  const addProduct = (p: Product) =>
    setLines((ls) => [...ls, { key: keySeq++, productId: p.id, name: p.name, description: p.description, hsn: p.hsn, qty: '1', unit: p.unit, unitPrice: String(p.listPrice ?? p.price), taxRate: String(p.taxRate) }]);

  if ((editing && !existing.data) || (!editing && !settings.data) || !limit.data) return existing.isError ? <ErrorText error={existing.error} /> : <Spinner />;
  if (editing && existing.data && !existing.data.canEdit) {
    return <Card className="mx-auto max-w-lg p-8 text-center text-slate-600">This quote can't be changed any more. <Link className="text-brand-600 underline" to={`/sales/quotes/${id}`}>Back to the quote</Link></Card>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-24">
      <Link to={editing ? `/sales/quotes/${id}` : lead ? `/sales/leads/${lead.id}` : '/sales/quotes'} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" /> Back
      </Link>
      <PageHeader title={editing ? `Edit ${existing.data!.number}` : 'New quote'} subtitle={editing && existing.data!.status !== 'DRAFT' ? 'Saving sends this quote back to draft.' : undefined} />

      <Card className="grid gap-4 p-5 sm:grid-cols-3">
        <div className="sm:col-span-3">
          {lead ? (
            <div className="text-sm">
              <span className="text-slate-500">For </span>
              <Link to={`/sales/leads/${lead.id}`} className="font-semibold text-slate-900 hover:underline">{lead.name}</Link>
              <span className="font-mono text-xs text-slate-400"> {lead.code}</span>
              {!editing && <button className="ml-3 text-xs text-brand-600 hover:underline" onClick={() => setLead(null)}>Change</button>}
            </div>
          ) : (
            <LeadPicker onPick={setLead} />
          )}
        </div>
        <Field label="Title" hint="e.g. 5 kW rooftop solar system"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Valid until"><Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></Field>
        <Field label="Discount (%)" hint={`Your limit without approval: ${limit.data.limit}%`}>
          <Input type="number" min={0} max={100} step="0.5" value={discount} onChange={(e) => setDiscount(e.target.value)} className={overLimit ? 'border-amber-400 ring-2 ring-amber-100' : ''} />
        </Field>
      </Card>

      <Card className="overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <h2 className="font-semibold">Items</h2>
          <div className="flex gap-2">
            <ProductPicker products={products.data?.items ?? []} onPick={addProduct} />
            <Button variant="secondary" onClick={() => setLines((ls) => [...ls, blank()])}><Plus className="size-4" /> Custom line</Button>
          </div>
        </div>
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="w-8 px-3 py-2">#</th>
              <th className="px-2 py-2">Item</th>
              <th className="w-24 px-2 py-2">HSN</th>
              <th className="w-24 px-2 py-2 text-right">Qty</th>
              <th className="w-20 px-2 py-2">Unit</th>
              <th className="w-32 px-2 py-2 text-right">Rate (₹)</th>
              <th className="w-20 px-2 py-2 text-right">GST %</th>
              <th className="w-32 px-2 py-2 text-right">Amount</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l, i) => {
              const amt = (parsed[i].qty || 0) * (parsed[i].unitPrice || 0);
              return (
                <tr key={l.key} className="align-top">
                  <td className="px-3 py-2 pt-4 text-slate-400">{i + 1}</td>
                  <td className="px-2 py-2">
                    <Input aria-label={`Line ${i + 1} item`} value={l.name} onChange={(e) => setLine(l.key, { name: e.target.value })} placeholder="Item name" />
                    <input
                      aria-label={`Line ${i + 1} description`}
                      value={l.description ?? ''}
                      onChange={(e) => setLine(l.key, { description: e.target.value })}
                      placeholder="Description (optional)"
                      className="mt-1 w-full rounded border-0 bg-transparent px-1 py-0.5 text-xs text-slate-600 outline-none placeholder:text-slate-400 hover:bg-slate-50 focus:bg-slate-50"
                    />
                  </td>
                  <td className="px-2 py-2"><Input aria-label={`Line ${i + 1} HSN`} value={l.hsn ?? ''} onChange={(e) => setLine(l.key, { hsn: e.target.value })} /></td>
                  <td className="px-2 py-2"><Input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className="text-right" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></td>
                  <td className="px-2 py-2"><Input aria-label={`Line ${i + 1} unit`} value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })} /></td>
                  <td className="px-2 py-2">
                    <Input aria-label={`Line ${i + 1} rate`} inputMode="decimal" className={cx('text-right', belowFloor.includes(l) && 'border-amber-400')} value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: e.target.value })} />
                    {belowFloor.includes(l) && <p className="mt-1 text-right text-xs text-amber-700">Below floor {money(floorOf(l)!)}</p>}
                  </td>
                  <td className="px-2 py-2"><Input aria-label={`Line ${i + 1} GST`} inputMode="decimal" className="text-right" value={l.taxRate} onChange={(e) => setLine(l.key, { taxRate: e.target.value })} /></td>
                  <td className="px-2 py-2 pt-4 text-right tabular-nums">{money(Math.round(amt * 100) / 100)}</td>
                  <td className="px-2 py-2 pt-3">
                    <button aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="size-4" /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!lines.length && <p className="p-8 text-center text-sm text-slate-500">Add items from the price book, or a custom line.</p>}
        <div className="flex justify-end border-t border-slate-200 p-4">
          <table className="w-80 text-sm tabular-nums">
            <tbody>
              <tr><td className="py-0.5 text-slate-600">Subtotal</td><td className="text-right">{money(totals.subtotal)}</td></tr>
              {d > 0 && <tr><td className="py-0.5 text-slate-600">Discount ({d}%)</td><td className="text-right">− {money(totals.discountAmount)}</td></tr>}
              {totals.byRate.map(([rate, tax]) => <tr key={rate}><td className="py-0.5 text-slate-600">GST {rate}%</td><td className="text-right">{money(tax)}</td></tr>)}
              <tr className="border-t border-slate-300 text-base font-semibold"><td className="pt-2">Total</td><td className="pt-2 text-right">{money(totals.total)}</td></tr>
              {kw > 0 && <tr><td className="pt-1 text-slate-500">System size</td><td className="pt-1 text-right text-slate-500">{Math.round(kw * 1000) / 1000} kW</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">Proposal figures</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Units a day (kWh)" hint={kw > 0 ? `Left blank: about ${Math.round(kw * 4 * 10) / 10} (4 a day per kW)` : 'Expected generation'}>
            <Input type="number" min={0} step="0.1" value={fig.unitsPerDay} onChange={(e) => setFig({ ...fig, unitsPerDay: e.target.value })} />
          </Field>
          <Field label="KSEB charges (₹)" hint="Fees paid to KSEB, shown apart"><Input type="number" min={0} value={fig.ksebCharges} onChange={(e) => setFig({ ...fig, ksebCharges: e.target.value })} /></Field>
          <Field label="Expected subsidy (₹)" hint="Shows the cost after subsidy"><Input type="number" min={0} value={fig.subsidyAmount} onChange={(e) => setFig({ ...fig, subsidyAmount: e.target.value })} /></Field>
        </div>
        {(() => {
          const day = fig.unitsPerDay !== '' ? Number(fig.unitsPerDay) : kw > 0 ? kw * 4 : 0;
          const before = totals.total + (Number(fig.ksebCharges) || 0);
          const sub = Number(fig.subsidyAmount) || 0;
          return (
            <p className="mt-3 text-sm text-slate-600">
              {day > 0 && <>About <b>{Math.round(day * 30).toLocaleString('en-IN')}</b> units a month, <b>{Math.round(day * 365).toLocaleString('en-IN')}</b> a year. </>}
              {sub > 0 && <>Cost after subsidy: <b>{money(before - sub)}</b>.</>}
            </p>
          );
        })()}
      </Card>

      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label="Notes for the customer"><textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={5} className={taCls} /></Field>
        <Field label="Terms & conditions" hint="The default comes from Sales settings → Quotes."><textarea value={terms} onChange={(e) => setTerms(e.target.value)} rows={5} className={taCls} /></Field>
      </Card>

      {/* Sticky save bar */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-6 py-3 backdrop-blur lg:left-64">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4">
          <div className="text-sm">
            <span className="text-slate-500">Total </span><span className="text-lg font-semibold tabular-nums">{money(totals.total)}</span>
          </div>
          {overLimit && (
            <span className="flex items-center gap-1.5 text-sm text-amber-800"><AlertTriangle className="size-4" />{d}% is above your {limit.data.limit}% limit. You'll need approval before sending.</span>
          )}
          {!overLimit && floorNeedsApproval && (
            <span className="flex items-center gap-1.5 text-sm text-amber-800"><AlertTriangle className="size-4" />{belowFloor.length} item{belowFloor.length > 1 ? 's are' : ' is'} below the floor price. You'll need approval before sending.</span>
          )}
          <div className="ml-auto flex items-center gap-3">
            {save.isError && <ErrorText error={save.error} />}
            {problems.length > 0 && <span className="text-sm text-slate-500" title={problems.join('\n')}>{problems[0]}{problems.length > 1 && ` (+${problems.length - 1} more)`}</span>}
            <Button loading={save.isPending} disabled={problems.length > 0} onClick={() => save.mutate()}>{editing ? 'Save changes' : 'Save quote'}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const taCls = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

export function LeadPicker({ onPick }: { onPick: (l: { id: string; code: string; name: string }) => void }) {
  const [q, setQ] = useState('');
  const res = useQuery({ queryKey: ['lead-pick', q], queryFn: () => get<LeadList>(`/sales/leads?pageSize=8&status=open&q=${encodeURIComponent(q)}`), enabled: q.trim().length > 1 });
  return (
    <div className="relative max-w-md">
      <Field label="Lead">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input autoFocus className="pl-9" placeholder="Search by name, phone or lead code" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Field>
      {q.trim().length > 1 && (
        <div className="absolute z-10 mt-1 w-full rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {res.data?.items.map((l) => (
            <button key={l.id} className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => onPick({ id: l.id, code: l.code, name: l.name })}>
              <span className="font-medium">{l.name}</span> <span className="text-xs text-slate-500">{l.code} · {l.phone}</span>
            </button>
          ))}
          {res.data && !res.data.items.length && <p className="px-3 py-2 text-sm text-slate-500">No open leads match.</p>}
        </div>
      )}
    </div>
  );
}

function ProductPicker({ products, onPick }: { products: Product[]; onPick: (p: Product) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products.filter((p) => !s || [p.name, p.sku, p.category].some((v) => v?.toLowerCase().includes(s))).slice(0, 50);
  }, [products, q]);
  return (
    <div className="relative">
      <Button onClick={() => setOpen(!open)}><PackagePlus className="size-4" /> Add from price book</Button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-20 mt-1 w-96 rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-slate-100 p-2"><Input autoFocus placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <div className="max-h-80 overflow-y-auto py-1">
              {list.map((p) => (
                <button key={p.id} className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => { onPick(p); setOpen(false); setQ(''); }}>
                  <span><span className="font-medium">{p.name}</span>{p.category && <span className="text-xs text-slate-500"> · {p.category}</span>}</span>
                  <span className="whitespace-nowrap tabular-nums text-slate-600">{money(p.listPrice ?? p.price)}</span>
                </button>
              ))}
              {!list.length && (
                <p className={cx('px-3 py-4 text-center text-sm text-slate-500')}>
                  {products.length ? 'No products match.' : <>The price book is empty. <Link className="text-brand-600 underline" to="/sales/products">Add products</Link></>}
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
