import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Boxes, ClipboardCheck, IndianRupee, MapPin, PackagePlus, PackageSearch, Plus, ShoppingCart, Trash2, Truck } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, cx, fmtDate, useToast } from '../../components/ui';
import { ago } from '../../components/Notifications';
import { get, post } from '../../lib/api';
import { SerialBox, serialsOk, splitSerials } from '../../components/serials';
import { useCan } from '../../lib/auth';
import { downloadCsv, rupees, shortDate, todayKey } from '../../lib/ops';
import { MOVE, qty, useInvMeta, type Dispatch, type MoveType } from '../../lib/inv';

interface Dash {
  kpis: { items: number; below: number; stockValue: number; pendingPo: number; expected: number; overdue: number; packing: number; onRoad: number; toCheck: number };
  low: { id: string; sku: string; name: string; unit: string; onHand: number; free: number; min: number; reorderQty: number }[];
  lowTotal: number;
  moves: { id: string; type: MoveType; qty: number; createdAt: string; item: { name: string; unit: string }; warehouse: { name: string }; user: { name: string } | null; project: { id: string; code: string } | null }[];
}

export function InvDashboardPage() {
  const { data: meta } = useInvMeta();
  const [warehouseId, setWarehouseId] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['inv-dashboard', warehouseId], queryFn: () => get<Dash>(`/inv/dashboard${warehouseId ? `?warehouseId=${warehouseId}` : ''}`), refetchInterval: 120_000 });
  if (isLoading || !data) return <Spinner />;
  const k = data.kpis;
  const cards = [
    { label: 'Stock value', value: rupees(k.stockValue), icon: IndianRupee, to: '/inv/items', sub: `${k.items} active items` },
    { label: 'Below minimum', value: k.below, icon: AlertTriangle, to: '/inv/items?health=low', warn: k.below > 0 },
    { label: 'POs to approve', value: k.pendingPo, icon: ShoppingCart, to: '/inv/pos?status=PENDING_APPROVAL', warn: k.pendingPo > 0 },
    { label: 'Arriving today', value: k.expected, icon: Boxes, to: '/inv/pos?status=ORDERED', sub: k.overdue ? `${k.overdue} overdue` : undefined, warnSub: k.overdue > 0 },
    { label: 'To pack', value: k.packing, icon: PackageSearch, to: '/inv/dispatch' },
    { label: 'On the road', value: k.onRoad, icon: Truck, to: '/inv/dispatch?status=IN_TRANSIT' },
    { label: 'Returns to check', value: k.toCheck, icon: ClipboardCheck, to: '/inv/away', warn: k.toCheck > 0 },
  ];
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader title="Inventory" subtitle="Stock, purchase and dispatch at a glance."
        actions={meta && meta.warehouses.length > 1 && <div className="w-48"><Select aria-label="Warehouse" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">All warehouses</option>{meta.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></div>} />
      <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {cards.map((c) => (
          <Link key={c.label} to={c.to}>
            <Card className="h-full p-4 transition hover:border-brand-300">
              <div className="flex items-center gap-1.5 text-xs text-slate-500"><c.icon className="size-3.5" /> {c.label}</div>
              <div className={cx('mt-1 text-2xl font-semibold tabular-nums', c.warn && 'text-red-600')}>{c.value}</div>
              {c.sub && <div className={cx('text-xs', c.warnSub ? 'text-red-600' : 'text-slate-500')}>{c.sub}</div>}
            </Card>
          </Link>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">Below minimum</h2>{data.lowTotal > 0 && <Link to="/inv/demand" className="text-xs font-medium text-brand-700">Plan purchase →</Link>}</div>
          {data.low.length ? (
            <table className="w-full text-sm"><thead className="text-xs text-slate-500"><tr><th className="pb-2 text-left font-medium">Item</th><th className="pb-2 text-right font-medium">Free</th><th className="pb-2 text-right font-medium">Minimum</th></tr></thead>
              <tbody>{data.low.map((i) => <tr key={i.id} className="border-t border-slate-100"><td className="py-2"><Link to={`/inv/items/${i.id}`} className="hover:text-brand-700">{i.name}</Link></td><td className={cx('py-2 text-right tabular-nums', i.free <= 0 && 'font-medium text-red-600')}>{qty(i.free)} {i.unit}</td><td className="py-2 text-right tabular-nums text-slate-500">{qty(i.min)}</td></tr>)}</tbody></table>
          ) : <p className="text-sm text-slate-500">Every item is above its minimum.</p>}
          {data.lowTotal > data.low.length && <p className="mt-2 text-xs text-slate-500">and {data.lowTotal - data.low.length} more</p>}
        </Card>
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">Today's movements</h2><Link to="/inv/ledger" className="text-xs font-medium text-brand-700">Ledger →</Link></div>
          {data.moves.length ? (
            <ul className="divide-y divide-slate-100 text-sm">{data.moves.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2">
                <Badge color={MOVE[m.type].color}>{MOVE[m.type].label}</Badge>
                <span className="min-w-0 flex-1 truncate">{m.item.name}{m.project && <span className="text-slate-500"> · {m.project.code}</span>}</span>
                <span className={cx('tabular-nums', m.qty > 0 ? 'text-emerald-700' : 'text-red-600')}>{m.qty > 0 ? '+' : ''}{qty(m.qty)}</span>
                <span className="w-20 text-right text-xs text-slate-400">{ago(m.createdAt)}</span>
              </li>
            ))}</ul>
          ) : <p className="text-sm text-slate-500">No stock has moved today.</p>}
        </Card>
      </div>
    </div>
  );
}

interface DemandRow { id: string; sku: string; name: string; brand: string | null; category: string | null; unit: string; avgCost: number; reorderQty: number; forecast: number; fromQuotes: number; projects: number; free: number; onOrder: number; min: number; toBuy: number }
interface Demand { rows: DemandRow[]; projectsCounted: number; withDemand: number; toBuy: number }

/** What running projects still need, against free stock and open orders, and what to buy. */
export function DemandPage() {
  const nav = useNavigate();
  const can = useCan();
  const { data: meta } = useInvMeta();
  const [warehouseId, setWarehouseId] = useState('');
  const [category, setCategory] = useState('');
  const [onlyBuy, setOnlyBuy] = useState(true);
  const [pick, setPick] = useState<Record<string, number>>({});
  const qs = new URLSearchParams({ ...(warehouseId && { warehouseId }), ...(category && { category }) });
  const { data, isLoading } = useQuery({ queryKey: ['inv-demand', qs.toString()], queryFn: () => get<Demand>(`/inv/demand?${qs}`) });
  const rows = data?.rows.filter((r) => !onlyBuy || r.toBuy > 0) ?? [];
  const suggested = (r: DemandRow) => Math.max(r.toBuy, r.toBuy > 0 ? r.reorderQty : 0);
  const chosen = Object.entries(pick).filter(([, n]) => n > 0);
  const raise = () => nav(`/inv/pos/new?${new URLSearchParams({ items: chosen.map(([id, n]) => `${id}:${n}`).join(','), ...(warehouseId && { warehouseId }) })}`);
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Demand planning" subtitle="Need = material still owed to running projects (confirmed lists, or the accepted quote where there is no list yet). To buy = need + minimum − free − on order."
        actions={<>
          {rows.length > 0 && <Button variant="secondary" onClick={() => downloadCsv(`demand-${todayKey()}.csv`, ['Code', 'Item', 'Unit', 'Need', 'From quotes', 'Projects', 'Free', 'On order', 'Minimum', 'To buy'], rows.map((r) => [r.sku, r.name, r.unit, r.forecast, r.fromQuotes, r.projects, r.free, r.onOrder, r.min, r.toBuy]))}>Export</Button>}
          {can('po.create') && <Button disabled={!chosen.length} onClick={raise}><ShoppingCart className="size-4" /> Raise PO{chosen.length ? ` (${chosen.length})` : ''}</Button>}
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-48"><Select aria-label="Warehouse" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">All warehouses</option>{meta?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></div>
        <div className="w-44"><Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{meta && [...new Set([...meta.categories, ...meta.usedCategories])].map((c) => <option key={c}>{c}</option>)}</Select></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyBuy} onChange={(e) => setOnlyBuy(e.target.checked)} /> Only items to buy</label>
        {data && <span className="ml-auto text-sm text-slate-500">{data.projectsCounted} running projects · {data.withDemand} items needed · <span className="font-medium text-slate-800">{data.toBuy} to buy</span></span>}
      </div>
      {isLoading ? <Spinner /> : (
        <Table head={['', 'Item', 'Need', 'Free', 'On order', 'Minimum', 'To buy', 'Order qty']} empty={!rows.length}>
          {rows.map((r) => {
            const on = pick[r.id] !== undefined;
            return (
              <tr key={r.id} className={cx(on && 'bg-brand-50/50')}>
                <td className="px-4 py-3"><input type="checkbox" aria-label={`Order ${r.name}`} checked={on} onChange={(e) => { const p = { ...pick }; if (e.target.checked) p[r.id] = suggested(r) || 1; else delete p[r.id]; setPick(p); }} /></td>
                <td className="px-4 py-3"><Link to={`/inv/items/${r.id}`} className="font-medium hover:text-brand-700">{r.name}</Link><div className="text-xs text-slate-500">{r.sku}{r.projects > 0 && ` · ${r.projects} project${r.projects === 1 ? '' : 's'}`}{r.fromQuotes > 0 && ` · ${qty(r.fromQuotes)} from quotes`}</div></td>
                <td className="px-4 py-3 tabular-nums">{qty(r.forecast)} <span className="text-xs text-slate-400">{r.unit}</span></td>
                <td className="px-4 py-3 tabular-nums">{qty(r.free)}</td>
                <td className="px-4 py-3 tabular-nums">{qty(r.onOrder)}</td>
                <td className="px-4 py-3 tabular-nums text-slate-500">{qty(r.min)}</td>
                <td className={cx('px-4 py-3 font-semibold tabular-nums', r.toBuy > 0 && 'text-amber-700')}>{qty(r.toBuy)}</td>
                <td className="px-4 py-3"><div className="w-24"><Input type="number" min={0} aria-label={`${r.name} order quantity`} disabled={!on} value={on ? pick[r.id] : ''} placeholder={String(suggested(r))} onChange={(e) => setPick({ ...pick, [r.id]: Number(e.target.value) })} /></div></td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}

interface Away {
  toCheck: number;
  damaged: { id: string; damaged: number; item: { id: string; sku: string; name: string; unit: string; avgCost: number }; warehouse: { id: string; name: string } }[];
  onRoad: Dispatch[];
  atSites: { id: string; leftOnSite: number; projectId: string; item: { id: string; sku: string; name: string; unit: string; avgCost: number }; project: { id: string; code: string; name: string; city: string | null; status: string; completedAt: string | null } }[];
}
interface Return { id: string; qty: number; source: string; reason: string | null; status: string; usable: number | null; damaged: number | null; checkNote: string | null; createdAt: string; checkedAt: string | null; item: { id: string; sku: string; name: string; unit: string; serialTracked?: boolean }; warehouse: { name: string }; project: { id: string; code: string; name: string } | null; createdBy: { name: string } | null; checkedBy: { name: string } | null }

/** Stock that is not simply on a shelf: returns to check, damaged stock, on the road, left at sites. */
export function StockAwayPage() {
  const can = useCan();
  const [tab, setTab] = useState<'check' | 'damaged' | 'road' | 'sites' | 'checked' | 'short' | 'nopo'>('check');
  const [modal, setModal] = useState<{ kind: 'check'; r: Return } | { kind: 'scrap'; d: Away['damaged'][number] } | { kind: 'short'; s: Shortage } | 'log' | 'receive' | null>(null);
  const { data: noPo } = useQuery({ queryKey: ['inv-receipts'], queryFn: () => get<NoPoList>('/inv/receipts'), enabled: tab === 'nopo' });
  const { data: shortages } = useQuery({ queryKey: ['inv-shortages'], queryFn: () => get<Shortage[]>('/inv/shortages') });
  const { data, isLoading } = useQuery({ queryKey: ['inv-away'], queryFn: () => get<Away>('/inv/away') });
  const { data: returns } = useQuery({ queryKey: ['inv-returns', tab], queryFn: () => get<Return[]>(`/inv/returns${tab === 'checked' ? '?status=checked' : ''}`), enabled: tab === 'check' || tab === 'checked' });
  if (isLoading || !data) return <Spinner />;
  const tabs: [typeof tab, string, number?][] = [['check', 'Returns to check', data.toCheck], ['damaged', 'Damaged', data.damaged.length], ['road', 'On the road', data.onRoad.length], ['sites', 'Left at sites', data.atSites.length], ['short', 'Shortages to settle', shortages?.length], ['checked', 'Checked returns'], ['nopo', 'Received without a PO']];
  const val = (n: number, c: number) => rupees(n * c);
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Stock away" subtitle="Material that is not on the shelf: coming back, damaged, on its way to a site, or left over at one."
        actions={<>
          {can('po.receive') && <Button variant="secondary" onClick={() => setModal('receive')}><PackagePlus className="size-4" /> Receive without a PO</Button>}
          {can('stock.adjust', 'dispatch.manage') && <Button variant="secondary" onClick={() => setModal('log')}>Log a return</Button>}
        </>} />
      <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200">
        {tabs.map(([k, l, n]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
            {l}{!!n && <span className={cx('ml-1.5 rounded-full px-1.5 text-xs', k === 'check' || k === 'short' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600')}>{n}</span>}
          </button>
        ))}
      </div>

      {tab === 'nopo' && (
        <>
          <p className="mb-3 text-sm text-slate-500">Goods that came in with no purchase order: a vendor's free replacement, material the customer supplied, stock from another branch. They enter stock like any receipt.</p>
          <Table head={['Received', 'Number', 'From', 'Items', 'Warehouse', 'Value', 'By']} empty={!noPo?.receipts.length}>
            {noPo?.receipts.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-3">{shortDate(r.receivedOn, true)}</td>
                <td className="whitespace-nowrap px-4 py-3 font-medium">{r.code}{r.reference && <div className="text-xs font-normal text-slate-500">Ref {r.reference}</div>}</td>
                <td className="px-4 py-3">{r.vendor?.name ?? <span className="text-slate-500">No vendor</span>}<div className="text-xs text-slate-500">{r.source}</div></td>
                <td className="px-4 py-3">{r.lines.map((l) => <div key={l.item}>{qty(l.qty)} {l.unit} {l.item}</div>)}{r.note && <div className="text-xs text-slate-500">{r.note}</div>}</td>
                <td className="px-4 py-3">{r.warehouse.name}</td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums">{r.value ? rupees(r.value) : <span className="text-slate-400">No cost</span>}</td>
                <td className="px-4 py-3 text-slate-600">{r.user?.name ?? '—'}</td>
              </tr>
            ))}
          </Table>
        </>
      )}

      {(tab === 'check' || tab === 'checked') && (
        <Table head={tab === 'check' ? ['Came back', 'Item', 'Qty', 'From', 'Warehouse', ''] : ['Checked', 'Item', 'Qty', 'Usable', 'Damaged', 'By']} empty={!returns?.length}>
          {returns?.map((r) => (
            <tr key={r.id}>
              <td className="px-4 py-3 text-xs">{fmtDate(tab === 'check' ? r.createdAt : r.checkedAt)}</td>
              <td className="px-4 py-3"><Link to={`/inv/items/${r.item.id}`} className="font-medium hover:text-brand-700">{r.item.name}</Link>{(r.reason || r.checkNote) && <div className="text-xs text-slate-500">{tab === 'check' ? r.reason : r.checkNote}</div>}</td>
              <td className="px-4 py-3 tabular-nums">{qty(r.qty)} {r.item.unit}</td>
              {tab === 'check' ? <>
                <td className="px-4 py-3">{r.project ? <Link to={`/ops/projects/${r.project.id}?tab=materials`} className="hover:text-brand-700">{r.project.code}</Link> : r.source === 'staff' ? 'Staff' : 'Other'}<div className="text-xs text-slate-500">{r.createdBy?.name}</div></td>
                <td className="px-4 py-3">{r.warehouse.name}</td>
                <td className="px-4 py-3 text-right">{can('stock.adjust') && <Button variant="secondary" onClick={() => setModal({ kind: 'check', r })}>Check</Button>}</td>
              </> : <>
                <td className="px-4 py-3 tabular-nums text-emerald-700">{qty(r.usable ?? 0)}</td>
                <td className="px-4 py-3 tabular-nums text-red-600">{qty(r.damaged ?? 0)}</td>
                <td className="px-4 py-3">{r.checkedBy?.name}</td>
              </>}
            </tr>
          ))}
        </Table>
      )}
      {tab === 'damaged' && (
        <Table head={['Item', 'Warehouse', 'Damaged', 'Value', '']} empty={!data.damaged.length}>
          {data.damaged.map((d) => (
            <tr key={d.id}>
              <td className="px-4 py-3"><Link to={`/inv/items/${d.item.id}`} className="font-medium hover:text-brand-700">{d.item.name}</Link><div className="text-xs text-slate-500">{d.item.sku}</div></td>
              <td className="px-4 py-3">{d.warehouse.name}</td>
              <td className="px-4 py-3 tabular-nums">{qty(d.damaged)} {d.item.unit}</td>
              <td className="px-4 py-3 tabular-nums">{val(d.damaged, d.item.avgCost)}</td>
              <td className="px-4 py-3 text-right">{can('stock.adjust') && <Button variant="danger" onClick={() => setModal({ kind: 'scrap', d })}><Trash2 className="size-4" /> Write off</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {tab === 'road' && (
        <Table head={['Dispatch', 'Project', 'Left', 'How', 'Material']} empty={!data.onRoad.length}>
          {data.onRoad.map((d) => (
            <tr key={d.id}>
              <td className="px-4 py-3 font-medium">{d.number}</td>
              <td className="px-4 py-3">{d.project && <Link to={`/ops/projects/${d.project.id}?tab=materials`} className="hover:text-brand-700">{d.project.code} · {d.project.name}</Link>}<div className="flex items-center gap-1 text-xs text-slate-500"><MapPin className="size-3" /> {d.project?.city ?? '—'}</div></td>
              <td className="px-4 py-3 text-xs">{fmtDate(d.dispatchedAt)}</td>
              <td className="px-4 py-3 text-xs">{d.mode === 'courier' ? `${d.courier ?? 'Courier'} ${d.trackingNo ?? ''}` : [d.vehicle, d.driver].filter(Boolean).join(' · ') || d.mode}</td>
              <td className="px-4 py-3 text-xs">{d.lines.map((l) => `${qty(l.qty)} ${l.item.unit} ${l.item.name}`).join(', ')}</td>
            </tr>
          ))}
        </Table>
      )}
      {tab === 'sites' && (
        <Table head={['Project', 'Item', 'Left over', 'Value', 'Project status']} empty={!data.atSites.length}>
          {data.atSites.map((m) => (
            <tr key={m.id}>
              <td className="px-4 py-3"><Link to={`/ops/projects/${m.project.id}?tab=materials`} className="font-medium hover:text-brand-700">{m.project.code} · {m.project.name}</Link><div className="text-xs text-slate-500">{m.project.city ?? '—'}</div></td>
              <td className="px-4 py-3">{m.item.name}</td>
              <td className="px-4 py-3 tabular-nums">{qty(m.leftOnSite)} {m.item.unit}</td>
              <td className="px-4 py-3 tabular-nums">{val(m.leftOnSite, m.item.avgCost)}</td>
              <td className="px-4 py-3">{m.project.status === 'COMPLETED' ? <Badge color="amber">Completed {shortDate(m.project.completedAt)}: collect it</Badge> : <Badge>{m.project.status === 'ACTIVE' ? 'Running' : m.project.status.toLowerCase()}</Badge>}</td>
            </tr>
          ))}
        </Table>
      )}
      {tab === 'short' && (
        <Table head={['Dispatch', 'Project', 'Item', 'Short', 'What happened', '']} empty={!shortages?.length}>
          {shortages?.map((x) => (
            <tr key={x.id}>
              <td className="px-4 py-3"><span className="font-medium">{x.dispatch.number}</span><div className="text-xs text-slate-500">{x.dispatch.route ? `Route ${x.dispatch.route.number} · ` : ''}{shortDate(x.dispatch.deliveredAt)}</div></td>
              <td className="px-4 py-3"><Link to={`/ops/projects/${x.dispatch.project.id}?tab=materials`} className="hover:text-brand-700">{x.dispatch.project.code} · {x.dispatch.project.name}</Link></td>
              <td className="px-4 py-3">{x.item.name}</td>
              <td className="px-4 py-3 tabular-nums">{qty(x.shortQty)} {x.item.unit}</td>
              <td className="px-4 py-3 text-xs">{x.dispatch.dropResult === 'failed' ? <Badge color="red">Not delivered</Badge> : <Badge color="amber">Short</Badge>} {x.dispatch.dropNote}</td>
              <td className="px-4 py-3 text-right">{can('dispatch.manage') && <Button variant="secondary" onClick={() => setModal({ kind: 'short', s: x })}>Settle</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {typeof modal === 'object' && modal?.kind === 'short' && <ShortModal s={modal.s} onClose={() => setModal(null)} />}
      {typeof modal === 'object' && modal?.kind === 'check' && <CheckModal r={modal.r} onClose={() => setModal(null)} />}
      {typeof modal === 'object' && modal?.kind === 'scrap' && <ScrapModal d={modal.d} onClose={() => setModal(null)} />}
      {modal === 'log' && <LogReturnModal onClose={() => setModal(null)} />}
      {modal === 'receive' && <ReceiveNoPoModal onClose={() => setModal(null)} onDone={() => setTab('nopo')} />}
    </div>
  );
}

interface Shortage {
  id: string; qty: number; shortQty: number; item: { name: string; unit: string; sku: string };
  dispatch: { id: string; number: string; deliveredAt: string | null; dropResult: string | null; dropNote: string | null; route: { number: string } | null; project: { id: string; code: string; name: string; city: string | null } };
}

function ShortModal({ s, onClose }: { s: Shortage; onClose: () => void }) {
  const toast = useToast();
  const refresh = useAwayRefresh();
  const [outcome, setOutcome] = useState<'returned' | 'resent' | 'lost'>('returned');
  const [note, setNote] = useState('');
  const save = useMutation({ mutationFn: () => post(`/inv/dispatch-lines/${s.id}/short`, { outcome, note }), onSuccess: () => { refresh(); toast('ok', 'Settled'); onClose(); } });
  const hint = { returned: 'It comes back into "Returns to check" at the warehouse it left from.', resent: 'It reached the site on a later trip. Nothing changes in stock.', lost: 'Written off. The project still needs it, so it shows as not sent and can be dispatched again.' }[outcome];
  return (
    <Modal open title={`Settle: ${qty(s.shortQty)} ${s.item.unit} ${s.item.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={outcome === 'lost' ? 'danger' : 'primary'} loading={save.isPending} disabled={note.trim().length < 3} onClick={() => save.mutate()}>Save</Button></>}>
      <p className="text-sm text-slate-500">{s.dispatch.number} to {s.dispatch.project.code} {s.dispatch.project.name}{s.dispatch.dropNote ? ` · ${s.dispatch.dropNote}` : ''}</p>
      <Field label="What became of it"><Select value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}><option value="returned">Brought back to the warehouse</option><option value="resent">Sent again, reached the site</option><option value="lost">Lost on the way</option></Select></Field>
      <p className="text-sm text-slate-600">{hint}</p>
      <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Came back on the same truck" /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function useAwayRefresh() {
  const qc = useQueryClient();
  return () => ['inv-shortages', 'inv-away', 'inv-returns', 'inv-items', 'inv-item', 'inv-ledger', 'inv-dashboard', 'inv-cost'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

function CheckModal({ r, onClose }: { r: Return; onClose: () => void }) {
  const toast = useToast();
  const refresh = useAwayRefresh();
  const [usable, setUsable] = useState(String(r.qty));
  const [note, setNote] = useState('');
  const [bad, setBad] = useState('');
  const damaged = Math.round((r.qty - (Number(usable) || 0)) * 1000) / 1000;
  const tracked = !!r.item.serialTracked;
  const save = useMutation({ mutationFn: () => post(`/inv/returns/${r.id}/check`, { usable: Number(usable) || 0, damaged, note: note || undefined, ...(tracked && damaged > 0 && { damagedSerials: splitSerials(bad) }) }), onSuccess: () => { refresh(); toast('ok', 'Return checked'); onClose(); } });
  return (
    <Modal open title={`Check return: ${r.item.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={damaged < 0 || (tracked && damaged > 0 && !serialsOk(bad, damaged, true))} onClick={() => save.mutate()}>Save</Button></>}>
      <p className="text-sm text-slate-500">{qty(r.qty)} {r.item.unit} came back{r.project && ` from ${r.project.code}`}. Usable goes back on the shelf; the rest is kept as damaged until written off.</p>
      <div className="grid grid-cols-2 gap-4">
        <Field label={`Usable (${r.item.unit})`}><Input type="number" min={0} max={r.qty} value={usable} onChange={(e) => setUsable(e.target.value)} autoFocus /></Field>
        <Field label="Damaged"><Input value={damaged < 0 ? '—' : qty(damaged)} disabled /></Field>
      </div>
      {tracked && damaged > 0 && <Field label="Serial numbers of the damaged units"><SerialBox label="Damaged serial numbers" need={damaged} optional value={bad} onChange={setBad} /></Field>}
      <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function ScrapModal({ d, onClose }: { d: Away['damaged'][number]; onClose: () => void }) {
  const toast = useToast();
  const refresh = useAwayRefresh();
  const [n, setN] = useState(String(d.damaged));
  const [reason, setReason] = useState('');
  const save = useMutation({ mutationFn: () => post('/inv/scrap', { warehouseId: d.warehouse.id, itemId: d.item.id, qty: Number(n), reason }), onSuccess: () => { refresh(); toast('ok', 'Written off'); onClose(); } });
  return (
    <Modal open title={`Write off ${d.item.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={save.isPending} disabled={!(Number(n) > 0) || reason.trim().length < 3} onClick={() => save.mutate()}>Write off</Button></>}>
      <p className="text-sm text-slate-500">Removes damaged stock from the books at {d.warehouse.name}. This can't be undone.</p>
      <Field label={`Quantity (${d.item.unit})`}><Input type="number" min={0} max={d.damaged} value={n} onChange={(e) => setN(e.target.value)} /></Field>
      <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Cracked, cut pieces…" /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function LogReturnModal({ onClose }: { onClose: () => void }) {
  const { data: meta } = useInvMeta();
  const toast = useToast();
  const refresh = useAwayRefresh();
  const [f, setF] = useState({ warehouseId: '', itemId: '', qty: '', source: 'staff', reason: '' });
  const wh = f.warehouseId || meta?.warehouses.find((w) => w.isDefault)?.id || '';
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({ mutationFn: () => post('/inv/returns', { ...f, warehouseId: wh, qty: Number(f.qty), reason: f.reason || undefined }), onSuccess: () => { refresh(); toast('ok', 'Return logged; check it next'); onClose(); } });
  return (
    <Modal open title="Log a return" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.itemId || !(Number(f.qty) > 0)} onClick={() => save.mutate()}>Log</Button></>}>
      <p className="text-sm text-slate-500">For material coming back from staff or elsewhere. Returns from a project site are sent from the project's Materials tab.</p>
      <Field label="Item"><Select value={f.itemId} onChange={set('itemId')}><option value="">Pick an item</option>{meta?.items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}</Select></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Quantity"><Input type="number" min={0} value={f.qty} onChange={set('qty')} /></Field>
        <Field label="From"><Select value={f.source} onChange={set('source')}><option value="staff">Staff</option><option value="other">Other</option></Select></Field>
      </div>
      <Field label="Warehouse"><Select value={wh} onChange={set('warehouseId')}>{meta?.warehouses.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
      <Field label="Why"><Input value={f.reason} onChange={set('reason')} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

interface NoPoList {
  sources: string[];
  receipts: {
    id: string; code: string; source: string; reference: string | null; receivedOn: string; note: string | null; value: number;
    warehouse: { name: string }; vendor: { id: string; name: string } | null; user: { name: string } | null;
    lines: { item: string; unit: string; qty: number; unitCost: number | null }[];
  }[];
}

const NO_PO_SOURCES = ['Vendor replacement', 'Free sample', 'Customer supplied', 'From another branch', 'Bought without a PO', 'Other'];

/** Goods in with no purchase order behind them. */
function ReceiveNoPoModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useInvMeta();
  const open = meta?.warehouses.filter((w) => w.active) ?? [];
  const [f, setF] = useState({ warehouseId: '', vendorId: '', source: NO_PO_SOURCES[0], reference: '', receivedOn: todayKey(), note: '' });
  const [lines, setLines] = useState<{ itemId: string; qty: string; unitCost: string; serials: string }[]>([{ itemId: '', qty: '', unitCost: '', serials: '' }]);
  const warehouseId = f.warehouseId || open.find((w) => w.isDefault)?.id || open[0]?.id || '';
  const itemOf = (id: string) => meta?.items.find((i) => i.id === id);
  const setLine = (i: number, k: keyof (typeof lines)[number], v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const filled = lines.filter((l) => l.itemId && Number(l.qty) > 0);
  const serialsGood = filled.every((l) => !itemOf(l.itemId)?.serialTracked || serialsOk(l.serials, Number(l.qty)));
  const save = useMutation({
    mutationFn: () => post<{ code: string }>('/inv/receipts', {
      warehouseId, vendorId: f.vendorId || null, source: f.source, reference: f.reference.trim() || null, receivedOn: f.receivedOn, note: f.note.trim() || null,
      lines: filled.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), unitCost: l.unitCost === '' ? null : Number(l.unitCost), ...(itemOf(l.itemId)?.serialTracked && { serials: splitSerials(l.serials) }) })),
    }),
    onSuccess: (r) => {
      for (const k of ['inv-receipts', 'inv-items', 'inv-item', 'inv-dash', 'inv-meta']) qc.invalidateQueries({ queryKey: [k] });
      toast('ok', `${r.code} received into stock`);
      onDone();
      onClose();
    },
  });
  return (
    <Modal open wide title="Receive without a PO" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!warehouseId || !filled.length || !serialsGood} onClick={() => save.mutate()}>Receive into stock</Button></>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Why there is no PO"><Select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>{NO_PO_SOURCES.map((s) => <option key={s}>{s}</option>)}</Select></Field>
        <Field label="Vendor" hint="Leave empty for the customer's own goods"><Select value={f.vendorId} onChange={(e) => setF({ ...f, vendorId: e.target.value })}><option value="">No vendor</option>{meta?.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Field>
        <Field label="Into warehouse"><Select value={warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}>{open.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
        <Field label="Invoice / DC number"><Input value={f.reference} maxLength={80} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label="Received on"><Input type="date" max={todayKey()} value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></Field>
        <Field label="Note"><Input value={f.note} maxLength={500} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. replacement for damaged panel" /></Field>
      </div>
      <h3 className="mb-2 mt-5 text-sm font-semibold">What arrived</h3>
      <div className="space-y-3">
        {lines.map((l, i) => {
          const item = itemOf(l.itemId);
          return (
            <div key={i} className="rounded-lg border border-slate-200 p-3">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <Field label="Item"><Select value={l.itemId} onChange={(e) => setLine(i, 'itemId', e.target.value)}><option value="">Pick an item</option>{meta?.items.filter((x) => x.status !== 'DISCONTINUED').map((x) => <option key={x.id} value={x.id} disabled={lines.some((o, j) => j !== i && o.itemId === x.id)}>{x.name} · {x.sku}</option>)}</Select></Field>
                <Field label={`Qty${item ? ` (${item.unit})` : ''}`}><Input type="number" min={0} step={item?.serialTracked ? 1 : 'any'} value={l.qty} onChange={(e) => setLine(i, 'qty', e.target.value)} /></Field>
                <Field label="Cost / unit (₹)"><Input type="number" min={0} value={l.unitCost} onChange={(e) => setLine(i, 'unitCost', e.target.value)} placeholder="Free" /></Field>
                <button type="button" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [{ itemId: '', qty: '', unitCost: '', serials: '' }])} className="self-end rounded p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Remove line"><Trash2 className="size-4" /></button>
              </div>
              {item?.serialTracked && Number(l.qty) > 0 && <div className="mt-3"><Field label="Serial numbers"><SerialBox label={`${item.name} serial numbers`} need={Number(l.qty)} value={l.serials} onChange={(v) => setLine(i, 'serials', v)} /></Field></div>}
            </div>
          );
        })}
      </div>
      <Button variant="secondary" className="mt-3" onClick={() => setLines([...lines, { itemId: '', qty: '', unitCost: '', serials: '' }])}><Plus className="size-4" /> Add item</Button>
      <p className="mt-3 text-xs text-slate-500">Leave the cost empty for free goods (a replacement, the customer's own material): the item's average cost stays as it is.</p>
      <ErrorText error={save.error} />
    </Modal>
  );
}
