// My day: ask to correct a day's attendance, and see how earlier requests went.
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardEdit } from 'lucide-react';
import { get, post } from '../../lib/api';
import { addDaysKey, todayKey } from '../../lib/ops';
import { CORRECTION_STATUS, dayText, KIND, timeText, type Correction, type CorrectionKind } from '../../lib/hr';
import { Badge, Button, Card, cx, ErrorText, Field, Input, Modal, Spinner, useToast } from '../../components/ui';
import { requested } from './CorrectionsPage';

interface DayInfo { date: string; day: { inTime: string; outTime: string | null; regularized: boolean } | null }

export default function MyCorrections() {
  const qc = useQueryClient();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['my-corrections'], queryFn: () => get<Correction[]>('/attendance/corrections/mine') });
  const withdraw = useMutation({
    mutationFn: (id: string) => post(`/attendance/corrections/${id}/withdraw`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['my-corrections'] }); toast('ok', 'Request withdrawn'); },
    onError: (e) => toast('err', e.message),
  });
  // Waiting ones, and anything decided in the last two weeks.
  const recent = (q.data ?? []).filter((c) => c.status === 'PENDING' || (c.decidedAt && Date.now() - +new Date(c.decidedAt) < 14 * 86_400_000));
  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Attendance corrections</h2>
        <Button variant="ghost" onClick={() => setAsking(true)}><ClipboardEdit className="size-4" /> Ask for a correction</Button>
      </div>
      {q.isLoading ? <Spinner /> : !recent.length ? (
        <p className="-mt-2 text-sm text-slate-500">Forgot to start or end a day, or out on duty without the app? Ask here and your manager approves it.</p>
      ) : (
        <div className="space-y-2">
          {recent.map((c) => (
            <Card key={c.id} className="flex items-start justify-between gap-3 p-3">
              <div className="min-w-0 text-sm">
                <div className="font-medium">{dayText(c.date)} · {KIND[c.kind].label}</div>
                <div className="text-slate-600">{requested(c)} · {c.reason}</div>
                {c.decisionNote && <div className="mt-1 text-slate-500">{c.decidedBy}: “{c.decisionNote}”</div>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge color={CORRECTION_STATUS[c.status].color}>{CORRECTION_STATUS[c.status].label}</Badge>
                {c.status === 'PENDING' && <button className="text-xs text-slate-500 hover:text-red-600" onClick={() => confirm('Withdraw this request?') && withdraw.mutate(c.id)}>Withdraw</button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      <AskModal open={asking} onClose={() => setAsking(false)} />
    </>
  );
}

function AskModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [date, setDate] = useState(addDaysKey(todayKey(), -1));
  const [kind, setKind] = useState<CorrectionKind | ''>('');
  const [inTime, setIn] = useState('');
  const [outTime, setOut] = useState('');
  const [reason, setReason] = useState('');
  const info = useQuery({ queryKey: ['my-correction-day', date], queryFn: () => get<DayInfo>(`/attendance/corrections/day?date=${date}`), enabled: open && !!date && date <= todayKey() });
  const day = info.data?.day;
  // What can be asked depends on what the day shows.
  const kinds: CorrectionKind[] = !info.data ? [] : !day ? ['MISSED_DAY', 'FIELD_DUTY'] : !day.outTime && date < todayKey() ? ['MISSED_OUT', 'WRONG_TIMES'] : ['WRONG_TIMES'];
  useEffect(() => { setKind(kinds.length === 1 ? kinds[0] : ''); setIn(''); setOut(''); }, [info.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setDate(addDaysKey(todayKey(), -1)); setReason(''); save.reset(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () => post('/attendance/corrections', { date, kind, inTime: inTime || null, outTime: outTime || null, reason }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['my-corrections'] }); onClose(); toast('ok', 'Sent for approval'); },
  });
  const needsIn = kind === 'MISSED_DAY' || kind === 'FIELD_DUTY';
  const needsOut = needsIn || kind === 'MISSED_OUT';
  const ready = !!kind && reason.trim().length >= 5 && (!needsIn || !!inTime) && (!needsOut || !!outTime) && (kind !== 'WRONG_TIMES' || !!inTime || !!outTime);

  return (
    <Modal open={open} title="Ask for a correction" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ready} loading={save.isPending} onClick={() => save.mutate()}>Send for approval</Button></>}>
      <div className="space-y-4">
        <Field label="Day"><Input type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} /></Field>
        {info.isLoading ? <Spinner /> : info.data && (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            {!day ? 'No attendance recorded on this day.' : `Recorded: ${timeText(day.inTime)} – ${day.outTime ? timeText(day.outTime) : date < todayKey() ? 'never ended' : 'still on'}${day.regularized ? ' (already corrected once)' : ''}.`}
          </p>
        )}
        {kinds.length > 0 && (
          <Field label="What happened" group>
            <div className="space-y-2">
              {kinds.map((k) => (
                <label key={k} className={cx('flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm', kind === k ? 'border-brand-400 bg-brand-50' : 'border-slate-200')}>
                  <input type="radio" className="mt-0.5" checked={kind === k} onChange={() => setKind(k)} />
                  <span><span className="font-medium">{KIND[k].label}</span><br /><span className="text-slate-500">{KIND[k].hint}</span></span>
                </label>
              ))}
            </div>
          </Field>
        )}
        {kind && (
          <div className="grid grid-cols-2 gap-3">
            {kind !== 'MISSED_OUT' && <Field label={needsIn ? 'Started at' : 'Right start time'} hint={kind === 'WRONG_TIMES' ? 'Leave empty if it was right' : undefined}><Input type="time" value={inTime} onChange={(e) => setIn(e.target.value)} /></Field>}
            <Field label={needsOut ? 'Ended at' : 'Right end time'} hint={kind === 'WRONG_TIMES' ? 'Leave empty if it was right' : undefined}><Input type="time" value={outTime} onChange={(e) => setOut(e.target.value)} /></Field>
          </div>
        )}
        {kind && <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={kind === 'FIELD_DUTY' ? 'e.g. Site visit at Kottayam, no signal' : 'e.g. Phone battery died'} /></Field>}
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}
