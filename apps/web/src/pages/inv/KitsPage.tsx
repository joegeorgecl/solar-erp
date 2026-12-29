// Material kits: the usual items for a kind of job, used to fill a project's material list.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { qty, useInvMeta } from '../../lib/inv';

export interface Kit {
  id: string; name: string; notes: string | null; active: boolean;
  lines: { itemId: string; qty: number; perKw: boolean; item: { id: string; sku: string; name: string; unit: string; status: string } | null }[];
}

export const useKits = () => useQuery({ queryKey: ['inv-kits'], queryFn: () => get<Kit[]>('/inv/kits') });

const WHOLE = /^(nos?|pcs?|pieces?|sets?|units?|each)$/i;
/** The quantity a kit line gives for a project of `kw`: per-kW lines are scaled, and counted items are rounded up. */
export function kitQty(line: { qty: number; perKw: boolean }, unit: string, kw: number) {
  const raw = line.perKw ? line.qty * kw : line.qty;
  return WHOLE.test(unit.trim()) ? Math.ceil(raw - 1e-9) : Math.round(raw * 100) / 100;
}

/** Inventory → Material kits. */
export function KitsPage() {
  const can = useCan();
  const toast = useToast();
  const qc = useQueryClient();
  const { data } = useKits();
  const [editing, setEditing] = useState<Kit | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => del(`/inv/kits/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inv-kits'] }); toast('ok', 'Kit deleted'); },
    onError: (e) => toast('err', e.message),
  });
  const manage = can('boq.manage');
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Material kits" subtitle="The usual material for a kind of job. Load a kit into a project's material list, scaled to its kW, then adjust."
        actions={manage && <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New kit</Button>} />
      {!data ? <Spinner /> : !data.length ? <Card className="p-10 text-center text-sm text-slate-500">No kits yet. Make one for each kind of job you do often, e.g. "On-grid rooftop, per kW".</Card> : (
        <div className="space-y-3">
          {data.map((k) => (
            <Card key={k.id} className={cx('p-4', !k.active && 'opacity-60')}>
              <div className="flex flex-wrap items-start gap-3">
                <Boxes className="mt-0.5 size-5 text-slate-400" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-medium">{k.name}{!k.active && <Badge>Off</Badge>}</div>
                  {k.notes && <div className="text-xs text-slate-500">{k.notes}</div>}
                  <ul className="mt-2 grid gap-x-6 gap-y-0.5 text-sm text-slate-700 sm:grid-cols-2">
                    {k.lines.map((l) => (
                      <li key={l.itemId}>{l.item?.name ?? 'Deleted item'} · <span className="tabular-nums">{qty(l.qty)}</span> {l.item?.unit}{l.perKw && <span className="text-slate-500"> per kW</span>}</li>
                    ))}
                  </ul>
                </div>
                {manage && <>
                  <Button variant="secondary" onClick={() => setEditing(k)}><Pencil className="size-4" /> Edit</Button>
                  <Button variant="secondary" aria-label={`Delete ${k.name}`} onClick={() => confirm(`Delete the kit "${k.name}"? Material lists already made are not changed.`) && remove.mutate(k.id)}><Trash2 className="size-4" /></Button>
                </>}
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && <KitModal kit={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

type Line = { itemId: string; qty: string; perKw: boolean };

function KitModal({ kit, onClose }: { kit: Kit | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useInvMeta();
  const [name, setName] = useState(kit?.name ?? '');
  const [notes, setNotes] = useState(kit?.notes ?? '');
  const [active, setActive] = useState(kit?.active ?? true);
  const [lines, setLines] = useState<Line[]>(kit?.lines.map((l) => ({ itemId: l.itemId, qty: String(l.qty), perKw: l.perKw })) ?? [{ itemId: '', qty: '', perKw: false }]);
  const set = (i: number, p: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), notes: notes.trim() || null, active, lines: lines.filter((l) => l.itemId).map((l) => ({ itemId: l.itemId, qty: Number(l.qty), perKw: l.perKw })) };
      return kit ? patch(`/inv/kits/${kit.id}`, body) : post('/inv/kits', body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inv-kits'] }); toast('ok', 'Kit saved'); onClose(); },
  });
  const bad = lines.some((l) => l.itemId && !(Number(l.qty) > 0));
  return (
    <Modal open wide title={kit ? `Edit ${kit.name}` : 'New kit'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={name.trim().length < 2 || bad || !lines.some((l) => l.itemId)} loading={save.isPending} onClick={() => save.mutate()}>Save kit</Button></>}>
      <div className="grid gap-4 sm:grid-cols-[2fr_3fr]">
        <Field label="Kit name"><Input autoFocus={!kit} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. On-grid rooftop" /></Field>
        <Field label="Notes (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="When to use it" /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In use</label>
      <p className="text-sm text-slate-500">Tick "per kW" for things that grow with the system size, e.g. 2 panels per kW. Counted items (Nos, Pcs, Sets) are rounded up when loaded.</p>
      <table className="w-full text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="pb-2 text-left font-medium">Item</th><th className="w-28 pb-2 text-left font-medium">Qty</th><th className="w-24 pb-2 text-left font-medium">Per kW</th><th className="w-10" /></tr></thead>
        <tbody>{lines.map((l, i) => {
          const it = meta?.items.find((x) => x.id === l.itemId);
          return (
            <tr key={i} className="border-t border-slate-100">
              <td className="py-2 pr-2"><Select aria-label="Item" value={l.itemId} onChange={(e) => set(i, { itemId: e.target.value })}><option value="">Pick an item</option>{meta?.items.map((x) => <option key={x.id} value={x.id} disabled={lines.some((y, j) => j !== i && y.itemId === x.id)}>{x.name} ({x.sku})</option>)}</Select></td>
              <td className="py-2 pr-2"><Input inputMode="decimal" aria-label="Quantity" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} placeholder={it?.unit} /></td>
              <td className="py-2 pr-2"><label className="flex items-center gap-1.5"><input type="checkbox" aria-label="Per kW" checked={l.perKw} onChange={(e) => set(i, { perKw: e.target.checked })} /> per kW</label></td>
              <td className="py-2 text-right"><button onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [{ itemId: '', qty: '', perKw: false }])} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" aria-label="Remove line"><Trash2 className="size-4" /></button></td>
            </tr>
          );
        })}</tbody>
      </table>
      <Button variant="secondary" onClick={() => setLines([...lines, { itemId: '', qty: '', perKw: false }])}><Plus className="size-4" /> Add item</Button>
      <ErrorText error={save.error} />
    </Modal>
  );
}
