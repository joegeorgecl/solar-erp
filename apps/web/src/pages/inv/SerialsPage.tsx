import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Search } from 'lucide-react';
import { Badge, Button, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, fmtDate, useToast } from '../../components/ui';
import { SERIAL_STATUS, type SerialStatus } from '../../components/serials';
import { get, patch } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { downloadCsv, todayKey } from '../../lib/ops';
import { useInvMeta } from '../../lib/inv';

export interface SerialRow {
  id: string; serial: string; status: SerialStatus; receivedAt: string | null; dispatchedAt: string | null; note: string | null; updatedAt: string;
  item: { id: string; sku: string; name: string; brand: string | null }; warehouse: { name: string } | null;
  project: { id: string; code: string; name: string; city: string | null } | null; po: { id: string; number: string } | null; dispatch: { id: string; number: string } | null;
}

/** Where every serial-numbered unit is: on a shelf, or at the customer's site it went to. */
export default function SerialsPage() {
  const can = useCan();
  const [params] = useSearchParams();
  const itemId = params.get('itemId') ?? '';
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [fixing, setFixing] = useState<SerialRow | null>(null);
  const { data: meta } = useInvMeta();
  const qs = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(status && { status }), ...(itemId && { itemId }) });
  const { data, isLoading } = useQuery({ queryKey: ['inv-serials', qs.toString()], queryFn: () => get<{ items: SerialRow[]; total: number }>(`/inv/serials?${qs}`) });
  const item = itemId ? meta?.items.find((i) => i.id === itemId) : null;
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Serial numbers" subtitle={item ? `${item.name} (${item.sku})` : 'Find any panel or inverter by its serial number: where it came from and which site it went to.'}
        actions={data && data.items.length > 0 && <Button variant="secondary" onClick={() => downloadCsv(`serials-${todayKey()}.csv`, ['Serial', 'SKU', 'Item', 'Status', 'Warehouse', 'Project', 'Customer site', 'PO', 'Received', 'Dispatch', 'Sent'], data.items.map((s) => [s.serial, s.item.sku, s.item.name, SERIAL_STATUS[s.status].label, s.warehouse?.name, s.project?.code, s.project?.name, s.po?.number, s.receivedAt?.slice(0, 10), s.dispatch?.number, s.dispatchedAt?.slice(0, 10)]))}>Export</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-72"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="Serial number, item or SKU" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" autoFocus /></div>
        <div className="w-44"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{(Object.keys(SERIAL_STATUS) as SerialStatus[]).map((k) => <option key={k} value={k}>{SERIAL_STATUS[k].label}</option>)}</Select></div>
        {itemId && <Link to="/inv/serials" className="text-sm text-brand-700 hover:underline">All items</Link>}
        {data && <span className="ml-auto text-sm text-slate-500">{data.total > data.items.length ? `Latest ${data.items.length} of ${data.total}` : `${data.total} serial${data.total === 1 ? '' : 's'}`}</span>}
      </div>
      {isLoading ? <Spinner /> : (
        <Table head={['Serial', 'Item', 'Status', 'Where', 'Came in', 'Went out', '']} empty={!data?.items.length}>
          {data?.items.map((s) => (
            <tr key={s.id} className="hover:bg-slate-50">
              <td className="px-4 py-3 font-mono text-sm font-medium">{s.serial}</td>
              <td className="px-4 py-3"><Link to={`/inv/items/${s.item.id}`} className="hover:text-brand-700">{s.item.name}</Link><div className="text-xs text-slate-500">{s.item.sku}</div></td>
              <td className="px-4 py-3"><Badge color={SERIAL_STATUS[s.status].color}>{SERIAL_STATUS[s.status].label}</Badge>{s.note && <div className="mt-0.5 max-w-48 text-xs text-slate-500">{s.note}</div>}</td>
              <td className="px-4 py-3">
                {s.status === 'DISPATCHED' && s.project ? <Link to={`/ops/projects/${s.project.id}?tab=materials`} className="hover:text-brand-700">{s.project.code} · {s.project.name}{s.project.city && <span className="text-slate-500">, {s.project.city}</span>}</Link> : s.warehouse?.name ?? '—'}
                {s.status !== 'DISPATCHED' && s.project && <div className="text-xs text-slate-500">Came back from <Link to={`/ops/projects/${s.project.id}?tab=materials`} className="hover:text-brand-700">{s.project.code}</Link></div>}
              </td>
              <td className="px-4 py-3 text-xs text-slate-600">{s.po ? <Link to={`/inv/pos/${s.po.id}`} className="hover:text-brand-700">{s.po.number}</Link> : s.receivedAt ? 'Stock count' : '—'}{s.receivedAt && <div>{fmtDate(s.receivedAt)}</div>}</td>
              <td className="px-4 py-3 text-xs text-slate-600">{s.dispatch ? s.dispatch.number : '—'}{s.dispatchedAt && <div>{fmtDate(s.dispatchedAt)}</div>}</td>
              <td className="px-4 py-3 text-right">{can('stock.adjust') && <button onClick={() => setFixing(s)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Correct ${s.serial}`}><Pencil className="size-4" /></button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {fixing && <FixSerialModal s={fixing} onClose={() => setFixing(null)} />}
    </div>
  );
}

/** A correction by hand: found, lost, damaged or mislabelled. Stock quantities are adjusted separately. */
function FixSerialModal({ s, onClose }: { s: SerialRow; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useInvMeta();
  const [status, setStatus] = useState<SerialStatus>(s.status);
  const [warehouseId, setWarehouseId] = useState(meta?.warehouses.find((w) => w.name === s.warehouse?.name)?.id ?? meta?.warehouses.find((w) => w.isDefault)?.id ?? '');
  const [note, setNote] = useState('');
  const atWarehouse = status === 'IN_STOCK' || status === 'DAMAGED' || status === 'RETURNED';
  const save = useMutation({
    mutationFn: () => patch(`/inv/serials/${s.id}`, { status, ...(atWarehouse && { warehouseId }), note }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inv-serials'] }); qc.invalidateQueries({ queryKey: ['inv-item'] }); toast('ok', 'Serial corrected'); onClose(); },
  });
  return (
    <Modal open title={`Correct ${s.serial}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={note.trim().length < 3 || (atWarehouse && !warehouseId)} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">For a unit found, lost or wrongly recorded. This changes only the serial record; adjust the stock quantity separately if it is also wrong.</p>
        <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value as SerialStatus)}>{(Object.keys(SERIAL_STATUS) as SerialStatus[]).filter((k) => k !== 'DISPATCHED' || s.project).map((k) => <option key={k} value={k}>{SERIAL_STATUS[k].label}</option>)}</Select></Field>
        {atWarehouse && <Field label="Warehouse"><Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>{meta?.warehouses.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>}
        <Field label="Why"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Found in the stock count" /></Field>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}
