import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, ClipboardList, Lock, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Select, Spinner, cx, useToast } from '../../components/ui';
import { get, post, put } from '../../lib/api';
import { rupees } from '../../lib/ops';
import { qty, useInvMeta, type Dispatch } from '../../lib/inv';
import { DispatchCard, useDispatchRefresh } from './DispatchPage';
import { kitQty, useKits } from './KitsPage';
import { SERIAL_STATUS, type SerialStatus } from '../../components/serials';

interface Material {
  id: string; itemId: string; qty: number; reserved: number; dispatched: number; returned: number; leftOnSite: number; note: string | null;
  item: { id: string; sku: string; name: string; brand: string | null; unit: string; avgCost: number; serialTracked: boolean };
  free: number; short: number; onSite: number; packing: number;
}
interface Data {
  project: { id: string; code: string; name: string; status: string; warehouseId: string | null; boqStatus: 'none' | 'draft' | 'confirmed'; boqConfirmedAt: string | null; capacityKw: number | null; systemType: string | null };
  materials: Material[];
  dispatches: Dispatch[];
  returns: { id: string; qty: number; status: 'PENDING' | 'CHECKED'; usable: number | null; damaged: number | null; createdAt: string; item: { name: string; unit: string } }[];
  warehouses: { id: string; name: string; isDefault: boolean }[];
  suggest: { item: { id: string; sku: string; name: string; unit: string }; qty: number }[];
  gate: string[] | null;
  serials: { id: string; serial: string; status: SerialStatus; itemId: string; dispatch: { number: string } | null }[];
  cost: number;
  can: { edit: boolean; dispatch: boolean; site: boolean };
}

const BOQ = { none: { label: 'No list yet', color: 'gray' }, draft: { label: 'Draft', color: 'amber' }, confirmed: { label: 'Confirmed', color: 'green' } } as const;

/** Project → Materials: the material list (BOQ), what is held, sent, left at site and returned. */
export default function MaterialsTab({ projectId }: { projectId: string }) {
  const toast = useToast();
  const refresh = useDispatchRefresh();
  const [modal, setModal] = useState<'edit' | 'leftover' | 'return' | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['inv-materials', projectId], queryFn: () => get<Data>(`/inv/projects/${projectId}/materials`) });
  const act = useMutation({
    mutationFn: (what: 'confirm' | 'reopen' | 'reserve' | 'dispatch') => what === 'dispatch' ? post('/inv/dispatches', { projectId }) : post<{ held?: number; short?: number }>(`/inv/projects/${projectId}/materials/${what}`),
    onSuccess: (r: any, what) => {
      refresh();
      if (what === 'reopen') toast('ok', 'List reopened; held stock released');
      else if (what === 'dispatch') toast('ok', `${r.number} created`);
      else toast('ok', r?.short > 0 ? `Held ${qty(r.held)} units; ${qty(r.short)} still short` : 'All material held');
    },
    onError: (e) => toast('err', e.message),
  });
  if (isLoading || !data) return <Spinner />;
  const { project: p, materials: ms } = data;
  const sent = ms.some((m) => m.dispatched > 0);
  const anyFree = ms.some((m) => m.short > 0 && m.free > 0);
  const toPack = ms.some((m) => m.reserved - m.packing > 0.0005);
  const onSite = ms.filter((m) => m.onSite > 0);

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2"><h2 className="text-base font-semibold">Material list</h2><Badge color={BOQ[p.boqStatus].color}>{BOQ[p.boqStatus].label}</Badge></div>
            <p className="text-xs text-slate-500">From {data.warehouses.find((w) => w.id === p.warehouseId)?.name ?? '—'} · planned cost {rupees(data.cost)}. Confirming holds free stock for this project; what is missing goes into demand planning.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {data.can.edit && <Button variant="secondary" onClick={() => setModal('edit')}><ClipboardList className="size-4" /> {ms.length ? 'Edit list' : 'Make list'}</Button>}
            {data.can.edit && p.boqStatus === 'draft' && <Button loading={act.isPending && act.variables === 'confirm'} onClick={() => act.mutate('confirm')}><CheckCircle2 className="size-4" /> Confirm & reserve</Button>}
            {data.can.edit && p.boqStatus === 'confirmed' && anyFree && <Button variant="secondary" loading={act.isPending && act.variables === 'reserve'} onClick={() => act.mutate('reserve')}>Reserve free stock</Button>}
            {data.can.edit && p.boqStatus === 'confirmed' && !sent && !data.dispatches.some((d) => d.status === 'PACKING' || d.status === 'READY') && <Button variant="ghost" loading={act.isPending && act.variables === 'reopen'} onClick={() => confirm('Reopen the list? Stock held for this project goes back to free stock.') && act.mutate('reopen')}><Undo2 className="size-4" /> Reopen</Button>}
            {data.can.dispatch && toPack && <Button loading={act.isPending && act.variables === 'dispatch'} onClick={() => act.mutate('dispatch')}>Make dispatch</Button>}
          </div>
        </div>
        {data.gate && p.boqStatus === 'confirmed' && <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"><Lock className="size-4" /> Material can't leave the warehouse until: {data.gate.join(', ')}</p>}

        {ms.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 text-xs text-slate-500"><tr>
                <th className="py-2 text-left font-medium">Item</th><th className="py-2 text-right font-medium">Needed</th><th className="py-2 text-right font-medium">Held</th>
                <th className="py-2 text-right font-medium">Sent</th><th className="py-2 text-right font-medium">Short</th><th className="py-2 text-right font-medium">Free in stock</th><th className="py-2 text-right font-medium">At site</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{ms.map((m) => (
                <tr key={m.id}>
                  <td className="py-2"><Link to={`/inv/items/${m.item.id}`} className="font-medium hover:text-brand-700">{m.item.name}</Link><div className="text-xs text-slate-500">{m.item.sku}{m.note && ` · ${m.note}`}</div></td>
                  <td className="py-2 text-right tabular-nums">{qty(m.qty)} <span className="text-xs text-slate-400">{m.item.unit}</span></td>
                  <td className="py-2 text-right tabular-nums">{qty(m.reserved)}{m.packing > 0 && <div className="text-xs text-slate-500">{qty(m.packing)} packing</div>}</td>
                  <td className="py-2 text-right tabular-nums">{qty(m.dispatched)}</td>
                  <td className={cx('py-2 text-right tabular-nums', p.boqStatus === 'confirmed' && m.short > 0 && 'font-medium text-amber-700')}>{p.boqStatus === 'confirmed' ? qty(m.short) : '—'}</td>
                  <td className="py-2 text-right tabular-nums text-slate-600">{qty(m.free)}</td>
                  <td className="py-2 text-right tabular-nums">{m.onSite > 0 ? qty(m.onSite) : '—'}{m.leftOnSite > 0 && <div className="text-xs text-amber-700">{qty(m.leftOnSite)} left over</div>}{m.returned > 0 && <div className="text-xs text-slate-500">{qty(m.returned)} returned</div>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : (
          <div className="mt-4 rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
            No material list yet.{data.suggest.length > 0 && ` The accepted quote has ${data.suggest.length} stock item${data.suggest.length === 1 ? '' : 's'} to start from.`}
          </div>
        )}
      </Card>

      {data.dispatches.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Dispatches</h3>
          <div className="grid gap-4 lg:grid-cols-2">{data.dispatches.map((d) => <DispatchCard key={d.id} d={d} />)}</div>
        </div>
      )}

      {(onSite.length > 0 || data.returns.length > 0) && (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h3 className="text-sm font-semibold">At the site</h3><p className="text-xs text-slate-500">Note what was not used, and send it back to the warehouse. Returns are checked before they count as stock again.</p></div>
            {data.can.site && onSite.length > 0 && <div className="flex gap-2"><Button variant="secondary" onClick={() => setModal('leftover')}>Left over</Button><Button variant="secondary" onClick={() => setModal('return')}><RotateCcw className="size-4" /> Send back</Button></div>}
          </div>
          {data.returns.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">{data.returns.map((r) => (
              <li key={r.id} className="flex justify-between py-2"><span>{qty(r.qty)} {r.item.unit} {r.item.name}</span>{r.status === 'PENDING' ? <Badge color="amber">Waiting check</Badge> : <span className="text-xs text-slate-500">{qty(r.usable ?? 0)} usable · {qty(r.damaged ?? 0)} damaged</span>}</li>
            ))}</ul>
          )}
        </Card>
      )}

      {data.serials.length > 0 && (
        <Card className="p-5">
          <h3 className="text-sm font-semibold">Serial numbers at this site</h3>
          <p className="text-xs text-slate-500">Every serial-numbered unit sent here, for warranty claims.</p>
          <div className="mt-3 space-y-3">
            {[...new Set(data.serials.map((x) => x.itemId))].map((itemId) => {
              const list = data.serials.filter((x) => x.itemId === itemId);
              const name = data.materials.find((m) => m.itemId === itemId)?.item.name ?? 'Item';
              return (
                <div key={itemId}>
                  <div className="text-sm font-medium">{name} <span className="font-normal text-slate-500">· {list.filter((x) => x.status === 'DISPATCHED').length} at site</span></div>
                  <div className="mt-1 flex flex-wrap gap-1.5">{list.map((x) => (
                    <span key={x.id} title={[SERIAL_STATUS[x.status].label, x.dispatch?.number].filter(Boolean).join(' · ')}
                      className={cx('rounded-md px-2 py-0.5 font-mono text-xs ring-1 ring-inset', x.status === 'DISPATCHED' ? 'bg-slate-50 text-slate-700 ring-slate-200' : 'bg-amber-50 text-amber-800 ring-amber-200 line-through')}>{x.serial}</span>
                  ))}</div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {modal === 'edit' && <BoqModal data={data} onClose={() => setModal(null)} />}
      {(modal === 'leftover' || modal === 'return') && <SiteModal kind={modal} data={data} onClose={() => setModal(null)} />}
    </div>
  );
}

type Line = { itemId: string; qty: string; note: string };

function BoqModal({ data, onClose }: { data: Data; onClose: () => void }) {
  const { data: meta } = useInvMeta();
  const toast = useToast();
  const refresh = useDispatchRefresh();
  const start: Line[] = data.materials.length
    ? data.materials.map((m) => ({ itemId: m.itemId, qty: String(m.qty), note: m.note ?? '' }))
    : data.suggest.length ? data.suggest.map((s) => ({ itemId: s.item.id, qty: String(s.qty), note: '' })) : [{ itemId: '', qty: '', note: '' }];
  const [lines, setLines] = useState<Line[]>(start);
  const [warehouseId, setWarehouseId] = useState(data.project.warehouseId ?? data.warehouses.find((w) => w.isDefault)?.id ?? '');
  const locked = (itemId: string) => data.materials.find((m) => m.itemId === itemId && (m.dispatched > 0 || m.packing > 0));
  const save = useMutation({
    mutationFn: () => put(`/inv/projects/${data.project.id}/materials`, { warehouseId, lines: lines.filter((l) => l.itemId).map((l) => ({ itemId: l.itemId, qty: Number(l.qty), note: l.note || null })) }),
    onSuccess: () => { refresh(); toast('ok', 'Material list saved'); onClose(); },
  });
  const set = (i: number, p: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const kits = useKits();
  const [kitId, setKitId] = useState('');
  const [kw, setKw] = useState(data.project.capacityKw ? String(data.project.capacityKw) : '');
  const kit = kits.data?.find((k) => k.id === kitId);
  const needsKw = !!kit?.lines.some((l) => l.perKw);
  // Loading a kit sets the kit's quantity on items already listed and adds the rest.
  const loadKit = () => {
    if (!kit) return;
    const next = lines.filter((l) => l.itemId);
    for (const l of kit.lines) {
      if (!l.item || l.item.status !== 'ACTIVE') continue;
      const q = String(kitQty(l, l.item.unit, Number(kw) || 0));
      const at = next.findIndex((x) => x.itemId === l.itemId);
      if (at >= 0) next[at] = { ...next[at], qty: q };
      else next.push({ itemId: l.itemId, qty: q, note: '' });
    }
    setLines(next.length ? next : [{ itemId: '', qty: '', note: '' }]);
    toast('ok', `${kit.name} loaded. Check the quantities, then save.`);
    setKitId('');
  };
  const cost = lines.reduce((a, l) => a + (Number(l.qty) || 0) * (meta?.items.find((x) => x.id === l.itemId)?.avgCost ?? 0), 0);
  return (
    <Modal open wide title={`Material list: ${data.project.code}`} onClose={onClose}
      footer={<><span className="mr-auto self-center text-sm text-slate-500">Planned cost {rupees(cost)}</span><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!warehouseId || lines.some((l) => l.itemId && !(Number(l.qty) > 0))} onClick={() => save.mutate()}>Save list</Button></>}>
      {data.project.boqStatus === 'confirmed' && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">The list is confirmed: more of an item reserves more free stock; less releases what is held. Packed or sent quantities can't be reduced.</p>}
      {!!kits.data?.filter((k) => k.active).length && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3">
          <div className="min-w-48 flex-1"><Field label="Load a kit"><Select value={kitId} onChange={(e) => setKitId(e.target.value)}><option value="">Pick a kit</option>{kits.data.filter((k) => k.active).map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</Select></Field></div>
          {needsKw && <div className="w-28"><Field label="System kW"><Input inputMode="decimal" value={kw} onChange={(e) => setKw(e.target.value)} /></Field></div>}
          <Button variant="secondary" disabled={!kit || (needsKw && !(Number(kw) > 0))} onClick={loadKit}>Load</Button>
        </div>
      )}
      <Field label="Draw from"><Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} disabled={data.materials.some((m) => m.dispatched > 0 || m.packing > 0)}>{data.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
      <table className="w-full text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="pb-2 text-left font-medium">Item</th><th className="w-28 pb-2 text-left font-medium">Qty</th><th className="pb-2 text-left font-medium">Note</th><th className="w-10" /></tr></thead>
        <tbody>{lines.map((l, i) => {
          const it = meta?.items.find((x) => x.id === l.itemId);
          return (
            <tr key={i} className="border-t border-slate-100">
              <td className="py-2 pr-2"><Select aria-label="Item" value={l.itemId} disabled={!!locked(l.itemId)} onChange={(e) => set(i, { itemId: e.target.value })}><option value="">Pick an item</option>{meta?.items.map((x) => <option key={x.id} value={x.id} disabled={lines.some((y, j) => j !== i && y.itemId === x.id)}>{x.name} ({x.sku})</option>)}</Select></td>
              <td className="py-2 pr-2"><Input type="number" min={0} aria-label="Quantity" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} placeholder={it?.unit} /></td>
              <td className="py-2 pr-2"><Input aria-label="Note" value={l.note} onChange={(e) => set(i, { note: e.target.value })} /></td>
              <td className="py-2 text-right">{!locked(l.itemId) && <button onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [{ itemId: '', qty: '', note: '' }])} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" aria-label="Remove line"><Trash2 className="size-4" /></button>}</td>
            </tr>
          );
        })}</tbody>
      </table>
      <Button variant="secondary" onClick={() => setLines([...lines, { itemId: '', qty: '', note: '' }])}><Plus className="size-4" /> Add item</Button>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function SiteModal({ kind, data, onClose }: { kind: 'leftover' | 'return'; data: Data; onClose: () => void }) {
  const toast = useToast();
  const refresh = useDispatchRefresh();
  const rows = data.materials.filter((m) => m.onSite > 0);
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(rows.map((m) => [m.id, kind === 'leftover' ? String(m.leftOnSite) : String(m.leftOnSite || '')])));
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<Record<string, string[]>>({}); // returns: which serials are coming back
  const atSite = (m: Material) => data.serials.filter((x) => x.itemId === m.itemId && x.status === 'DISPATCHED');
  const tooMany = kind === 'return' && rows.some((m) => (picked[m.id]?.length ?? 0) > (Number(v[m.id]) || 0));
  const save = useMutation({
    mutationFn: () => post(`/inv/projects/${data.project.id}/materials/${kind}`, { lines: rows.map((m) => ({ materialId: m.id, qty: Number(v[m.id]) || 0, ...(kind === 'return' && picked[m.id]?.length && { serials: picked[m.id] }) })), ...(kind === 'return' && { reason: reason || undefined }) }),
    onSuccess: () => { refresh(); toast('ok', kind === 'return' ? 'Sent back; the store will check it' : 'Saved'); onClose(); },
  });
  return (
    <Modal open title={kind === 'leftover' ? 'Material left over at the site' : 'Send material back'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={(kind === 'return' && !rows.some((m) => Number(v[m.id]) > 0)) || tooMany} onClick={() => save.mutate()}>{kind === 'return' ? 'Send back' : 'Save'}</Button></>}>
      <p className="text-sm text-slate-500">{kind === 'leftover' ? 'What was sent but not used, still at the site. It shows under Stock away until it comes back.' : 'What is coming back to the warehouse now. The store checks it and sorts usable from damaged.'}</p>
      <table className="w-full text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="pb-2 text-left font-medium">Item</th><th className="pb-2 text-right font-medium">At site</th><th className="w-28 pb-2 text-right font-medium">{kind === 'leftover' ? 'Left over' : 'Coming back'}</th></tr></thead>
        <tbody>{rows.map((m) => (
          <Fragment key={m.id}>
            <tr className="border-t border-slate-100">
              <td className="py-2">{m.item.name}</td><td className="py-2 text-right tabular-nums">{qty(m.onSite)} {m.item.unit}</td>
              <td className="py-2 pl-3"><Input type="number" min={0} max={m.onSite} aria-label={m.item.name} value={v[m.id]} onChange={(e) => setV({ ...v, [m.id]: e.target.value })} className="text-right" /></td>
            </tr>
            {kind === 'return' && Number(v[m.id]) > 0 && atSite(m).length > 0 && (
              <tr><td colSpan={3} className="pb-3">
                <div className="text-xs text-slate-500">Which units? (tick up to {qty(Number(v[m.id]))})</div>
                <div className="mt-1 flex flex-wrap gap-1.5">{atSite(m).map((x) => {
                  const on = picked[m.id]?.includes(x.serial) ?? false;
                  return <button key={x.id} type="button" onClick={() => setPicked({ ...picked, [m.id]: on ? picked[m.id].filter((y) => y !== x.serial) : [...(picked[m.id] ?? []), x.serial] })}
                    className={cx('rounded-md px-2 py-0.5 font-mono text-xs ring-1 ring-inset', on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50')}>{x.serial}</button>;
                })}</div>
                {(picked[m.id]?.length ?? 0) > (Number(v[m.id]) || 0) && <div className="mt-0.5 text-xs text-amber-700">More units ticked than are coming back</div>}
              </td></tr>
            )}
          </Fragment>
        ))}</tbody>
      </table>
      {kind === 'return' && <Field label="Why"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Unused after installation" /></Field>}
      <ErrorText error={save.error} />
    </Modal>
  );
}
