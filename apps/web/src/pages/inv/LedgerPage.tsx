import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Search, SlidersHorizontal } from 'lucide-react';
import { Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, useToast } from '../../components/ui';
import { get, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { downloadCsv, todayKey } from '../../lib/ops';
import { MOVE, qty, useInvMeta, type MoveType } from '../../lib/inv';
import { MovesTable } from './ItemsPage';
import { SerialBox, serialsOk, splitSerials } from '../../components/serials';

interface Ledger {
  items: Parameters<typeof MovesTable>[0]['moves'];
  total: number; page: number; pageSize: number;
  summary: { unitsIn: number; unitsOut: number; net: number; count: number };
}

/** Every stock movement, newest first. Store staff record counts and moves between warehouses here. */
export default function LedgerPage() {
  const can = useCan();
  const { data: meta } = useInvMeta();
  const [f, setF] = useState({ q: '', warehouseId: '', type: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<'adjust' | 'transfer' | null>(null);
  const qs = new URLSearchParams({ page: String(page), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim())) });
  const { data, isLoading } = useQuery({ queryKey: ['inv-ledger', qs.toString()], queryFn: () => get<Ledger>(`/inv/ledger?${qs}`) });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const exportAll = async () => {
    const all = await get<Ledger>(`/inv/ledger?${new URLSearchParams({ ...Object.fromEntries(qs), page: '1', size: '2000' })}`);
    downloadCsv(`stock-ledger-${todayKey()}.csv`, ['When', 'Item code', 'Item', 'Type', 'Qty', 'Unit', 'Unit cost', 'Warehouse', 'Project', 'Reference', 'Note', 'By'],
      all.items.map((m) => [m.createdAt, m.item?.sku, m.item?.name, MOVE[m.type].label, m.qty, m.item?.unit, m.unitCost, m.warehouse.name, m.project?.code, m.reference, m.note, m.user?.name]));
  };

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Stock ledger" subtitle="Every unit in and out. Reserve and release only earmark stock for a project; they don't move it."
        actions={<>
          <Button variant="secondary" onClick={exportAll}>Export</Button>
          {can('stock.adjust') && <Button variant="secondary" onClick={() => setModal('transfer')}><ArrowLeftRight className="size-4" /> Transfer</Button>}
          {can('stock.adjust') && <Button onClick={() => setModal('adjust')}><SlidersHorizontal className="size-4" /> Adjust stock</Button>}
        </>} />

      {data && (
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          {[['Units in (30 days)', '+' + qty(data.summary.unitsIn), 'text-emerald-700'], ['Units out (30 days)', qty(data.summary.unitsOut), 'text-red-600'], ['Net', (data.summary.net > 0 ? '+' : '') + qty(data.summary.net), ''], ['Movements (30 days)', String(data.summary.count), '']].map(([l, v, c]) => (
            <Card key={l} className="p-4"><div className="text-xs text-slate-500">{l}</div><div className={`mt-1 text-xl font-semibold tabular-nums ${c}`}>{v}</div></Card>
          ))}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="Item or reference" value={f.q} onChange={set('q')} className="pl-9" /></div>
        <div className="w-44"><Select aria-label="Warehouse" value={f.warehouseId} onChange={set('warehouseId')}><option value="">All warehouses</option>{meta?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></div>
        <div className="w-40"><Select aria-label="Type" value={f.type} onChange={set('type')}><option value="">All types</option>{(Object.keys(MOVE) as MoveType[]).map((t) => <option key={t} value={t}>{MOVE[t].label}</option>)}</Select></div>
        <div className="w-40"><Input type="date" aria-label="From" value={f.from} onChange={set('from')} /></div>
        <span className="text-sm text-slate-400">to</span>
        <div className="w-40"><Input type="date" aria-label="To" value={f.to} onChange={set('to')} /></div>
      </div>

      {isLoading || !data ? <Spinner /> : <MovesTable moves={data.items} showItem />}
      {data && pages > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm text-slate-600">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      {modal === 'adjust' && <AdjustModal onClose={() => setModal(null)} />}
      {modal === 'transfer' && <TransferModal onClose={() => setModal(null)} />}
    </div>
  );
}

function useStockRefresh() {
  const qc = useQueryClient();
  return () => ['inv-ledger', 'inv-items', 'inv-item', 'inv-dashboard', 'inv-demand', 'inv-away', 'inv-returns'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

export function AdjustModal({ onClose, itemId: fixed }: { onClose: () => void; itemId?: string }) {
  const { data: meta } = useInvMeta();
  const toast = useToast();
  const refresh = useStockRefresh();
  const def = meta?.warehouses.find((w) => w.isDefault)?.id ?? '';
  const [f, setF] = useState({ warehouseId: '', itemId: fixed ?? '', dir: 'in', qty: '', unitCost: '', reason: '', serials: '' });
  const wh = f.warehouseId || def;
  const tracked = !!meta?.items.find((i) => i.id === f.itemId)?.serialTracked;
  const save = useMutation({
    mutationFn: () => post('/inv/adjust', { warehouseId: wh, itemId: f.itemId, qty: (f.dir === 'in' ? 1 : -1) * Number(f.qty), unitCost: f.dir === 'in' && f.unitCost !== '' ? Number(f.unitCost) : null, reason: f.reason, ...(tracked && { serials: splitSerials(f.serials) }) }),
    onSuccess: () => { refresh(); toast('ok', 'Stock adjusted'); onClose(); },
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open title="Adjust stock" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.itemId || !(Number(f.qty) > 0) || f.reason.trim().length < 3 || (tracked && !serialsOk(f.serials, Number(f.qty), true))} onClick={() => save.mutate()}>Save</Button></>}>
      <p className="text-sm text-slate-500">For opening stock, a physical count that differs, or something lost or found. Purchases go through a purchase order.</p>
      <Field label="Item"><Select value={f.itemId} onChange={set('itemId')} disabled={!!fixed}><option value="">Pick an item</option>{meta?.items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}</Select></Field>
      <Field label="Warehouse"><Select value={wh} onChange={set('warehouseId')}>{meta?.warehouses.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Change"><Select value={f.dir} onChange={set('dir')}><option value="in">Add (+)</option><option value="out">Remove (−)</option></Select></Field>
        <Field label="Quantity"><Input type="number" min={0} value={f.qty} onChange={set('qty')} /></Field>
      </div>
      {tracked && Number(f.qty) > 0 && <Field label={f.dir === 'in' ? 'Serial numbers of the units added' : 'Serial numbers of the units removed'}><SerialBox label="Serial numbers" need={Number(f.qty)} optional value={f.serials} onChange={(v) => setF({ ...f, serials: v })} /></Field>}
      {f.dir === 'in' && <Field label="Cost per unit (₹)" hint="Optional. Blends into the average cost, e.g. for opening stock."><Input type="number" min={0} value={f.unitCost} onChange={set('unitCost')} /></Field>}
      <Field label="Reason"><Input value={f.reason} onChange={set('reason')} placeholder="Opening stock, count on 20 Dec…" /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function TransferModal({ onClose }: { onClose: () => void }) {
  const { data: meta } = useInvMeta();
  const toast = useToast();
  const refresh = useStockRefresh();
  const open = meta?.warehouses.filter((w) => w.active) ?? [];
  const [f, setF] = useState({ fromId: open[0]?.id ?? '', toId: open[1]?.id ?? '', itemId: '', qty: '', note: '', serials: '' });
  const tracked = !!meta?.items.find((i) => i.id === f.itemId)?.serialTracked;
  const save = useMutation({ mutationFn: () => post('/inv/transfer', { fromId: f.fromId, toId: f.toId, itemId: f.itemId, qty: Number(f.qty), note: f.note || undefined, ...(tracked && { serials: splitSerials(f.serials) }) }), onSuccess: () => { refresh(); toast('ok', 'Stock moved'); onClose(); } });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open title="Move stock between warehouses" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.itemId || !(Number(f.qty) > 0) || f.fromId === f.toId || (tracked && !serialsOk(f.serials, Number(f.qty), true))} onClick={() => save.mutate()}>Move</Button></>}>
      {open.length < 2 ? <p className="text-sm text-slate-600">You have one warehouse. Add another in Inventory settings first.</p> : <>
        <div className="grid grid-cols-2 gap-4">
          <Field label="From"><Select value={f.fromId} onChange={set('fromId')}>{open.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
          <Field label="To"><Select value={f.toId} onChange={set('toId')}>{open.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
        </div>
        <Field label="Item"><Select value={f.itemId} onChange={set('itemId')}><option value="">Pick an item</option>{meta?.items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}</Select></Field>
        <Field label="Quantity" hint="Only free stock can move; what is held for projects stays."><Input type="number" min={0} value={f.qty} onChange={set('qty')} /></Field>
        {tracked && Number(f.qty) > 0 && <Field label="Serial numbers of the units moved"><SerialBox label="Serial numbers" need={Number(f.qty)} optional value={f.serials} onChange={(v) => setF({ ...f, serials: v })} /></Field>}
        <Field label="Note"><Input value={f.note} onChange={set('note')} /></Field>
      </>}
      <ErrorText error={save.error} />
    </Modal>
  );
}
