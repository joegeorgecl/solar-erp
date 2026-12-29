// Pieces shared by the phone screen (My day), the Visits list and the lead page.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Camera, MapPin, Navigation, X } from 'lucide-react';
import { get, patch, post } from '../lib/api';
import { useCan, useMe } from '../lib/auth';
import { CALL_OUTCOMES, fromLocalInput, toLocalInput, useSalesMeta, type Intent } from '../lib/sales';
import { directionsLink, distLabel, FAR_M, fileUrl, mapLink, uploadPhoto, VISIT_OUTCOMES, VISIT_PURPOSES, VISIT_STATUS, type Visit } from '../lib/field';
import { LeadPicker } from '../pages/sales/QuoteEditorPage';
import { Badge, Button, cx, ErrorText, Field, fmtDate, Input, Modal, Select, Spinner, useToast } from './ui';
import { ConsumerNumberField, consumerDigits, SectionBox } from './kseb';
import { FormsPanel } from './forms';

const textarea = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

/** After any visit change, refresh every list that shows visits. */
export function useVisitRefresh() {
  const qc = useQueryClient();
  return () => ['visits', 'my-visits', 'lead', 'visit', 'attendance-today', 'field-live'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

export function VisitStatusBadge({ v }: { v: Pick<Visit, 'status' | 'checkInDistance' | 'scheduledAt'> }) {
  const late = v.status === 'SCHEDULED' && new Date(v.scheduledAt) < new Date(Date.now() - 2 * 3_600_000);
  return (
    <span className="inline-flex items-center gap-1">
      <Badge color={late ? 'red' : VISIT_STATUS[v.status].color}>{late ? 'Missed' : VISIT_STATUS[v.status].label}</Badge>
      {v.checkInDistance != null && v.checkInDistance > FAR_M && (
        <span title={`Checked in ${distLabel(v.checkInDistance)} from the site`}><AlertTriangle className="size-4 text-amber-500" /></span>
      )}
    </span>
  );
}

// ── Schedule or change a visit ──

export function ScheduleVisitModal({ open, onClose, lead, visit }: { open: boolean; onClose: () => void; lead?: { id: string; code: string; name: string }; visit?: Visit }) {
  const toast = useToast();
  const refresh = useVisitRefresh();
  const can = useCan();
  const { data: me } = useMe();
  const { data: meta } = useSalesMeta();
  const [picked, setPicked] = useState(lead ?? (visit ? visit.lead : undefined));
  const [form, setForm] = useState(() => initial());

  function initial() {
    if (visit) return { when: toLocalInput(visit.scheduledAt), purpose: visit.purpose, notes: visit.notes ?? '', assignedToId: visit.assignedToId ?? '' };
    const d = new Date(Date.now() + 24 * 3_600_000);
    d.setHours(11, 0, 0, 0);
    return { when: toLocalInput(d.toISOString()), purpose: VISIT_PURPOSES[0], notes: '', assignedToId: me?.id ?? '' };
  }
  useEffect(() => { if (open) { setForm(initial()); setPicked(lead ?? (visit ? visit.lead : undefined)); save.reset(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () => {
      const body = { scheduledAt: fromLocalInput(form.when), purpose: form.purpose, notes: form.notes || null, assignedToId: form.assignedToId || null };
      return visit ? patch(`/sales/visits/${visit.id}`, body) : post('/sales/visits', { ...body, leadId: picked!.id });
    },
    onSuccess: () => { refresh(); toast('ok', visit ? 'Visit updated' : 'Visit scheduled'); onClose(); },
  });

  const manage = can('visits.manage');
  const people = (meta?.users ?? []).filter((u) => manage || u.id === me?.id || u.id === visit?.assignedToId);

  return (
    <Modal open={open} title={visit ? 'Change visit' : 'Schedule a visit'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!picked || !form.when} loading={save.isPending} onClick={() => save.mutate()}>{visit ? 'Save' : 'Schedule'}</Button></>}>
      {picked ? (
        <p className="text-sm">For <span className="font-medium">{picked.name}</span> <span className="text-xs text-slate-500">{picked.code}</span>
          {!lead && !visit && <button className="ml-2 text-xs text-brand-600 hover:underline" onClick={() => setPicked(undefined)}>Change</button>}</p>
      ) : (
        <LeadPicker onPick={setPicked} />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="When"><Input type="datetime-local" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} /></Field>
        <Field label="Purpose">
          <Input list="visit-purposes" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} />
          <datalist id="visit-purposes">{VISIT_PURPOSES.map((p) => <option key={p} value={p} />)}</datalist>
        </Field>
      </div>
      <Field label="Who goes" hint={manage ? undefined : 'A manager can give it to someone else.'}>
        <Select value={form.assignedToId} onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}>
          <option value="">Not decided yet</option>
          {people.map((u) => <option key={u.id} value={u.id}>{u.id === me?.id ? `${u.name} (me)` : u.name}</option>)}
        </Select>
      </Field>
      <Field label="Notes for the visit"><textarea rows={2} className={textarea} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="e.g. Customer wants to see panel samples" /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

// ── Visit details ──

export function VisitDetailModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const toast = useToast();
  const refresh = useVisitRefresh();
  const { data: v, isLoading } = useQuery({ queryKey: ['visit', id], queryFn: () => get<Visit>(`/sales/visits/${id}`), enabled: !!id });
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => post(`/sales/visits/${id}/cancel`, { reason }),
    onSuccess: () => { refresh(); toast('ok', 'Visit cancelled'); setCancelling(false); onClose(); },
  });

  return (
    <>
      <Modal open={!!id && !editing} title="Visit" onClose={onClose} wide
        footer={v?.status === 'SCHEDULED' ? (
          cancelling ? (
            <div className="flex w-full items-center gap-2">
              <Input autoFocus placeholder="Why is it cancelled?" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button variant="secondary" onClick={() => setCancelling(false)}>Back</Button>
              <Button variant="danger" disabled={!reason.trim()} loading={cancel.isPending} onClick={() => cancel.mutate()}>Cancel visit</Button>
            </div>
          ) : (
            <><Button variant="secondary" onClick={() => setCancelling(true)}>Cancel visit</Button><Button onClick={() => setEditing(true)}>Change</Button></>
          )
        ) : undefined}>
        {isLoading || !v ? <Spinner /> : (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <Link to={`/sales/leads/${v.lead.id}`} className="text-base font-semibold text-brand-700 hover:underline" onClick={onClose}>{v.lead.name}</Link>
                <span className="ml-2 text-xs text-slate-500">{v.lead.code} · {v.lead.phone}</span>
                <p className="text-slate-500">{[v.lead.address, v.lead.city].filter(Boolean).join(', ') || 'No address'}</p>
              </div>
              <VisitStatusBadge v={v} />
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
              <Info label="Purpose">{v.purpose}</Info>
              <Info label="Planned for">{fmtDate(v.scheduledAt)}</Info>
              <Info label="Who goes">{v.assignedTo?.name ?? <span className="text-amber-700">Not decided</span>}</Info>
              {v.checkInAt && <Info label="Checked in">{fmtDate(v.checkInAt)}</Info>}
              {v.checkOutAt && <Info label="Checked out">{fmtDate(v.checkOutAt)} <span className="text-slate-500">({Math.max(1, Math.round((+new Date(v.checkOutAt) - +new Date(v.checkInAt!)) / 60000))} min)</span></Info>}
              {v.checkInLat != null && (
                <Info label="Where">
                  <a className="inline-flex items-center gap-1 text-brand-600 hover:underline" href={mapLink(v.checkInLat, v.checkInLng!)} target="_blank" rel="noreferrer"><MapPin className="size-3.5" />
                    {v.checkInDistance == null ? 'Site pinned here' : v.checkInDistance > FAR_M ? <span className="text-amber-700">{distLabel(v.checkInDistance)} from site</span> : `At the site (${distLabel(v.checkInDistance)})`}
                  </a>
                </Info>
              )}
              {v.createdBy && <Info label="Scheduled by">{v.createdBy.name}</Info>}
              {v.lead.email && <Info label="Customer email">{v.lead.email}</Info>}
            </dl>
            {(v.lead.consumerNumber || /survey/i.test(v.purpose)) && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-500">KSEB consumer number:</span>
                {v.lead.consumerNumber ? <><span className="font-mono">{v.lead.consumerNumber}</span><SectionBox value={v.lead.consumerNumber} compact /></> : <span className="text-amber-700">Not added yet.{v.status !== 'COMPLETED' && ' Fill it in when checking out.'}</span>}
              </div>
            )}
            {v.notes && <p className="rounded-lg bg-slate-50 p-3 text-slate-700">{v.notes}</p>}
            {v.outcome && <div><span className="font-medium">{v.outcome}</span>{v.remark && <p className="mt-1 whitespace-pre-line text-slate-700">{v.remark}</p>}</div>}
            {v.cancelReason && <p className="text-slate-600">Cancelled: {v.cancelReason}</p>}
            {v.photos.length > 0 && <div className="flex flex-wrap gap-2">{v.photos.map((k) => <Photo key={k} k={k} />)}</div>}
            {/survey/i.test(v.purpose) && v.status !== 'CANCELLED' && (
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Survey forms</div>
                {v.status === 'SCHEDULED' ? <p className="text-slate-500">The forms can be filled in after checking in at the site.</p> : <FormsPanel base={`/sales/visits/${v.id}`} />}
              </div>
            )}
            {v.status !== 'COMPLETED' && v.status !== 'CANCELLED' && (
              <a href={directionsLink(v.lead)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-600 hover:underline"><Navigation className="size-4" /> Directions</a>
            )}
          </div>
        )}
      </Modal>
      {v && <ScheduleVisitModal open={editing} onClose={() => setEditing(false)} visit={v} />}
    </>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-xs text-slate-500">{label}</dt><dd>{children}</dd></div>;
}

/** A visit photo; click to open it full size. */
export function Photo({ k, onRemove }: { k: string; onRemove?: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    fileUrl(k).then((x) => { u = x; setUrl(x); }).catch(() => setUrl(''));
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [k]);
  return (
    <div className="relative">
      <a href={url || undefined} target="_blank" rel="noreferrer" className="block size-20 overflow-hidden rounded-lg bg-slate-100">
        {url ? <img src={url} alt="Visit photo" className="size-full object-cover" /> : url === '' ? <span className="text-xs text-slate-500">Missing</span> : null}
      </a>
      {onRemove && <button aria-label="Remove photo" onClick={onRemove} className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-800 p-0.5 text-white"><X className="size-3" /></button>}
    </div>
  );
}

// ── Check-out: the visit report ──

type MiniStage = { id: string; name: string; kind: string };

export function CheckOutModal({ visit, stages, onClose, onDone, gps }: { visit: Visit | null; stages: MiniStage[]; onClose: () => void; onDone: () => void; gps: () => Promise<{ lat: number; lng: number; accuracy: number } | null> }) {
  const [outcome, setOutcome] = useState('');
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(0);
  const [stageId, setStageId] = useState('');
  const [intent, setIntent] = useState<Intent | ''>('');
  const [next, setNext] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [consumer, setConsumer] = useState('');
  const [email, setEmail] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const survey = !!visit && /survey/i.test(visit.purpose);

  useEffect(() => {
    if (visit) {
      setOutcome(''); setRemark(''); setPhotos([]); setStageId(''); setIntent(''); setNext(''); setPhotoError('');
      setConsumer(visit.lead.consumerNumber ?? ''); setEmail(visit.lead.email ?? ''); save.reset();
    }
  }, [visit?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const consumerBad = survey && !!consumer.trim() && !/^\d{6,16}$/.test(consumerDigits(consumer));

  const save = useMutation({
    mutationFn: async () => {
      const here = await gps();
      return post(`/sales/visits/${visit!.id}/check-out`, {
        ...(here ?? {}), outcome, remark: remark || undefined, photos,
        stageId: stageId || undefined, intent: intent || undefined, nextFollowUpAt: next ? fromLocalInput(next) : undefined,
        ...(survey && { consumerNumber: consumerDigits(consumer) || null, email: email.trim() || null }),
      });
    },
    onSuccess: onDone,
  });

  async function addPhotos(files: FileList | null) {
    if (!files) return;
    setPhotoError('');
    for (const f of Array.from(files).slice(0, 6 - photos.length)) {
      setUploading((n) => n + 1);
      try {
        const key = await uploadPhoto(f);
        setPhotos((p) => [...p, key]);
      } catch (e) {
        setPhotoError(e instanceof Error ? e.message : 'Upload failed');
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  const quick = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(10, 0, 0, 0); setNext(toLocalInput(d.toISOString())); };

  return (
    <Modal open={!!visit} title={visit ? `Check out: ${visit.lead.name}` : ''} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Not yet</Button><Button disabled={!outcome || uploading > 0 || consumerBad} loading={save.isPending} onClick={() => save.mutate()}>Check out</Button></>}>
      <Field label="How did it go?" group>
        <div className="flex flex-wrap gap-2">
          {VISIT_OUTCOMES.map((o) => (
            <button key={o} type="button" onClick={() => setOutcome(o)}
              className={cx('rounded-full border px-3 py-1.5 text-sm', outcome === o ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-slate-300 text-slate-700 hover:bg-slate-50')}>{o}</button>
          ))}
        </div>
      </Field>
      {survey && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Site survey: electricity connection</div>
          <ConsumerNumberField value={consumer} onChange={setConsumer} />
          <Field label="Customer email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></Field>
          {consumerBad && <p className="text-sm text-red-600">The consumer number should be 6 to 16 digits.</p>}
        </div>
      )}
      <Field label="Notes"><textarea rows={3} className={textarea} value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="What did you see, what did the customer say?" /></Field>
      <Field label="Photos" hint="Roof, meter, site, documents. Up to 6." group>
        <div className="flex flex-wrap items-center gap-2">
          {photos.map((k) => <Photo key={k} k={k} onRemove={() => setPhotos((p) => p.filter((x) => x !== k))} />)}
          {uploading > 0 && <div className="flex size-20 items-center justify-center rounded-lg bg-slate-100 text-xs text-slate-500">Uploading…</div>}
          {photos.length + uploading < 6 && (
            <button type="button" onClick={() => fileRef.current?.click()} className="flex size-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-slate-300 text-xs text-slate-500 hover:bg-slate-50">
              <Camera className="size-5" /> Add
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
        </div>
        {photoError && <p className="mt-1 text-sm text-red-600">{photoError}</p>}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Move lead to">
          <Select value={stageId} onChange={(e) => setStageId(e.target.value)}>
            <option value="">Keep stage</option>
            {stages.filter((s) => s.id !== visit?.lead.stageId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Intent">
          <Select value={intent} onChange={(e) => setIntent(e.target.value as Intent | '')}>
            <option value="">Keep ({visit?.lead.intent.toLowerCase()})</option>
            <option value="HOT">Hot</option><option value="WARM">Warm</option><option value="COLD">Cold</option>
          </Select>
        </Field>
      </div>
      <Field label="Next follow-up">
        <Input type="datetime-local" value={next} onChange={(e) => setNext(e.target.value)} />
        <div className="mt-1 flex gap-3 text-xs text-brand-600">
          <button type="button" onClick={() => quick(1)}>Tomorrow</button><button type="button" onClick={() => quick(3)}>3 days</button><button type="button" onClick={() => quick(7)}>1 week</button>
        </div>
      </Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

// ── Call logging after a phone call ──
// Tapping Call opens the phone's dialer and leaves the app. When the person comes back,
// we ask how the call went, so the call gets logged without them remembering to.

const PENDING = 'babu.pendingCall';
type PendingCall = { leadId: string; name: string; at: number };

export function startCall(lead: { id: string; name: string; phone: string }) {
  sessionStorage.setItem(PENDING, JSON.stringify({ leadId: lead.id, name: lead.name, at: Date.now() } satisfies PendingCall));
  location.href = `tel:${lead.phone}`;
}

export function CallLogPrompt() {
  const toast = useToast();
  const qc = useQueryClient();
  const [call, setCall] = useState<PendingCall | null>(null);
  const [outcome, setOutcome] = useState('');
  const [remark, setRemark] = useState('');
  const [next, setNext] = useState('');

  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      const raw = sessionStorage.getItem(PENDING);
      if (!raw) return;
      const p = JSON.parse(raw) as PendingCall;
      const age = Date.now() - p.at;
      if (age > 3 * 3_600_000) { sessionStorage.removeItem(PENDING); return; }
      if (age < 3000) return; // the dialer hasn't opened yet
      sessionStorage.removeItem(PENDING);
      setOutcome(''); setRemark(''); setNext('');
      setCall(p);
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
  }, []);

  const save = useMutation({
    mutationFn: () => post(`/sales/leads/${call!.leadId}/activities`, { type: 'CALL', outcome, remark: remark || undefined, ...(next && { nextFollowUpAt: fromLocalInput(next) }) }),
    onSuccess: () => { toast('ok', 'Call logged'); qc.invalidateQueries({ queryKey: ['lead'] }); qc.invalidateQueries({ queryKey: ['leads'] }); setCall(null); },
  });
  const quick = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(10, 0, 0, 0); setNext(toLocalInput(d.toISOString())); };

  return (
    <Modal open={!!call} title={call ? `How did the call with ${call.name} go?` : ''} onClose={() => setCall(null)}
      footer={<><Button variant="secondary" onClick={() => setCall(null)}>Skip</Button><Button disabled={!outcome} loading={save.isPending} onClick={() => save.mutate()}>Log call</Button></>}>
      <div className="flex flex-wrap gap-2">
        {CALL_OUTCOMES.map((o) => (
          <button key={o} type="button" onClick={() => setOutcome(o)}
            className={cx('rounded-full border px-3 py-1.5 text-sm', outcome === o ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-slate-300 text-slate-700 hover:bg-slate-50')}>{o}</button>
        ))}
      </div>
      <Field label="Notes"><textarea rows={2} className={textarea} value={remark} onChange={(e) => setRemark(e.target.value)} /></Field>
      <Field label="Next follow-up">
        <Input type="datetime-local" value={next} onChange={(e) => setNext(e.target.value)} />
        <div className="mt-1 flex gap-3 text-xs text-brand-600">
          <button type="button" onClick={() => quick(1)}>Tomorrow</button><button type="button" onClick={() => quick(3)}>3 days</button><button type="button" onClick={() => quick(7)}>1 week</button>
        </div>
      </Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

