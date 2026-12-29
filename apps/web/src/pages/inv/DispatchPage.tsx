import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Lock, MapPin, Package, Paperclip, Pencil, Phone, Truck } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, fmtDate, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { SerialBox, serialsOk, splitSerials } from '../../components/serials';
import { openFile, uploadDocument } from '../../lib/field';
import { dateInput, shortDate, todayKey } from '../../lib/ops';
import { DISPATCH_MODE, DISPATCH_STATUS, qty, useInvMeta, type Dispatch, type DispatchStatus } from '../../lib/inv';

interface Queue {
  items: Dispatch[];
  counts: Partial<Record<DispatchStatus, number>>;
  toPack: { id: string; code: string; name: string; city: string | null; status: string; units: number; short: string[]; gate: string[] | null }[];
  waiting: { id: string; code: string; name: string; city: string | null; short: string[] }[];
}

const TABS: [string, string][] = [['open', 'Packing & ready'], ['IN_TRANSIT', 'On the way'], ['DELIVERED', 'Delivered'], ['all', 'All']];

export function useDispatchRefresh() {
  const qc = useQueryClient();
  return () => ['inv-dispatches', 'inv-materials', 'inv-items', 'inv-dashboard', 'inv-away', 'inv-ledger', 'project', 'inv-cost'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

/** Confirmed material lists become dispatch notes here, and leave once the project is cleared. */
export default function DispatchPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || 'open';
  const [warehouseId, setWarehouseId] = useState('');
  const { data: meta } = useInvMeta();
  const can = useCan();
  const toast = useToast();
  const refresh = useDispatchRefresh();
  const qs = new URLSearchParams({ status, ...(warehouseId && { warehouseId }) });
  const { data, isLoading } = useQuery({ queryKey: ['inv-dispatches', qs.toString()], queryFn: () => get<Queue>(`/inv/dispatches?${qs}`) });
  const pack = useMutation({ mutationFn: (projectId: string) => post<{ number: string }>('/inv/dispatches', { projectId, scheduledOn: todayKey() }), onSuccess: (r) => { refresh(); toast('ok', `${r.number} created`); }, onError: (e) => toast('err', e.message) });
  const c = data?.counts ?? {};
  const count = (k: string) => (k === 'open' ? (c.PACKING ?? 0) + (c.READY ?? 0) : k === 'all' ? 0 : c[k as DispatchStatus] ?? 0);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader title="Dispatch" subtitle="A project appears here once its material list is confirmed. Material can leave only when the project is cleared (e.g. the material payment is in)."
        actions={meta && meta.warehouses.length > 1 && <div className="w-48"><Select aria-label="Warehouse" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">All warehouses</option>{meta.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></div>} />

      {data && (data.toPack.length > 0 || data.waiting.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Package className="size-4 text-brand-600" /> Ready to pack ({data.toPack.length})</h2>
            <p className="mb-3 text-xs text-slate-500">Stock is held for these projects and not yet on a dispatch note.</p>
            <ul className="divide-y divide-slate-100">
              {data.toPack.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <Link to={`/ops/projects/${p.id}?tab=materials`} className="font-medium hover:text-brand-700">{p.code} · {p.name}</Link>
                    <div className="text-xs text-slate-500">{p.city ?? '—'} · {qty(p.units)} units held{p.short.length > 0 && <span className="text-amber-700"> · still short: {p.short.join(', ')}</span>}</div>
                    {p.gate && <div className="mt-0.5 flex items-center gap-1 text-xs text-amber-700"><Lock className="size-3" /> Can't leave yet: {p.gate.join(', ')}</div>}
                  </div>
                  {can('dispatch.manage') && <Button variant="secondary" loading={pack.isPending && pack.variables === p.id} onClick={() => pack.mutate(p.id)}>Make dispatch</Button>}
                </li>
              ))}
              {!data.toPack.length && <li className="py-2 text-sm text-slate-500">Nothing to pack.</li>}
            </ul>
          </Card>
          <Card className="p-5">
            <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Clock className="size-4 text-amber-600" /> Waiting for stock ({data.waiting.length})</h2>
            <p className="mb-3 text-xs text-slate-500">Confirmed lists with nothing in hand yet. They fill up automatically when purchases arrive.</p>
            <ul className="divide-y divide-slate-100">
              {data.waiting.map((p) => (
                <li key={p.id} className="py-2.5 text-sm"><Link to={`/ops/projects/${p.id}?tab=materials`} className="font-medium hover:text-brand-700">{p.code} · {p.name}</Link><div className="text-xs text-amber-700">{p.short.join(', ')}</div></li>
              ))}
              {!data.waiting.length && <li className="py-2 text-sm text-slate-500">No one is waiting.</li>}
            </ul>
            {data.waiting.length > 0 && <Link to="/inv/demand" className="mt-2 inline-block text-xs font-medium text-brand-700">See what to buy →</Link>}
          </Card>
        </div>
      )}

      <div>
        <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200">
          {TABS.map(([k, l]) => (
            <button key={k} onClick={() => setParams(k === 'open' ? {} : { status: k })} className={cx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', status === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
              {l}{count(k) > 0 && <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{count(k)}</span>}
            </button>
          ))}
        </div>
        {isLoading ? <Spinner /> : data?.items.length ? (
          <div className="grid gap-4 lg:grid-cols-2">{data.items.map((d) => <DispatchCard key={d.id} d={d} showProject />)}</div>
        ) : <Card className="p-10 text-center text-sm text-slate-500">No dispatches here.</Card>}
      </div>
    </div>
  );
}

export function DispatchCard({ d, showProject }: { d: Dispatch; showProject?: boolean }) {
  const can = useCan();
  const toast = useToast();
  const refresh = useDispatchRefresh();
  const [modal, setModal] = useState<'edit' | 'deliver' | 'leave' | null>(null);
  const tracked = d.lines.some((l) => l.item.serialTracked);
  const move = useMutation({ mutationFn: (to: DispatchStatus) => post(`/inv/dispatches/${d.id}/status`, { to }), onSuccess: (_, to) => { refresh(); toast('ok', to === 'IN_TRANSIT' ? 'Marked as left' : to === 'CANCELLED' ? 'Dispatch cancelled' : 'Updated'); }, onError: (e) => toast('err', e.message) });
  const s = DISPATCH_STATUS[d.status];
  const manage = can('dispatch.manage');
  const how = d.mode === 'courier' ? [d.courier, d.trackingNo && `#${d.trackingNo}`].filter(Boolean).join(' ') : d.mode === 'vehicle' ? [d.vehicle, d.driver].filter(Boolean).join(' · ') : '';
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2"><span className="font-semibold">{d.number}</span><Badge color={s.color}>{s.label}</Badge></div>
          {showProject && d.project && <Link to={`/ops/projects/${d.project.id}?tab=materials`} className="text-sm hover:text-brand-700">{d.project.code} · {d.project.name}</Link>}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
            <span className="flex items-center gap-1"><Truck className="size-3" /> {DISPATCH_MODE[d.mode] ?? d.mode}{how && `: ${how}`}</span>
            {d.status !== 'DELIVERED' && d.status !== 'CANCELLED' && <span>{d.scheduledOn ? `Planned ${shortDate(d.scheduledOn)}` : 'No date set'}</span>}
            {showProject && d.project?.city && <span className="flex items-center gap-1"><MapPin className="size-3" /> {d.project.city}</span>}
            {showProject && d.project?.phone && <a href={`tel:${d.project.phone}`} className="flex items-center gap-1 hover:text-brand-700"><Phone className="size-3" /> {d.project.phone}</a>}
          </div>
        </div>
        {manage && (d.status === 'PACKING' || d.status === 'READY' || d.status === 'IN_TRANSIT') && <button onClick={() => setModal('edit')} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Edit ${d.number}`}><Pencil className="size-4" /></button>}
      </div>
      <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-sm">
        {d.lines.map((l) => <li key={l.id} className="flex justify-between"><span>{l.item.name}</span><span className="tabular-nums text-slate-600">{qty(l.qty)} {l.item.unit}</span></li>)}
      </ul>
      {d.dispatchedAt && <p className="mt-2 text-xs text-slate-500">Left {fmtDate(d.dispatchedAt)}{d.deliveredAt && ` · delivered ${fmtDate(d.deliveredAt)}`}{d.receivedBy && ` · received by ${d.receivedBy}`}</p>}
      {d.note && <p className="mt-1 text-xs text-slate-500">{d.note}</p>}
      {d.proofKey && <button onClick={() => openFile(d.proofKey!)} className="mt-1 flex items-center gap-1 text-xs font-medium text-brand-700"><Paperclip className="size-3" /> Delivery proof</button>}
      {manage && (
        <div className="mt-3 flex flex-wrap gap-2">
          {d.status === 'PACKING' && <Button variant="secondary" loading={move.isPending && move.variables === 'READY'} onClick={() => move.mutate('READY')}>Packed, ready</Button>}
          {(d.status === 'PACKING' || d.status === 'READY') && <Button loading={move.isPending && move.variables === 'IN_TRANSIT'} onClick={() => (tracked ? setModal('leave') : move.mutate('IN_TRANSIT'))}><Truck className="size-4" /> Left the warehouse</Button>}
          {d.status === 'IN_TRANSIT' && <Button onClick={() => setModal('deliver')}>Delivered</Button>}
          {(d.status === 'PACKING' || d.status === 'READY') && <Button variant="ghost" loading={move.isPending && move.variables === 'CANCELLED'} onClick={() => confirm(`Cancel ${d.number}? The material stays held for the project.`) && move.mutate('CANCELLED')}>Cancel</Button>}
        </div>
      )}
      {modal === 'edit' && <ShippingModal d={d} onClose={() => setModal(null)} />}
      {modal === 'deliver' && <DeliverModal d={d} onClose={() => setModal(null)} />}
      {modal === 'leave' && <LeaveModal d={d} onClose={() => setModal(null)} />}
    </Card>
  );
}

function ShippingModal({ d, onClose }: { d: Dispatch; onClose: () => void }) {
  const toast = useToast();
  const refresh = useDispatchRefresh();
  const [f, setF] = useState({ mode: d.mode, vehicle: d.vehicle ?? '', driver: d.driver ?? '', courier: d.courier ?? '', trackingNo: d.trackingNo ?? '', scheduledOn: dateInput(d.scheduledOn), note: d.note ?? '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => patch(`/inv/dispatches/${d.id}`, { ...f, vehicle: f.vehicle || null, driver: f.driver || null, courier: f.courier || null, trackingNo: f.trackingNo || null, scheduledOn: f.scheduledOn || null, note: f.note || null }),
    onSuccess: () => { refresh(); toast('ok', 'Saved'); onClose(); },
  });
  return (
    <Modal open title={`${d.number}: how it goes`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="By"><Select value={f.mode} onChange={set('mode')}>{Object.entries(DISPATCH_MODE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Planned for"><Input type="date" value={f.scheduledOn} onChange={set('scheduledOn')} /></Field>
        {f.mode === 'vehicle' && <><Field label="Vehicle no."><Input value={f.vehicle} onChange={set('vehicle')} /></Field><Field label="Driver"><Input value={f.driver} onChange={set('driver')} /></Field></>}
        {f.mode === 'courier' && <><Field label="Courier"><Input value={f.courier} onChange={set('courier')} /></Field><Field label="Tracking no."><Input value={f.trackingNo} onChange={set('trackingNo')} /></Field></>}
      </div>
      <Field label="Note"><Input value={f.note} onChange={set('note')} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function DeliverModal({ d, onClose }: { d: Dispatch; onClose: () => void }) {
  const toast = useToast();
  const refresh = useDispatchRefresh();
  const [result, setResult] = useState<'delivered' | 'partial' | 'failed'>('delivered');
  const [receivedBy, setReceivedBy] = useState('');
  const [note, setNote] = useState('');
  const [short, setShort] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const shorts = d.lines.map((l) => ({ lineId: l.id, qty: Number(short[l.id]) || 0 })).filter((x) => x.qty > 0);
  const save = useMutation({
    mutationFn: async () => post(`/inv/dispatches/${d.id}/status`, {
      to: 'DELIVERED', dropResult: result, short: result === 'partial' ? shorts : undefined, note: note.trim() || undefined,
      receivedBy: result !== 'failed' ? receivedBy || undefined : undefined, proofKey: file ? await uploadDocument(file, 'project') : undefined,
    }),
    onSuccess: () => { refresh(); toast('ok', result === 'delivered' ? 'Delivered' : 'Drop recorded; the shortage is in Stock away'); onClose(); },
  });
  const ok = result === 'delivered' || (note.trim().length > 0 && (result === 'failed' || shorts.length > 0));
  return (
    <Modal open title={`Drop: ${d.number}`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!ok} onClick={() => save.mutate()}>Save drop</Button></>}>
      <div className="grid grid-cols-3 gap-2">
        {([['delivered', 'All delivered'], ['partial', 'Delivered short'], ['failed', 'Could not deliver']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setResult(k)} className={cx('rounded-md border px-3 py-2 text-sm', result === k ? (k === 'delivered' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-amber-500 bg-amber-50 text-amber-800') : 'border-slate-300 text-slate-600 hover:bg-slate-50')}>{l}</button>
        ))}
      </div>
      {result === 'partial' && (
        <table className="w-full text-sm">
          <thead className="text-xs text-slate-500"><tr><th className="pb-2 text-left font-medium">Item</th><th className="pb-2 text-right font-medium">Sent</th><th className="w-32 pb-2 text-right font-medium">Did not arrive</th></tr></thead>
          <tbody>{d.lines.map((l) => (
            <tr key={l.id} className="border-t border-slate-100">
              <td className="py-2">{l.item.name}</td>
              <td className="py-2 text-right tabular-nums">{qty(l.qty)} {l.item.unit}</td>
              <td className="py-2 pl-3"><Input type="number" min={0} max={l.qty} aria-label={`${l.item.name} short`} value={short[l.id] ?? ''} onChange={(e) => setShort({ ...short, [l.id]: e.target.value })} className="text-right" /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {result === 'failed' && <p className="text-sm text-slate-600">Everything on this dispatch is recorded as short. Settle it in Stock away: brought back, sent again or lost.</p>}
      {result !== 'delivered' && <Field label="What went wrong"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={result === 'failed' ? 'e.g. Customer not at home, gate locked' : 'e.g. One coil missing from the load'} /></Field>}
      {result !== 'failed' && <Field label="Received by"><Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} placeholder="Name of the person at the site" /></Field>}
      {result !== 'failed' && <Field label="Proof (signed challan or photo)" hint="Optional. PDF or image."><input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" /></Field>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

/** A dispatch with serial-numbered items: the serials of the units actually loaded are recorded as it leaves. */
function LeaveModal({ d, onClose }: { d: Dispatch; onClose: () => void }) {
  const toast = useToast();
  const refresh = useDispatchRefresh();
  const lines = d.lines.filter((l) => l.item.serialTracked);
  const [serials, setSerials] = useState<Record<string, string>>({});
  const ready = lines.every((l) => serialsOk(serials[l.id] ?? '', l.qty));
  const save = useMutation({
    mutationFn: () => post(`/inv/dispatches/${d.id}/status`, { to: 'IN_TRANSIT', serials: lines.map((l) => ({ lineId: l.id, serials: splitSerials(serials[l.id] ?? '') })) }),
    onSuccess: () => { refresh(); toast('ok', 'Marked as left'); onClose(); },
  });
  return (
    <Modal open title={`${d.number} leaving`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!ready} onClick={() => save.mutate()}><Truck className="size-4" /> Left the warehouse</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">Scan or type the serial number of every unit loaded. They are recorded against this customer's site for warranty.</p>
        {lines.map((l) => (
          <Field key={l.id} label={`${l.item.name} · ${qty(l.qty)} ${l.item.unit}`}>
            <SerialBox label={`${l.item.name} serial numbers`} need={l.qty} value={serials[l.id] ?? ''} onChange={(v) => setSerials({ ...serials, [l.id]: v })} />
          </Field>
        ))}
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}
