import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Lock, MapPin, X } from 'lucide-react';
import { Badge, Button, Card, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { get, patch } from '../../lib/api';
import { mapLink } from '../../lib/field';
import { addDaysKey, shortDate, todayKey, TRACK_LABEL, useOpsMeta, type Ref, type Track } from '../../lib/ops';
import { useProjectRefresh } from './ProjectDetailPage';

interface Job {
  id: string; name: string; track: Track; dueDate: string | null; plannedFor: string | null; ownerId: string | null; owner: Ref | null;
  late: boolean; missed: boolean; locked: boolean;
  project: { id: string; code: string; name: string; city: string | null; phone: string; address: string | null; siteLat: number | null; siteLng: number | null; region: Ref | null };
}
interface Board {
  date: string; planned: Job[]; ready: Job[]; readyTotal: number;
  people: { id: string; name: string; roles: string[]; regions: string[]; jobs: number; dayStatus: 'not_started' | 'working' | 'ended' | null }[];
}

const DAY_STATUS = { not_started: ['Not started', 'gray'], working: ['Working', 'green'], ended: ['Day ended', 'gray'] } as const;

/** The coordinator's day: pick a date, give ready steps to people for that day. */
export default function PlannerPage() {
  const { data: meta } = useOpsMeta();
  const toast = useToast();
  const refresh = useProjectRefresh();
  const [date, setDate] = useState(addDaysKey(todayKey(), 1));
  const [track, setTrack] = useState<'all' | Track>('work');
  const [region, setRegion] = useState('');
  const [role, setRole] = useState('');
  const qs = new URLSearchParams({ date, track, ...(region && { regionId: region }) });
  const { data, isLoading, refetch } = useQuery({ queryKey: ['planner', qs.toString()], queryFn: () => get<Board>(`/ops/planner?${qs}`) });

  const plan = useMutation({
    mutationFn: ({ job, ownerId, plannedFor }: { job: Job; ownerId?: string | null; plannedFor: string | null }) =>
      patch(`/ops/projects/${job.project.id}/steps/${job.id}`, { ...(ownerId !== undefined && { ownerId }), plannedFor }),
    onSuccess: () => { refetch(); refresh(); },
    onError: (e) => toast('err', e.message),
  });

  const roles = [...new Set(data?.people.flatMap((p) => p.roles) ?? [])].sort();
  const people = data?.people.filter((p) => !role || p.roles.includes(role)) ?? [];
  const label = new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Planner" subtitle="Who goes where. Planned jobs show on each person's My day." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" aria-label="Previous day" onClick={() => setDate(addDaysKey(date, -1))}><ChevronLeft className="size-4" /></Button>
        <input type="date" aria-label="Date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        <Button variant="secondary" aria-label="Next day" onClick={() => setDate(addDaysKey(date, 1))}><ChevronRight className="size-4" /></Button>
        <span className="font-medium">{label}</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <div className="w-40"><Select aria-label="Track" value={track} onChange={(e) => setTrack(e.target.value as typeof track)}><option value="work">{TRACK_LABEL.work}</option><option value="docs">{TRACK_LABEL.docs}</option><option value="all">Both tracks</option></Select></div>
          <div className="w-40"><Select aria-label="Region" value={region} onChange={(e) => setRegion(e.target.value)}><option value="">All regions</option>{meta?.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></div>
          <div className="w-40"><Select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{roles.map((r) => <option key={r}>{r}</option>)}</Select></div>
        </div>
      </div>

      {isLoading || !data ? <Spinner /> : (
        <div className="grid gap-5 lg:grid-cols-5">
          <div className="space-y-5 lg:col-span-3">
            <Card>
              <h2 className="px-5 pt-4 text-sm font-semibold">Planned for this day <span className="font-normal text-slate-500">({data.planned.length})</span></h2>
              <ul className="mt-2 divide-y divide-slate-100">
                {data.planned.map((j) => (
                  <li key={j.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <JobInfo j={j} />
                    <div className="w-44"><Select aria-label="Who goes" value={j.ownerId ?? ''} onChange={(e) => plan.mutate({ job: j, ownerId: e.target.value || null, plannedFor: date })}><option value="">Nobody yet</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.jobs})</option>)}</Select></div>
                    <button title="Take off this day" onClick={() => plan.mutate({ job: j, plannedFor: null })} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="size-4" /></button>
                  </li>
                ))}
              </ul>
              {!data.planned.length && <p className="p-8 text-center text-sm text-slate-500">Nothing planned yet. Pick jobs from the list below.</p>}
            </Card>
            <Card>
              <h2 className="px-5 pt-4 text-sm font-semibold">Ready to plan <span className="font-normal text-slate-500">({data.readyTotal})</span></h2>
              <p className="px-5 text-xs text-slate-500">Open steps (not waiting on anything), latest due first. Red ones are late; "missed" ones were planned for an earlier day.</p>
              <ul className="mt-2 divide-y divide-slate-100">
                {data.ready.map((j) => (
                  <li key={j.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <JobInfo j={j} />
                    <div className="w-44">
                      <Select aria-label="Plan for this day with" value="" onChange={(e) => e.target.value && plan.mutate({ job: j, ownerId: e.target.value === '_keep' ? undefined : e.target.value, plannedFor: date })}>
                        <option value="">Plan with…</option>
                        {j.ownerId && <option value="_keep">{j.owner?.name} (given to)</option>}
                        {people.filter((p) => p.id !== j.ownerId).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.jobs})</option>)}
                      </Select>
                    </div>
                  </li>
                ))}
              </ul>
              {!data.ready.length && <p className="p-8 text-center text-sm text-slate-500">No open steps to plan.</p>}
            </Card>
          </div>
          <Card className="h-fit lg:col-span-2">
            <h2 className="px-5 pt-4 text-sm font-semibold">People</h2>
            <p className="px-5 text-xs text-slate-500">Jobs on this day{data.people.some((p) => p.dayStatus) ? '; today also shows who has started their day' : ''}.</p>
            <ul className="mt-2 divide-y divide-slate-100">
              {people.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{p.name}</div>
                    <div className="truncate text-xs text-slate-500">{[p.roles.join(', '), p.regions.join(', ')].filter(Boolean).join(' · ') || '—'}</div>
                  </div>
                  {p.dayStatus && <Badge color={DAY_STATUS[p.dayStatus][1]}>{DAY_STATUS[p.dayStatus][0]}</Badge>}
                  <span className={cx('w-16 text-right tabular-nums', p.jobs >= 4 ? 'font-semibold text-amber-700' : p.jobs ? 'text-slate-700' : 'text-slate-400')}>{p.jobs} job{p.jobs === 1 ? '' : 's'}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}

function JobInfo({ j }: { j: Job }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{j.name}</span>
        {j.late && <Badge color="red">due {shortDate(j.dueDate)}</Badge>}
        {!j.late && j.dueDate && <span className="text-xs text-slate-500">due {shortDate(j.dueDate)}</span>}
        {j.missed && <Badge color="amber">missed {shortDate(j.plannedFor)}</Badge>}
        {j.locked && <Lock className="size-3.5 text-slate-400" />}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
        <Link to={`/ops/projects/${j.project.id}`} className="hover:text-brand-700">{j.project.code} · {j.project.name}</Link>
        {j.project.city && <span>{j.project.city}</span>}
        {j.project.region && <span>· {j.project.region.name}</span>}
        {j.project.siteLat != null && j.project.siteLng != null && <a href={mapLink(j.project.siteLat, j.project.siteLng)} target="_blank" rel="noreferrer" className="flex items-center gap-0.5 hover:text-brand-700"><MapPin className="size-3" /> map</a>}
      </div>
    </div>
  );
}
