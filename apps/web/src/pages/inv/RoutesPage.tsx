import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, MapPin, Pencil, Plus, Truck, Unlock, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, cx, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { KERALA_DISTRICTS, shortDate, todayKey } from '../../lib/ops';
import { DISPATCH_STATUS, qty, type DispatchStatus } from '../../lib/inv';

type RouteStatus = 'DRAFT' | 'LOCKED' | 'DISPATCHING' | 'DONE' | 'CANCELLED';
const ROUTE_STATUS: Record<RouteStatus, { label: string; color: 'gray' | 'brand' | 'amber' | 'green' }> = {
  DRAFT: { label: 'Planning', color: 'gray' },
  LOCKED: { label: 'Locked', color: 'brand' },
  DISPATCHING: { label: 'On the road', color: 'amber' },
  DONE: { label: 'Done', color: 'green' },
  CANCELLED: { label: 'Cancelled', color: 'gray' },
};

interface Vehicle { id: string; number: string; kind: string | null; capacityKg: number | null; owned: boolean; active: boolean; _count?: { routes: number } }
interface Driver { id: string; name: string; phone: string | null; licenceNo: string | null; active: boolean; _count?: { routes: number } }
interface Stop {
  id: string; number: string; status: DispatchStatus; scheduledOn: string | null; dropResult: string | null;
  project: { id: string; code: string; name: string; city: string | null; district: string | null; address: string | null; phone: string };
  lines: { id: string; qty: number; shortQty: number | null; item: { name: string; unit: string } }[];
}
interface Route {
  id: string; number: string; date: string; district: string | null; status: RouteStatus; note: string | null;
  region: { id: string; name: string } | null; vehicle: Vehicle | null; driver: Driver | null;
  dispatches: Stop[]; stops: number; delivered: number; onRoad: number; packing: number;
}

function useRouteRefresh() {
  const qc = useQueryClient();
  return () => ['inv-routes', 'inv-fleet', 'inv-dispatches'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

/** Delivery routes: which vehicle and driver take which dispatches on which day. */
export default function RoutesPage() {
  const can = useCan();
  const [tab, setTab] = useState<'open' | 'all' | 'fleet'>('open');
  const [creating, setCreating] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['inv-routes', tab], queryFn: () => get<{ items: Route[]; unrouted: Stop[] }>(`/inv/routes?status=${tab === 'all' ? 'all' : 'open'}`), enabled: tab !== 'fleet' });
  const manage = can('delivery.manage');
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Delivery routes" subtitle="Group dispatches into one vehicle's trip for the day: plan, lock, send out, record each drop."
        actions={manage && tab !== 'fleet' && <Button onClick={() => setCreating(true)}><Plus className="size-4" /> New route</Button>} />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {([['open', 'Current routes'], ['all', 'All routes'], ['fleet', 'Vehicles & drivers']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
        ))}
      </div>
      {tab === 'fleet' ? <Fleet /> : isLoading || !data ? <Spinner /> : (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            {data.items.map((r) => <RouteCard key={r.id} r={r} unrouted={data.unrouted} manage={manage} />)}
            {!data.items.length && <Card className="p-6 text-sm text-slate-500">No routes{tab === 'open' ? ' planned' : ''}.</Card>}
          </div>
          <Card className="h-fit">
            <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold">Waiting for a route <span className="font-normal text-slate-500">({data.unrouted.length})</span></h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {data.unrouted.map((d) => (
                <li key={d.id} className="px-4 py-2.5">
                  <div className="font-medium">{d.number} · {d.project.code}</div>
                  <div className="text-xs text-slate-500">{d.project.name} · {d.project.district ?? d.project.city ?? '—'}{d.scheduledOn && ` · planned ${shortDate(d.scheduledOn)}`}</div>
                </li>
              ))}
              {!data.unrouted.length && <li className="px-4 py-4 text-slate-500">Every vehicle dispatch is on a route.</li>}
            </ul>
            <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">Courier and pickup dispatches don't need a route.</p>
          </Card>
        </div>
      )}
      {creating && <RouteModal r={null} onClose={() => setCreating(false)} />}
    </div>
  );
}

function RouteCard({ r, unrouted, manage }: { r: Route; unrouted: Stop[]; manage: boolean }) {
  const toast = useToast();
  const refresh = useRouteRefresh();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState('');
  const st = ROUTE_STATUS[r.status];
  const stops = useMutation({ mutationFn: (b: { add?: string[]; remove?: string[] }) => post(`/inv/routes/${r.id}/stops`, b), onSuccess: () => { setAdding(''); refresh(); }, onError: (e) => toast('err', e.message) });
  const move = useMutation({ mutationFn: (to: RouteStatus) => post(`/inv/routes/${r.id}/status`, { to }), onSuccess: () => { refresh(); toast('ok', 'Route updated'); }, onError: (e) => toast('err', e.message) });
  const nearby = unrouted.filter((d) => !r.district || d.project.district === r.district);
  const others = unrouted.filter((d) => !nearby.includes(d));
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
        <div>
          <div className="flex items-center gap-2"><h3 className="font-semibold">{r.number}</h3><Badge color={st.color}>{st.label}</Badge></div>
          <div className="mt-0.5 text-sm text-slate-600">{shortDate(r.date, true)}{r.district && ` · ${r.district}`}{r.region && ` · ${r.region.name}`}</div>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500"><Truck className="size-3.5" />{r.vehicle ? `${r.vehicle.number}${r.vehicle.kind ? ` (${r.vehicle.kind})` : ''}` : 'No vehicle'} · {r.driver ? `${r.driver.name}${r.driver.phone ? `, ${r.driver.phone}` : ''}` : 'no driver'}</div>
        </div>
        {manage && (
          <div className="flex flex-wrap gap-2">
            {(r.status === 'DRAFT' || r.status === 'LOCKED') && <Button variant="secondary" onClick={() => setEditing(true)}><Pencil className="size-4" /> Edit</Button>}
            {r.status === 'DRAFT' && <Button loading={move.isPending} onClick={() => move.mutate('LOCKED')}><Lock className="size-4" /> Lock</Button>}
            {r.status === 'LOCKED' && <Button variant="secondary" loading={move.isPending} onClick={() => move.mutate('DRAFT')}><Unlock className="size-4" /> Unlock</Button>}
            {r.status === 'LOCKED' && <Button loading={move.isPending} onClick={() => move.mutate('DISPATCHING')}><Truck className="size-4" /> On the road</Button>}
            {r.status === 'DISPATCHING' && <Button loading={move.isPending} onClick={() => move.mutate('DONE')}>Finish route</Button>}
            {(r.status === 'DRAFT' || r.status === 'LOCKED') && <Button variant="ghost" onClick={() => confirm(`Cancel ${r.number}? Its dispatches go back to waiting for a route.`) && move.mutate('CANCELLED')}>Cancel</Button>}
          </div>
        )}
      </div>
      {r.note && <p className="px-5 pb-3 text-sm text-slate-600">{r.note}</p>}
      <ol className="divide-y divide-slate-100 border-t border-slate-100">
        {r.dispatches.map((d, i) => {
          const ds = DISPATCH_STATUS[d.status];
          const short = d.lines.filter((l) => l.shortQty);
          return (
            <li key={d.id} className="flex flex-wrap items-start gap-3 px-5 py-3 text-sm">
              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-medium text-slate-600">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div><Link to={`/ops/projects/${d.project.id}?tab=materials`} className="font-medium hover:text-brand-700">{d.project.code} · {d.project.name}</Link> <span className="text-slate-500">({d.number})</span></div>
                <div className="flex items-center gap-1 text-xs text-slate-500"><MapPin className="size-3" />{[d.project.address, d.project.city ?? d.project.district].filter(Boolean).join(', ') || '—'} · {d.project.phone}</div>
                <div className="text-xs text-slate-500">{d.lines.map((l) => `${qty(l.qty)} ${l.item.unit} ${l.item.name}`).join(', ')}</div>
                {short.length > 0 && <div className="text-xs text-amber-700">Short: {short.map((l) => `${qty(l.shortQty!)} ${l.item.unit} ${l.item.name}`).join(', ')}</div>}
              </div>
              <Badge color={d.dropResult === 'failed' ? 'red' : d.dropResult === 'partial' ? 'amber' : ds.color}>{d.dropResult === 'failed' ? 'Not delivered' : d.dropResult === 'partial' ? 'Delivered short' : ds.label}</Badge>
              {manage && r.status === 'DRAFT' && <button aria-label={`Take ${d.number} off`} onClick={() => stops.mutate({ remove: [d.id] })} className="rounded p-1 text-slate-400 hover:text-red-600"><X className="size-4" /></button>}
            </li>
          );
        })}
        {!r.dispatches.length && <li className="px-5 py-4 text-sm text-slate-500">No stops yet.</li>}
      </ol>
      {manage && r.status === 'DRAFT' && unrouted.length > 0 && (
        <div className="flex gap-2 border-t border-slate-100 px-5 py-3">
          <Select aria-label="Add a dispatch" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Add a dispatch…</option>
            {nearby.length > 0 && <optgroup label={r.district ? `In ${r.district}` : 'Waiting'}>{nearby.map((d) => <option key={d.id} value={d.id}>{d.number} · {d.project.code} {d.project.name}</option>)}</optgroup>}
            {others.length > 0 && <optgroup label="Elsewhere">{others.map((d) => <option key={d.id} value={d.id}>{d.number} · {d.project.code} {d.project.name} ({d.project.district ?? d.project.city ?? '—'})</option>)}</optgroup>}
          </Select>
          <Button variant="secondary" disabled={!adding} loading={stops.isPending} onClick={() => stops.mutate({ add: [adding] })}><Plus className="size-4" /> Add</Button>
        </div>
      )}
      {r.status === 'LOCKED' && <p className="border-t border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-500">Send each dispatch out from <Link to="/inv/dispatch" className="underline">Dispatch</Link> (serial numbers are checked there), then mark the route on the road. Record each drop on the dispatch when it is done.</p>}
      {editing && <RouteModal r={r} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function RouteModal({ r, onClose }: { r: Route | null; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRouteRefresh();
  const { data: fleet } = useQuery({ queryKey: ['inv-fleet'], queryFn: () => get<{ vehicles: Vehicle[]; drivers: Driver[] }>('/inv/fleet') });
  const [f, setF] = useState({ date: r?.date.slice(0, 10) ?? todayKey(), district: r?.district ?? '', vehicleId: r?.vehicle?.id ?? '', driverId: r?.driver?.id ?? '', note: r?.note ?? '' });
  const save = useMutation({
    mutationFn: () => {
      const b = { date: f.date, district: f.district || null, vehicleId: f.vehicleId || null, driverId: f.driverId || null, note: f.note || null };
      return r ? patch(`/inv/routes/${r.id}`, b) : post('/inv/routes', b);
    },
    onSuccess: () => { refresh(); toast('ok', 'Route saved'); onClose(); },
  });
  return (
    <Modal open title={r ? `Edit ${r.number}` : 'New delivery route'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.date} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Date"><Input type="date" value={f.date} disabled={!!r && r.status !== 'DRAFT'} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Area (district)"><Input list="route-districts" value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} /></Field>
        <Field label="Vehicle"><Select value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })}><option value="">Not picked</option>{fleet?.vehicles.filter((v) => v.active || v.id === f.vehicleId).map((v) => <option key={v.id} value={v.id}>{v.number}{v.kind ? ` · ${v.kind}` : ''}{v.owned ? '' : ' (hired)'}</option>)}</Select></Field>
        <Field label="Driver"><Select value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })}><option value="">Not picked</option>{fleet?.drivers.filter((d) => d.active || d.id === f.driverId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
      </div>
      <datalist id="route-districts">{KERALA_DISTRICTS.map((d) => <option key={d} value={d} />)}</datalist>
      <Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Load structure first, panels on top" /></Field>
      {fleet && !fleet.vehicles.length && <p className="text-sm text-amber-700">Add your vehicles and drivers under "Vehicles & drivers" first.</p>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

function Fleet() {
  const can = useCan();
  const { data, isLoading } = useQuery({ queryKey: ['inv-fleet'], queryFn: () => get<{ vehicles: Vehicle[]; drivers: Driver[] }>('/inv/fleet') });
  const [vehicle, setVehicle] = useState<Vehicle | 'new' | null>(null);
  const [driver, setDriver] = useState<Driver | 'new' | null>(null);
  if (isLoading || !data) return <Spinner />;
  const manage = can('delivery.manage');
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">Vehicles</h2>{manage && <Button variant="secondary" onClick={() => setVehicle('new')}><Plus className="size-4" /> Add vehicle</Button>}</div>
        <Table head={['Number', 'Type', 'Capacity', 'Routes', '']} empty={!data.vehicles.length}>
          {data.vehicles.map((v) => (
            <tr key={v.id} className={cx(!v.active && 'text-slate-400')}>
              <td className="px-4 py-3 font-mono text-xs">{v.number}{!v.owned && <span className="ml-2"><Badge>Hired</Badge></span>}{!v.active && <span className="ml-2"><Badge>Off</Badge></span>}</td>
              <td className="px-4 py-3">{v.kind ?? '—'}</td>
              <td className="px-4 py-3 tabular-nums">{v.capacityKg ? `${v.capacityKg.toLocaleString('en-IN')} kg` : '—'}</td>
              <td className="px-4 py-3 tabular-nums">{v._count?.routes ?? 0}</td>
              <td className="px-4 py-3 text-right">{manage && <button onClick={() => setVehicle(v)} aria-label={`Edit ${v.number}`} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Pencil className="size-4" /></button>}</td>
            </tr>
          ))}
        </Table>
      </div>
      <div>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">Drivers</h2>{manage && <Button variant="secondary" onClick={() => setDriver('new')}><Plus className="size-4" /> Add driver</Button>}</div>
        <Table head={['Name', 'Phone', 'Licence', 'Routes', '']} empty={!data.drivers.length}>
          {data.drivers.map((d) => (
            <tr key={d.id} className={cx(!d.active && 'text-slate-400')}>
              <td className="px-4 py-3 font-medium">{d.name}{!d.active && <span className="ml-2"><Badge>Off</Badge></span>}</td>
              <td className="px-4 py-3">{d.phone ?? '—'}</td>
              <td className="px-4 py-3 font-mono text-xs">{d.licenceNo ?? '—'}</td>
              <td className="px-4 py-3 tabular-nums">{d._count?.routes ?? 0}</td>
              <td className="px-4 py-3 text-right">{manage && <button onClick={() => setDriver(d)} aria-label={`Edit ${d.name}`} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Pencil className="size-4" /></button>}</td>
            </tr>
          ))}
        </Table>
      </div>
      {vehicle && <VehicleModal v={vehicle === 'new' ? null : vehicle} onClose={() => setVehicle(null)} />}
      {driver && <DriverModal d={driver === 'new' ? null : driver} onClose={() => setDriver(null)} />}
    </div>
  );
}

function VehicleModal({ v, onClose }: { v: Vehicle | null; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRouteRefresh();
  const [f, setF] = useState({ number: v?.number ?? '', kind: v?.kind ?? '', capacityKg: v?.capacityKg != null ? String(v.capacityKg) : '', owned: v?.owned ?? true, active: v?.active ?? true });
  const save = useMutation({
    mutationFn: () => { const b = { ...f, kind: f.kind || null, capacityKg: f.capacityKg ? Number(f.capacityKg) : null }; return v ? patch(`/inv/vehicles/${v.id}`, b) : post('/inv/vehicles', b); },
    onSuccess: () => { refresh(); toast('ok', 'Vehicle saved'); onClose(); },
  });
  return (
    <Modal open title={v ? `Edit ${v.number}` : 'New vehicle'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={f.number.trim().length < 2} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Registration number"><Input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} placeholder="KL 07 AB 1234" autoFocus /></Field>
        <Field label="Type"><Input list="vehicle-kinds" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} /></Field>
        <Field label="Carries up to (kg)"><Input type="number" min={0} value={f.capacityKg} onChange={(e) => setF({ ...f, capacityKg: e.target.value })} /></Field>
      </div>
      <datalist id="vehicle-kinds">{['Pickup', 'Mini truck', 'Truck', 'Van', 'Auto rickshaw'].map((k) => <option key={k} value={k} />)}</datalist>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!f.owned} onChange={(e) => setF({ ...f, owned: !e.target.checked })} /> Hired (not our own)</label>
      {v && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In use</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

function DriverModal({ d, onClose }: { d: Driver | null; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRouteRefresh();
  const [f, setF] = useState({ name: d?.name ?? '', phone: d?.phone ?? '', licenceNo: d?.licenceNo ?? '', active: d?.active ?? true });
  const save = useMutation({
    mutationFn: () => { const b = { ...f, phone: f.phone || null, licenceNo: f.licenceNo || null }; return d ? patch(`/inv/drivers/${d.id}`, b) : post('/inv/drivers', b); },
    onSuccess: () => { refresh(); toast('ok', 'Driver saved'); onClose(); },
  });
  return (
    <Modal open title={d ? `Edit ${d.name}` : 'New driver'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Licence number"><Input value={f.licenceNo} onChange={(e) => setF({ ...f, licenceNo: e.target.value })} /></Field>
      </div>
      {d && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Available</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}
