// Attendance: the register (who came, when, how far they travelled) and its settings.
import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Circle, CircleMarker } from 'react-leaflet';
import { Crosshair, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { del, get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { getPosition, type AttendanceDay, type WorkLocation } from '../../lib/field';
import { MapEvents, MapView } from '../../components/Map';
import { Badge, Button, Card, cx, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, useToast } from '../../components/ui';

interface Report {
  from: string;
  to: string;
  users: { id: string; name: string; email: string; createdAt: string }[];
  days: (AttendanceDay & { hours: number | null; odometerKm: number | null; location: { name: string } | null })[];
  visits: Record<string, number>;
}

const key = (d: Date) => d.toLocaleDateString('en-CA');
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—');
const dayLabel = (k: string) => new Date(`${k}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

export default function AttendancePage() {
  const can = useCan();
  const [tab, setTab] = useState<'register' | 'settings'>(can('attendance.view_team', 'attendance.view_all') ? 'register' : 'settings');
  return (
    <div>
      <PageHeader title="Attendance" subtitle="Day start and end with location, for office and field staff." />
      <div className="mb-5 flex gap-1 border-b border-slate-200">
        {can('attendance.view_team', 'attendance.view_all') && <TabBtn on={tab === 'register'} onClick={() => setTab('register')}>Register</TabBtn>}
        <TabBtn on={tab === 'settings'} onClick={() => setTab('settings')}>Work locations & rules</TabBtn>
      </div>
      {tab === 'register' ? <Register /> : <Settings />}
    </div>
  );
}

function TabBtn({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', on ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{children}</button>;
}

function Register() {
  const now = new Date();
  const [from, setFrom] = useState(key(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(key(now));
  const [person, setPerson] = useState('');
  const q = useQuery({
    queryKey: ['attendance-report', from, to, person],
    queryFn: () => get<Report>(`/attendance/report?from=${from}&to=${to}${person ? `&userId=${person}` : ''}`),
    enabled: !!from && !!to && from <= to,
  });

  // Absent = working days (Mon–Sat) with no start, from the day the person joined up to yesterday.
  // Today isn't counted until it's over.
  const absent = (joined: string, present: string[]) => {
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    const end = [to, key(yesterday)].sort()[0];
    const start = [from, key(new Date(joined))].sort()[1];
    let n = 0;
    for (let d = new Date(`${start}T00:00:00`); key(d) <= end; d.setDate(d.getDate() + 1)) if (d.getDay() !== 0 && !present.includes(key(d))) n++;
    return n;
  };

  const summary = useMemo(() => {
    if (!q.data) return [];
    return q.data.users.map((u) => {
      const days = q.data.days.filter((d) => d.userId === u.id);
      const hours = days.map((d) => d.hours).filter((h): h is number => h != null);
      return {
        u,
        present: days.length,
        absent: absent(u.createdAt, days.map((d) => d.date)),
        late: days.filter((d) => d.late).length,
        avgHours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
        odoKm: days.reduce((a, d) => a + (d.odometerKm ?? 0), 0),
        gpsKm: Math.round(days.reduce((a, d) => a + (d.routeKm ?? 0), 0) * 10) / 10,
        visits: q.data.visits[u.id] ?? 0,
      };
    });
  }, [q.data]);

  function exportCsv() {
    if (!q.data) return;
    const name = (id: string) => q.data!.users.find((u) => u.id === id)?.name ?? '';
    const rows = [['Date', 'Name', 'Email', 'In', 'Out', 'Hours', 'Started at', 'Late', 'Odometer start', 'Odometer end', 'Odometer km', 'GPS km']];
    for (const d of q.data.days) {
      const u = q.data.users.find((x) => x.id === d.userId);
      rows.push([d.date, name(d.userId), u?.email ?? '', time(d.inAt), time(d.outAt), d.hours?.toString() ?? '', d.location?.name ?? 'Field', d.late ? 'Yes' : '', d.startOdometer?.toString() ?? '', d.endOdometer?.toString() ?? '', d.odometerKm?.toString() ?? '', d.routeKm?.toString() ?? '']);
    }
    const csv = rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
    a.download = `attendance-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-44"><Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field></div>
        <div className="w-44"><Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>
        <div className="w-52">
          <Field label="Person">
            <Select value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">Everyone</option>
              {(q.data?.users ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
        </div>
        <Button variant="secondary" className="ml-auto" disabled={!q.data?.days.length} onClick={exportCsv}><Download className="size-4" /> Export for Excel</Button>
      </div>
      <ErrorText error={q.error} />
      {q.isLoading ? <Spinner /> : q.data && (
        <>
          <Table head={['Person', 'Present', 'Absent', 'Late', 'Avg hours', 'Odometer km', 'GPS km', 'Visits done']} empty={!summary.length}>
            {summary.map((s) => (
              <tr key={s.u.id}>
                <td className="px-4 py-3 font-medium">{s.u.name}</td>
                <td className="px-4 py-3 tabular-nums">{s.present}</td>
                <td className="px-4 py-3 tabular-nums">{s.absent || '—'}</td>
                <td className="px-4 py-3 tabular-nums">{s.late || '—'}</td>
                <td className="px-4 py-3 tabular-nums">{s.avgHours ?? '—'}</td>
                <td className="px-4 py-3 tabular-nums">{s.odoKm || '—'}</td>
                <td className="px-4 py-3 tabular-nums">{s.gpsKm || '—'}</td>
                <td className="px-4 py-3 tabular-nums">{s.visits || '—'}</td>
              </tr>
            ))}
          </Table>
          <p className="-mt-4 text-xs text-slate-500">Absent counts Monday to Saturday, from when the person was added, up to yesterday. Holidays and leave come with the HR module.</p>

          <div>
            <h2 className="mb-3 font-semibold">Day by day</h2>
            <Table head={['Date', 'Person', 'In', 'Out', 'Hours', 'Started at', 'Odometer', 'GPS km']} empty={!q.data.days.length}>
              {[...q.data.days].reverse().map((d) => (
                <tr key={d.id}>
                  <td className="whitespace-nowrap px-4 py-2.5">{dayLabel(d.date)}</td>
                  <td className="px-4 py-2.5">{q.data!.users.find((u) => u.id === d.userId)?.name}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{time(d.inAt)} {d.late && <Badge color="amber">Late</Badge>}</td>
                  <td className="px-4 py-2.5 tabular-nums">{d.outAt ? time(d.outAt) : <span className="text-slate-400">not ended</span>}</td>
                  <td className="px-4 py-2.5 tabular-nums">{d.hours ?? '—'}</td>
                  <td className="px-4 py-2.5">{d.location?.name ?? <span className="text-slate-600">Field{d.inDistance != null && ` (${d.inDistance >= 1000 ? `${(d.inDistance / 1000).toFixed(1)} km` : `${d.inDistance} m`} from office)`}</span>}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{d.startOdometer != null ? `${d.startOdometer} → ${d.endOdometer ?? '…'}${d.odometerKm != null ? ` (${d.odometerKm} km)` : ''}` : '—'}</td>
                  <td className="px-4 py-2.5 tabular-nums">{d.routeKm ?? '—'}</td>
                </tr>
              ))}
            </Table>
          </div>
        </>
      )}
    </div>
  );
}

function Settings() {
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const edit = can('attendance.settings');
  const locs = useQuery({ queryKey: ['work-locations'], queryFn: () => get<WorkLocation[]>('/attendance/locations') });
  const settings = useQuery({ queryKey: ['attendance-settings'], queryFn: () => get<{ lateAfter: string | null }>('/attendance/settings') });
  const [late, setLate] = useState<string | null>(null);
  const [editing, setEditing] = useState<WorkLocation | 'new' | null>(null);

  const saveLate = useMutation({
    mutationFn: () => patch('/attendance/settings', { lateAfter: (late ?? settings.data?.lateAfter) || null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['attendance-settings'] }); setLate(null); toast('ok', 'Saved'); },
  });
  const remove = useMutation({
    mutationFn: (l: WorkLocation) => del(`/attendance/locations/${l.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-locations'] }); toast('ok', 'Location removed'); },
  });

  if (!locs.data || !settings.data) return <Spinner />;
  return (
    <div className="space-y-6">
      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold">Work locations</h2>
            <p className="text-sm text-slate-500">Office staff can only start their day inside one of these circles. Field staff can start anywhere. With no locations, anyone can start anywhere.</p>
          </div>
          {edit && <Button onClick={() => setEditing('new')}><Plus className="size-4" /> Add location</Button>}
        </div>
        {locs.data.length > 0 && (
          <div className="grid gap-4 lg:grid-cols-2">
            <ul className="divide-y divide-slate-100">
              {locs.data.map((l) => (
                <li key={l.id} className={cx('flex items-center gap-3 py-3', !l.active && 'opacity-60')}>
                  <div className="flex-1">
                    <div className="font-medium">{l.name} {!l.active && <Badge>off</Badge>}</div>
                    <div className="text-xs text-slate-500">{l.lat.toFixed(5)}, {l.lng.toFixed(5)} · within {l.radius} m</div>
                  </div>
                  {edit && <>
                    <Button variant="ghost" title="Edit" onClick={() => setEditing(l)}><Pencil className="size-4" /></Button>
                    <Button variant="ghost" title="Remove" onClick={() => confirm(`Remove ${l.name}? Past attendance keeps its records.`) && remove.mutate(l)}><Trash2 className="size-4" /></Button>
                  </>}
                </li>
              ))}
            </ul>
            <MapView points={locs.data.map((l) => [l.lat, l.lng])} className="h-64">
              {locs.data.map((l) => <Circle key={l.id} center={[l.lat, l.lng]} radius={l.radius} pathOptions={{ color: '#4f46e5', weight: 2, fillOpacity: 0.15 }} />)}
            </MapView>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="font-semibold">Late mark</h2>
        <p className="mb-3 text-sm text-slate-500">A day started after this time is marked late. Leave empty to turn off.</p>
        <div className="flex items-end gap-3">
          <div className="w-40"><Input type="time" disabled={!edit} value={late ?? settings.data.lateAfter ?? ''} onChange={(e) => setLate(e.target.value)} /></div>
          {edit && <Button disabled={late === null} loading={saveLate.isPending} onClick={() => saveLate.mutate()}>Save</Button>}
        </div>
        <ErrorText error={saveLate.error} />
      </Card>

      <p className="text-sm text-slate-500">Who counts as field staff is set per role (permission “Start the day away from a work location”), under Settings → Roles.</p>

      {editing && <LocationModal loc={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function LocationModal({ loc, onClose }: { loc: WorkLocation | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ name: loc?.name ?? '', lat: loc?.lat ?? null as number | null, lng: loc?.lng ?? null as number | null, radius: loc?.radius ?? 200, active: loc?.active ?? true });
  const [locating, setLocating] = useState(false);
  const [gpsErr, setGpsErr] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const body = { name: form.name, lat: form.lat, lng: form.lng, radius: Number(form.radius), active: form.active };
      return loc ? patch(`/attendance/locations/${loc.id}`, body) : post('/attendance/locations', body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-locations'] }); toast('ok', 'Location saved'); onClose(); },
  });
  const here = async () => {
    setLocating(true); setGpsErr('');
    try { const p = await getPosition(); setForm((f) => ({ ...f, lat: p.lat, lng: p.lng })); } catch (e) { setGpsErr((e as Error).message); } finally { setLocating(false); }
  };
  const pick = useCallback((lat: number, lng: number) => setForm((f) => ({ ...f, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 })), []);
  const has = form.lat != null && form.lng != null;

  return (
    <Modal open title={loc ? 'Edit work location' : 'New work location'} onClose={onClose} wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!form.name.trim() || !has} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2"><Field label="Name"><Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Head office" /></Field></div>
        <Field label="Radius (metres)"><Input type="number" min={25} max={5000} value={form.radius} onChange={(e) => setForm({ ...form, radius: Number(e.target.value) })} /></Field>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40"><Field label="Latitude"><Input type="number" step="any" value={form.lat ?? ''} onChange={(e) => setForm({ ...form, lat: e.target.value === '' ? null : Number(e.target.value) })} /></Field></div>
        <div className="w-40"><Field label="Longitude"><Input type="number" step="any" value={form.lng ?? ''} onChange={(e) => setForm({ ...form, lng: e.target.value === '' ? null : Number(e.target.value) })} /></Field></div>
        <Button variant="secondary" loading={locating} onClick={here}><Crosshair className="size-4" /> Use where I am</Button>
      </div>
      {gpsErr && <p className="text-sm text-red-600">{gpsErr}</p>}
      <p className="text-xs text-slate-500">Or click the map to place it.</p>
      <MapView points={has ? [[form.lat!, form.lng!]] : []} className="h-72" single={16}>
        <MapEvents onClick={pick} />
        {has && <>
          <Circle center={[form.lat!, form.lng!]} radius={Number(form.radius) || 0} pathOptions={{ color: '#4f46e5', weight: 2, fillOpacity: 0.15 }} />
          <CircleMarker center={[form.lat!, form.lng!]} radius={5} pathOptions={{ color: '#fff', weight: 2, fillColor: '#4f46e5', fillOpacity: 1 }} />
        </>}
      </MapView>
      {loc && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> In use</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}
