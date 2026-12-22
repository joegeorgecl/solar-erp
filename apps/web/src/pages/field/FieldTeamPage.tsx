// Field & people → Field team: every field person (sales, technicians, project staff): who is on duty, where they were last seen, and their route for a day.
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CircleMarker, Polyline, Tooltip } from 'react-leaflet';
import { Download, RefreshCw } from 'lucide-react';
import { get } from '../../lib/api';
import { distLabel, FAR_M } from '../../lib/field';
import { MapView } from '../../components/Map';
import { Badge, Button, Card, cx, Input, PageHeader, Select, Spinner } from '../../components/ui';

type Status = 'NOT_STARTED' | 'ON_DUTY' | 'ON_VISIT' | 'DAY_ENDED';
interface LiveRow {
  user: { id: string; name: string; phone: string | null; role: string; regions: { id: string; name: string }[] };
  status: Status;
  inAt: string | null;
  outAt: string | null;
  late: boolean;
  last: { at: string; lat: number; lng: number } | null;
  km: number;
  visitsDone: number;
  visitsPlanned: number;
  currentVisit: string | null;
}
interface Route {
  date: string;
  km: number;
  points: { at: string; lat: number; lng: number; accuracy: number | null; kind: string }[];
  visits: { id: string; purpose: string; status: string; checkInAt: string; checkOutAt: string | null; checkInLat: number; checkInLng: number; checkInDistance: number | null; outcome: string | null; lead: { id: string; name: string; code: string } }[];
}

const STATUS: Record<Status, { label: string; color: 'green' | 'amber' | 'gray' | 'brand'; dot: string }> = {
  ON_VISIT: { label: 'On a visit', color: 'amber', dot: '#f59e0b' },
  ON_DUTY: { label: 'On duty', color: 'green', dot: '#10b981' },
  DAY_ENDED: { label: 'Day ended', color: 'brand', dot: '#6366f1' },
  NOT_STARTED: { label: 'Not started', color: 'gray', dot: '#94a3b8' },
};
const ORDER: Status[] = ['ON_VISIT', 'ON_DUTY', 'DAY_ENDED', 'NOT_STARTED'];

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
function ago(iso: string) {
  const m = Math.round((Date.now() - +new Date(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 24 * 60 ? `${Math.floor(m / 60)} h ago` : time(iso);
}
const todayKey = () => new Date().toLocaleDateString('en-CA');

export default function FieldTeamPage() {
  const live = useQuery({ queryKey: ['field-live'], queryFn: () => get<LiveRow[]>('/attendance/live'), refetchInterval: 60_000 });
  const [selected, setSelected] = useState<string | null>(null);
  const [date, setDate] = useState(todayKey());
  const [filter, setFilter] = useState<Status | 'ALL'>('ALL');
  const [region, setRegion] = useState('');
  const [role, setRole] = useState('');
  const [q, setQ] = useState('');
  const route = useQuery({
    queryKey: ['field-route', selected, date],
    queryFn: () => get<Route>(`/attendance/route?userId=${selected}&date=${date}`),
    enabled: !!selected,
  });

  if (live.isLoading || !live.data) return <Spinner />;
  const regions = [...new Map(live.data.flatMap((x) => x.user.regions).map((g) => [g.id, g])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const roles = [...new Set(live.data.flatMap((x) => x.user.role.split(', ').filter(Boolean)))].sort();
  const rows = live.data
    .filter((x) => (!region || x.user.regions.some((g) => g.id === region)) && (!role || x.user.role.split(', ').includes(role)) && (!q.trim() || x.user.name.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.user.name.localeCompare(b.user.name));
  const shown = rows.filter((r) => filter === 'ALL' || r.status === filter);
  const count = (s: Status) => rows.filter((r) => r.status === s).length;
  const sel = rows.find((r) => r.user.id === selected);

  const r = route.data;
  const path = (r?.points ?? []).filter((p) => (p.accuracy ?? 0) <= 100).map((p) => [p.lat, p.lng] as [number, number]);
  const mapPoints: [number, number][] = selected
    ? [...path, ...(r?.visits ?? []).map((v) => [v.checkInLat, v.checkInLng] as [number, number])]
    : shown.filter((x) => x.last).map((x) => [x.last!.lat, x.last!.lng]);

  return (
    <div>
      <PageHeader title="Field team" subtitle="Where your people are today. Updates every minute while they have the app open."
        actions={<>
          <Button variant="secondary" onClick={() => exportCsv(shown)}><Download className="size-4" /> Export</Button>
          <Button variant="secondary" onClick={() => live.refetch()} loading={live.isFetching}><RefreshCw className="size-4" /> Refresh</Button>
        </>} />

      <div className="mb-3 flex flex-wrap gap-2">
        <div className="w-56"><Input placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {regions.length > 0 && <div className="w-44"><Select value={region} onChange={(e) => setRegion(e.target.value)}><option value="">All regions</option>{regions.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></div>}
        {roles.length > 1 && <div className="w-44"><Select value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{roles.map((x) => <option key={x}>{x}</option>)}</Select></div>}
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <Chip on={filter === 'ALL'} onClick={() => setFilter('ALL')}>Everyone <span className="text-slate-400">{rows.length}</span></Chip>
        {ORDER.map((s) => (
          <Chip key={s} on={filter === s} onClick={() => setFilter(s)}>
            <span className="size-2 rounded-full" style={{ background: STATUS[s].dot }} /> {STATUS[s].label} <span className="text-slate-400">{count(s)}</span>
          </Chip>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="overflow-hidden xl:col-span-2">
          <ul className="divide-y divide-slate-100">
            {shown.map((x) => (
              <li key={x.user.id}>
                <button onClick={() => { setSelected(x.user.id === selected ? null : x.user.id); setDate(todayKey()); }}
                  className={cx('w-full px-4 py-3 text-left hover:bg-slate-50', x.user.id === selected && 'bg-brand-50')}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0"><span className="font-medium">{x.user.name}</span>{x.user.role && <span className="ml-2 text-xs text-slate-400">{x.user.role}</span>}</span>
                    <span className="flex items-center gap-1">{x.late && <Badge color="red">Late</Badge>}<Badge color={STATUS[x.status].color}>{STATUS[x.status].label}</Badge></span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {x.inAt ? `In ${time(x.inAt)}${x.outAt ? ` · out ${time(x.outAt)}` : ''}` : 'No start today'}
                    {x.inAt && ` · ${x.km} km`}
                    {x.visitsPlanned > 0 && ` · visits ${x.visitsDone}/${x.visitsPlanned}`}
                    {x.last && x.status !== 'NOT_STARTED' && ` · seen ${ago(x.last.at)}`}
                  </div>
                  {x.currentVisit && <div className="mt-0.5 text-xs text-amber-700">At {x.currentVisit}</div>}
                </button>
              </li>
            ))}
            {!shown.length && <li className="p-8 text-center text-sm text-slate-500">Nobody here.</li>}
          </ul>
        </Card>

        <div className="space-y-3 xl:col-span-3">
          {sel && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="font-medium">{sel.user.name}'s route</p>
              <div className="w-44"><Input type="date" max={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} /></div>
              {r && <span className="text-sm text-slate-600">{r.km} km by GPS · {r.points.length} points · {r.visits.length} visits</span>}
              <button className="ml-auto text-sm text-brand-600 hover:underline" onClick={() => setSelected(null)}>Show everyone</button>
            </div>
          )}
          <MapView points={mapPoints} className="h-[520px]">
            {!selected && shown.filter((x) => x.last).map((x) => (
              <CircleMarker key={x.user.id} center={[x.last!.lat, x.last!.lng]} radius={9}
                pathOptions={{ color: '#fff', weight: 2, fillColor: STATUS[x.status].dot, fillOpacity: 1 }}
                eventHandlers={{ click: () => setSelected(x.user.id) }}>
                <Tooltip direction="top" offset={[0, -8]}>{x.user.name} · {STATUS[x.status].label} · {ago(x.last!.at)}</Tooltip>
              </CircleMarker>
            ))}
            {selected && path.length > 1 && <Polyline positions={path} pathOptions={{ color: '#4f46e5', weight: 4, opacity: 0.8 }} />}
            {selected && path.length > 0 && (
              <CircleMarker center={path[0]} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#10b981', fillOpacity: 1 }}><Tooltip>Day start</Tooltip></CircleMarker>
            )}
            {selected && path.length > 1 && (
              <CircleMarker center={path[path.length - 1]} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#334155', fillOpacity: 1 }}><Tooltip>Latest</Tooltip></CircleMarker>
            )}
            {selected && r?.visits.map((v, i) => (
              <CircleMarker key={v.id} center={[v.checkInLat, v.checkInLng]} radius={10}
                pathOptions={{ color: '#fff', weight: 2, fillColor: v.checkInDistance != null && v.checkInDistance > FAR_M ? '#ef4444' : '#f59e0b', fillOpacity: 1 }}>
                <Tooltip direction="top" offset={[0, -8]}>{i + 1}. {v.lead.name} · {v.purpose} · {time(v.checkInAt)}{v.checkInDistance != null && v.checkInDistance > FAR_M ? ` · ${distLabel(v.checkInDistance)} from site` : ''}</Tooltip>
              </CircleMarker>
            ))}
          </MapView>
          {selected && r && r.visits.length > 0 && (
            <Card className="p-4">
              <h3 className="mb-2 text-sm font-semibold">Visits that day</h3>
              <ol className="space-y-1 text-sm">
                {r.visits.map((v, i) => (
                  <li key={v.id} className="flex flex-wrap gap-x-2">
                    <span className="text-slate-400">{i + 1}.</span>
                    <span className="tabular-nums">{time(v.checkInAt)}{v.checkOutAt && `–${time(v.checkOutAt)}`}</span>
                    <Link to={`/sales/leads/${v.lead.id}`} className="font-medium hover:text-brand-700">{v.lead.name}</Link>
                    <span className="text-slate-500">{v.purpose}{v.outcome && ` · ${v.outcome}`}</span>
                    {v.checkInDistance != null && v.checkInDistance > FAR_M && <Badge color="red">{distLabel(v.checkInDistance)} from site</Badge>}
                  </li>
                ))}
              </ol>
            </Card>
          )}
          {selected && r && !r.points.length && <p className="text-sm text-slate-500">No locations recorded on this day.</p>}
        </div>
      </div>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={cx('inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm', on ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50')}>
      {children}
    </button>
  );
}

/** Today's list as a CSV file that opens in Excel. */
function exportCsv(rows: LiveRow[]) {
  const head = ['Name', 'Role', 'Region', 'Status', 'Late', 'Day start', 'Day end', 'GPS km', 'Visits done', 'Visits planned', 'Last seen'];
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((x) => [
    x.user.name, x.user.role, x.user.regions.map((g) => g.name).join(', '), STATUS[x.status].label, x.late ? 'Yes' : '',
    x.inAt && time(x.inAt), x.outAt && time(x.outAt), x.km, x.visitsDone, x.visitsPlanned, x.last && new Date(x.last.at).toLocaleString('en-IN'),
  ].map(cell).join(','));
  const blob = new Blob(['\ufeff' + [head.map(cell).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `field-team-${todayKey()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
