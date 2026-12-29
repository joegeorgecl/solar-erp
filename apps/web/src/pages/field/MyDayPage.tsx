// My day: the phone screen for people in the field. Start/end the day, today's visits, check in/out.
import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarPlus, Check, CheckCircle2, Clock, Gauge, Lock, LogIn, LogOut, MapPin, MessageCircle, Navigation, Phone, Play, Square } from 'lucide-react';
import { get, post } from '../../lib/api';
import { shortDate } from '../../lib/ops';
import { StepDoneModal } from '../ops/ProjectDetailPage';
import MyServiceVisits from '../amc/MyServiceVisits';
import MyCorrections from '../hr/MyCorrections';
import { useMe } from '../../lib/auth';
import { waLink } from '../../lib/sales';
import { directionsLink, distLabel, getPosition, GpsError, useMyVisits, useToday, type Visit } from '../../lib/field';
import { FormsPanel } from '../../components/forms';
import { CheckOutModal, ScheduleVisitModal, startCall, useVisitRefresh, VisitDetailModal, VisitStatusBadge } from '../../components/field';
import { Badge, Button, Card, cx, ErrorText, Field, Input, Modal, Spinner, useToast } from '../../components/ui';

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

export default function MyDayPage() {
  const { data: me } = useMe();
  const today = useToday();
  const visits = useMyVisits(me?.modules?.includes('sales'));
  const toast = useToast();
  const refresh = useVisitRefresh();
  const [dayDialog, setDayDialog] = useState<'start' | 'end' | null>(null);
  const [checkingOut, setCheckingOut] = useState<Visit | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState('');

  const checkIn = useMutation({
    mutationFn: async (v: Visit) => {
      setGpsError('');
      const here = await getPosition();
      return post<{ distance: number | null; pinned: boolean; far: boolean }>(`/sales/visits/${v.id}/check-in`, here);
    },
    onSuccess: (r) => {
      refresh();
      toast('ok', r.pinned ? 'Checked in. Site location saved.' : r.far ? `Checked in, ${distLabel(r.distance!)} from the site` : 'Checked in');
    },
    onError: (e) => setGpsError(e.message),
  });

  if (today.isLoading || !today.data) return <Spinner />;
  const { day, km, field } = today.data;
  const onDuty = !!day && !day.outAt;
  const current = visits.data?.today.find((v) => v.status === 'CHECKED_IN');
  const list = visits.data?.today.filter((v) => v !== current) ?? [];
  const sales = me?.modules?.includes('sales');

  return (
    <div className="mx-auto max-w-xl space-y-4 pb-10">
      <div>
        <h1 className="text-xl font-semibold">My day</h1>
        <p className="text-sm text-slate-500">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>

      {/* The working day */}
      <Card className={cx('p-4', onDuty ? 'border-emerald-200 bg-emerald-50/50' : '')}>
        {!day ? (
          <div className="flex items-center justify-between gap-3">
            <div><p className="font-medium">You haven't started your day</p><p className="text-sm text-slate-500">{field ? 'Have your odometer reading ready.' : 'Start it when you reach work.'}</p></div>
            <Button onClick={() => setDayDialog('start')}><Play className="size-4" /> Start day</Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 font-medium">
                  {onDuty ? <><span className="size-2 rounded-full bg-emerald-500" /> On duty since {time(day.inAt)}</> : <><CheckCircle2 className="size-4 text-slate-500" /> Day ended at {time(day.outAt!)}</>}
                  {day.late && <Badge color="amber">Late</Badge>}
                </p>
                <p className="text-sm text-slate-500">{day.location ? `Started at ${day.location.name}` : 'Started in the field'}</p>
              </div>
              {onDuty && <Button variant="secondary" onClick={() => setDayDialog('end')}><Square className="size-4" /> End day</Button>}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
              <span className="inline-flex items-center gap-1"><MapPin className="size-4" /> {km ?? 0} km by GPS</span>
              {day.startOdometer != null && (
                <span className="inline-flex items-center gap-1"><Gauge className="size-4" /> {day.startOdometer.toLocaleString('en-IN')}{day.endOdometer != null && ` → ${day.endOdometer.toLocaleString('en-IN')} (${day.endOdometer - day.startOdometer} km)`}</span>
              )}
            </div>
            {onDuty && <p className="text-xs text-slate-500">Keep this app open (or come back to it) during the day so your route is recorded.</p>}
          </div>
        )}
      </Card>

      {gpsError && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{gpsError}</p>}

      {sales && (
        <>
          {current && (
            <Card className="border-amber-300 bg-amber-50 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-amber-800">At site now, since {time(current.checkInAt!)}</p>
              <VisitRow v={current} onOpen={() => setViewing(current.id)} />
              {/survey/i.test(current.purpose) && <div className="mt-3 rounded-lg bg-white p-2"><FormsPanel base={`/sales/visits/${current.id}`} /></div>}
              <Button className="mt-3 w-full" onClick={() => setCheckingOut(current)}><LogOut className="size-4" /> Check out</Button>
            </Card>
          )}

          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Today's visits</h2>
            <Button variant="ghost" onClick={() => setScheduling(true)}><CalendarPlus className="size-4" /> Plan a visit</Button>
          </div>
          {visits.isLoading ? <Spinner /> : !list.length && !current ? (
            <Card className="p-6 text-center text-sm text-slate-500">No visits planned for today.</Card>
          ) : (
            <div className="space-y-3">
              {list.map((v) => (
                <Card key={v.id} className="p-4">
                  <VisitRow v={v} onOpen={() => setViewing(v.id)} />
                  {v.status === 'SCHEDULED' && (
                    <Button className="mt-3 w-full" disabled={!onDuty || !!current} loading={checkIn.isPending && checkIn.variables?.id === v.id} onClick={() => checkIn.mutate(v)}
                      title={!onDuty ? 'Start your day first' : current ? 'Check out of your current visit first' : undefined}>
                      <LogIn className="size-4" /> {!onDuty ? 'Start your day to check in' : 'Check in'}
                    </Button>
                  )}
                </Card>
              ))}
            </div>
          )}

          {!!visits.data?.overdue.length && (
            <>
              <h2 className="flex items-center gap-2 font-semibold text-red-700"><AlertTriangle className="size-4" /> Missed visits</h2>
              <p className="-mt-2 text-sm text-slate-500">Planned earlier but never done. Do them today, or change the date.</p>
              <div className="space-y-3">
                {visits.data.overdue.map((v) => (
                  <Card key={v.id} className="p-4">
                    <VisitRow v={v} onOpen={() => setViewing(v.id)} />
                    <Button className="mt-3 w-full" variant="secondary" disabled={!onDuty || !!current} loading={checkIn.isPending && checkIn.variables?.id === v.id} onClick={() => checkIn.mutate(v)}>
                      <LogIn className="size-4" /> Check in now
                    </Button>
                  </Card>
                ))}
              </div>
            </>
          )}
          <p className="text-center text-sm"><Link to="/sales/visits" className="text-brand-600 hover:underline">All visits</Link></p>
        </>
      )}

      {me?.modules?.includes('operations') && <MyJobs />}
      {me?.modules?.includes('amc') && <MyServiceVisits />}
      <MyCorrections />

      <DayDialog mode={dayDialog} field={field} startOdometer={day?.startOdometer ?? null} onClose={() => setDayDialog(null)} />
      <CheckOutModal visit={checkingOut} stages={visits.data?.stages ?? []} onClose={() => setCheckingOut(null)}
        gps={() => getPosition(10_000).catch(() => null)}
        onDone={() => { setCheckingOut(null); refresh(); toast('ok', 'Visit done'); }} />
      <ScheduleVisitModal open={scheduling} onClose={() => setScheduling(false)} />
      <VisitDetailModal id={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

interface Job {
  id: string; name: string; dueDate: string | null; plannedFor: string | null; locked: boolean; waitingOn: string[]; late: boolean; bucket: 'today' | 'overdue' | 'later';
  project: { id: string; code: string; name: string; phone: string; address: string | null; city: string | null; siteLat: number | null; siteLng: number | null };
}

/** Project steps given to me: planned for today first, then overdue, then the rest. */
function MyJobs() {
  const { data } = useQuery({ queryKey: ['my-jobs'], queryFn: () => get<{ items: Job[] }>('/ops/my-jobs') });
  const [doing, setDoing] = useState<Job | null>(null);
  const [more, setMore] = useState(false);
  if (!data || !data.items.length) return null;
  const groups: [Job['bucket'], string][] = [['today', 'Jobs for today'], ['overdue', 'Overdue jobs'], ['later', 'Coming up']];
  return (
    <>
      {groups.map(([b, title]) => {
        let jobs = data.items.filter((j) => j.bucket === b);
        if (!jobs.length) return null;
        const hidden = b === 'later' && !more ? Math.max(0, jobs.length - 3) : 0;
        if (hidden) jobs = jobs.slice(0, 3);
        return (
          <div key={b} className="space-y-3">
            <h2 className={cx('flex items-center gap-2 font-semibold', b === 'overdue' && 'text-red-700')}>{b === 'overdue' && <AlertTriangle className="size-4" />}{title}</h2>
            {jobs.map((j) => (
              <Card key={j.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">{j.name}</p>
                    <Link to={`/ops/projects/${j.project.id}`} className="text-sm text-slate-600 hover:text-brand-700">{j.project.name} · {j.project.code}</Link>
                    <p className="text-xs text-slate-500">
                      {[j.project.address, j.project.city].filter(Boolean).join(', ')}
                      {j.dueDate && <span className={cx(j.late && 'font-medium text-red-600')}> · due {shortDate(j.dueDate)}</span>}
                      {j.plannedFor && b !== 'today' && <> · planned {shortDate(j.plannedFor)}</>}
                    </p>
                    {j.locked && <p className="mt-1 flex items-center gap-1 text-xs text-slate-500"><Lock className="size-3" /> Waiting on {j.waitingOn.join(', ')}</p>}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <a href={`tel:${j.project.phone}`} aria-label="Call customer" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><Phone className="size-4" /></a>
                    {(j.project.siteLat != null || j.project.address) && <a href={directionsLink(j.project)} target="_blank" rel="noreferrer" aria-label="Directions" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><Navigation className="size-4" /></a>}
                  </div>
                </div>
                {!j.locked && <Button className="mt-3 w-full" variant={b === 'later' ? 'secondary' : 'primary'} onClick={() => setDoing(j)}><Check className="size-4" /> Mark done</Button>}
              </Card>
            ))}
            {hidden > 0 && <button onClick={() => setMore(true)} className="w-full text-center text-sm text-brand-600 hover:underline">{hidden} more</button>}
          </div>
        );
      })}
      {doing && <StepDoneModal projectId={doing.project.id} step={doing} onClose={() => setDoing(null)} />}
    </>
  );
}

function VisitRow({ v, onOpen }: { v: Visit; onOpen: () => void }) {
  return (
    <div>
      <button className="block w-full text-left" onClick={onOpen}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-medium">{v.lead.name} <span className="text-xs font-normal text-slate-500">{v.lead.code}</span></p>
            <p className="text-sm text-slate-600">{v.purpose}</p>
          </div>
          <div className="text-right">
            <p className="flex items-center justify-end gap-1 text-sm font-medium"><Clock className="size-3.5 text-slate-400" />{time(v.scheduledAt)}</p>
            <VisitStatusBadge v={v} />
          </div>
        </div>
        <p className="mt-1 text-sm text-slate-500">{[v.lead.address, v.lead.city].filter(Boolean).join(', ') || 'No address'}</p>
        {v.notes && <p className="mt-1 text-sm text-slate-700">{v.notes}</p>}
      </button>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <a href={directionsLink(v.lead)} target="_blank" rel="noreferrer"><Button variant="secondary" className="w-full"><Navigation className="size-4" /> Go</Button></a>
        <Button variant="secondary" className="w-full" onClick={() => startCall(v.lead)}><Phone className="size-4" /> Call</Button>
        <a href={waLink(v.lead.phone)} target="_blank" rel="noreferrer"><Button variant="secondary" className="w-full"><MessageCircle className="size-4" /> WhatsApp</Button></a>
      </div>
    </div>
  );
}

function DayDialog({ mode, field, startOdometer, onClose }: { mode: 'start' | 'end' | null; field: boolean; startOdometer: number | null; onClose: () => void }) {
  const toast = useToast();
  const refresh = useVisitRefresh();
  const [odo, setOdo] = useState('');
  const [step, setStep] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      setStep('Getting your location…');
      try {
        const here = await getPosition();
        setStep('Saving…');
        const body = { ...here, ...(odo && { odometer: Number(odo) }) };
        return await post(mode === 'start' ? '/attendance/start' : '/attendance/end', body);
      } finally {
        setStep('');
      }
    },
    onSuccess: () => { refresh(); toast('ok', mode === 'start' ? 'Day started' : 'Day ended'); setOdo(''); onClose(); },
  });
  const needOdo = field && (mode === 'start' || startOdometer != null);
  return (
    <Modal open={!!mode} title={mode === 'start' ? 'Start your day' : 'End your day'} onClose={() => { save.reset(); onClose(); }}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={needOdo && !odo} loading={save.isPending} onClick={() => save.mutate()}>{mode === 'start' ? 'Start day' : 'End day'}</Button></>}>
      {needOdo && (
        <Field label="Odometer reading (km)" hint={mode === 'end' && startOdometer != null ? `This morning: ${startOdometer.toLocaleString('en-IN')}` : 'The number on your vehicle’s meter.'}>
          <Input type="number" inputMode="numeric" autoFocus value={odo} onChange={(e) => setOdo(e.target.value)} />
        </Field>
      )}
      <p className="text-sm text-slate-500">Your location is recorded {mode === 'start' ? 'when you start' : 'when you end'}. {mode === 'start' && field ? 'While on duty, the app also records your route every few minutes while it is open.' : ''}</p>
      {step && <p className="text-sm text-slate-600">{step}</p>}
      {save.error && (save.error instanceof GpsError ? <p className="text-sm text-red-600">{save.error.message}</p> : <ErrorText error={save.error} />)}
    </Modal>
  );
}
