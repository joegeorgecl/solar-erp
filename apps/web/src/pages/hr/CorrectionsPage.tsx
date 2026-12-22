// Attendance corrections waiting for a decision, and the ones already decided.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { get, post } from '../../lib/api';
import { CORRECTION_STATUS, dayText, KIND, timeText, type Correction } from '../../lib/hr';
import { Badge, Button, cx, ErrorText, Field, Input, Modal, Spinner, Table, useToast } from '../../components/ui';
import AttendancePage from '../field/AttendancePage';

type Status = 'PENDING' | 'APPROVED' | 'REJECTED';
interface Row extends Correction { user: { id: string; name: string; employeeCode: string | null }; mine: boolean }
interface List { status: Status; counts: Record<Status, number>; rows: Row[] }

/** What the day showed, and what is asked for, as short text. */
export function requested(c: Correction) {
  if (c.kind === 'MISSED_OUT') return `as recorded – ${timeText(c.outTime)}`;
  if (c.kind === 'WRONG_TIMES') return `${c.inTime ? timeText(c.inTime) : 'as recorded'} – ${c.outTime ? timeText(c.outTime) : 'as recorded'}`;
  return `${timeText(c.inTime)} – ${timeText(c.outTime)}`;
}
export const recorded = (c: Correction) => (c.recordedIn ? `${timeText(c.recordedIn)} – ${c.recordedOut ? timeText(c.recordedOut) : '—'}` : 'nothing');

/** The corrections list sits under the Attendance tabs. */
export default function CorrectionsPage() {
  return <AttendancePage tab="corrections" body={<Corrections />} />;
}

function Corrections() {
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as Status) || 'PENDING';
  const qc = useQueryClient();
  const toast = useToast();
  const [rejecting, setRejecting] = useState<Row | null>(null);
  const [note, setNote] = useState('');
  const q = useQuery({ queryKey: ['corrections', status], queryFn: () => get<List>(`/attendance/corrections?status=${status}`) });
  const refresh = () => ['corrections', 'attendance-daily', 'attendance-period', 'attendance-report'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const approve = useMutation({
    mutationFn: (r: Row) => post(`/attendance/corrections/${r.id}/approve`, {}),
    onSuccess: () => { refresh(); toast('ok', 'Approved. The day is updated.'); },
    onError: (e) => toast('err', e.message),
  });
  const reject = useMutation({
    mutationFn: () => post(`/attendance/corrections/${rejecting!.id}/reject`, { note }),
    onSuccess: () => { refresh(); setRejecting(null); toast('ok', 'Rejected'); },
  });
  const tabs: [Status, string][] = [['PENDING', 'Waiting'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected']];
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Requests to fix a day: a missed day, field duty, a missed check-out or wrong times. Approving one writes the day, marked as regularised.</p>
      <div className="flex gap-2">
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setParams(k === 'PENDING' ? {} : { status: k })}
            className={cx('rounded-full border px-3 py-1 text-sm', status === k ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600 hover:border-slate-300')}>
            {label} <span className="ml-1 tabular-nums text-slate-500">{q.data?.counts[k] ?? '…'}</span>
          </button>
        ))}
      </div>
      <ErrorText error={q.error} />
      {q.isLoading ? <Spinner /> : (
        <Table head={['Employee', 'Day', 'Request', 'Recorded', 'Asked for', 'Reason', status === 'PENDING' ? 'Raised' : 'Decided', '']} empty={!q.data?.rows.length}>
          {q.data?.rows.map((r) => (
            <tr key={r.id} className="align-top">
              <td className="px-4 py-3"><div className="font-medium">{r.user.name}</div>{r.user.employeeCode && <div className="text-xs text-slate-500">{r.user.employeeCode}</div>}</td>
              <td className="whitespace-nowrap px-4 py-3">{dayText(r.date, true)}</td>
              <td className="whitespace-nowrap px-4 py-3">{KIND[r.kind].label}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{recorded(r)}</td>
              <td className="whitespace-nowrap px-4 py-3 font-medium">{requested(r)}</td>
              <td className="max-w-xs px-4 py-3 text-slate-700">{r.reason}</td>
              <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                {status === 'PENDING' ? new Date(r.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : (
                  <>{r.decidedBy}<br />{r.decidedAt && new Date(r.decidedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}{r.decisionNote && <div className="mt-1 max-w-48 whitespace-normal text-slate-600">“{r.decisionNote}”</div>}</>
                )}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right">
                {status === 'PENDING' ? (
                  r.mine ? <span className="text-xs text-slate-500">Your own; someone else decides</span> : (
                    <div className="flex justify-end gap-2">
                      <Button variant="secondary" loading={approve.isPending && approve.variables?.id === r.id} onClick={() => approve.mutate(r)}><Check className="size-4" /> Approve</Button>
                      <Button variant="ghost" onClick={() => { setNote(''); reject.reset(); setRejecting(r); }}><X className="size-4" /> Reject</Button>
                    </div>
                  )
                ) : <Badge color={CORRECTION_STATUS[r.status].color}>{CORRECTION_STATUS[r.status].label}</Badge>}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!rejecting} title="Reject correction" onClose={() => setRejecting(null)}
        footer={<><Button variant="secondary" onClick={() => setRejecting(null)}>Cancel</Button><Button variant="danger" disabled={note.trim().length < 3} loading={reject.isPending} onClick={() => reject.mutate()}>Reject</Button></>}>
        {rejecting && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">{rejecting.user.name}, {dayText(rejecting.date, true)}: {KIND[rejecting.kind].label.toLowerCase()}, asked for {requested(rejecting)}.</p>
            <Field label="Why (they will see this)"><Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. No visit or call logged that day" /></Field>
            <ErrorText error={reject.error} />
          </div>
        )}
      </Modal>
    </div>
  );
}
