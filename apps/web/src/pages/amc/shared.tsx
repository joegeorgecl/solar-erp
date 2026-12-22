import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Paperclip, Search, X } from 'lucide-react';
import { Photo } from '../../components/field';
import { Button, ErrorText, Field, Input, Modal, Select, cx, useToast } from '../../components/ui';
import { get, post } from '../../lib/api';
import { openFile, uploadDocument } from '../../lib/field';
import { AMC_STATUS, useAmcMeta, type Priority, type SiteRef } from '../../lib/amc';
import { shortDate } from '../../lib/ops';

/** After a ticket or contract changes, every after-sales list may need fresh numbers. */
export function useAmcRefresh() {
  const qc = useQueryClient();
  return () => ['amc-tickets', 'amc-ticket', 'amc-contracts', 'amc-contract', 'amc-projects', 'amc-project', 'amc-mine', 'amc-settings', 'amc-meta'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

/** Stored files: photos as thumbnails, PDFs as links. */
export function Files({ keys, onRemove }: { keys: string[]; onRemove?: (k: string) => void }) {
  if (!keys.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {keys.map((k, i) => k.endsWith('.pdf') ? (
        <div key={k} className="relative">
          <button type="button" onClick={() => openFile(k)} className="flex size-20 flex-col items-center justify-center gap-1 rounded-lg bg-slate-100 text-xs text-slate-600 hover:bg-slate-200">
            <FileText className="size-5" /> PDF {i + 1}
          </button>
          {onRemove && <button type="button" aria-label="Remove file" onClick={() => onRemove(k)} className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-800 p-0.5 text-white"><X className="size-3" /></button>}
        </div>
      ) : <Photo key={k} k={k} onRemove={onRemove && (() => onRemove(k))} />)}
    </div>
  );
}

/** "Add file" button that uploads photos or PDFs as ticket files, up to `max`. */
export function AddFiles({ keys, onChange, max = 10 }: { keys: string[]; onChange: (k: string[]) => void; max?: number }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    const added: string[] = [];
    try {
      for (const f of [...files].slice(0, max - keys.length)) added.push(await uploadDocument(f, 'ticket'));
    } catch (e) {
      toast('err', (e as Error).message);
    }
    onChange([...keys, ...added]);
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <Files keys={keys} onRemove={(k) => onChange(keys.filter((x) => x !== k))} />
      {keys.length < max && (
        <label className={cx('inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50', busy && 'pointer-events-none opacity-60')}>
          <Paperclip className="size-4" /> {busy ? 'Uploading…' : 'Add file'}
          <input type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
        </label>
      )}
    </div>
  );
}

/** Search a site by customer name, phone, project code or city. */
export function SitePicker({ value, onChange, completedOnly, autoFocus }: { value: SiteRef | null; onChange: (s: SiteRef | null) => void; completedOnly?: boolean; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const qs = new URLSearchParams({ ...(debounced && { q: debounced }), ...(completedOnly && { tab: 'completed' }) });
  const { data, isFetching } = useQuery({ queryKey: ['amc-sites', qs.toString()], queryFn: () => get<SiteRef[]>(`/amc/sites?${qs}`), enabled: !value });
  if (value) {
    const amc = value.amcs[0];
    return (
      <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
        <div>
          <div className="font-medium">{value.name} <span className="font-normal text-slate-500">· {value.code}</span></div>
          <div className="text-xs text-slate-500">{[value.phone, value.city].filter(Boolean).join(' · ')}{amc && <> · AMC {amc.code} {amc.status === 'PLANNED' ? '(starts on completion)' : `until ${shortDate(amc.endDate, true)}`}</>}</div>
        </div>
        <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => onChange(null)}>Change</button>
      </div>
    );
  }
  return (
    <div>
      <div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input autoFocus={autoFocus} className="pl-9" placeholder="Customer name, phone, site or project code" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200">
        {data?.map((s) => (
          <button type="button" key={s.id} onClick={() => onChange(s)} className="block w-full border-b border-slate-100 px-3 py-2 text-left text-sm last:border-0 hover:bg-slate-50">
            <span className="font-medium">{s.name}</span> <span className="text-slate-500">· {s.code}</span>
            <div className="text-xs text-slate-500">{[s.phone, s.city, s.status === 'COMPLETED' ? 'Completed' : 'Project running'].filter(Boolean).join(' · ')}{s.amcs[0] && ` · ${AMC_STATUS[s.amcs[0].status].label === 'Active' ? 'AMC active' : AMC_STATUS[s.amcs[0].status].label}`}</div>
          </button>
        ))}
        {data && !data.length && <p className="px-3 py-2 text-sm text-slate-500">{isFetching ? 'Searching…' : completedOnly ? 'No completed project matches.' : 'No site matches.'}</p>}
      </div>
      {completedOnly && <p className="mt-1 text-xs text-slate-500">Only customers whose project is completed are listed. Plan an AMC on a running project from its Service tab.</p>}
    </div>
  );
}

/** Raise a service ticket or log a complaint; one form with two tabs, like the phone desk works. */
export function RaiseTicketModal({ open, onClose, complaint: startAsComplaint = false, site: fixedSite }: { open: boolean; onClose: () => void; complaint?: boolean; site?: SiteRef | null }) {
  const { data: meta } = useAmcMeta();
  const nav = useNavigate();
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [complaint, setComplaint] = useState(startAsComplaint);
  const [site, setSite] = useState<SiteRef | null>(fixedSite ?? null);
  const blank = (c: boolean) => ({ typeKey: c ? 'complaint' : '', issueKey: '', priority: 'MEDIUM' as Priority, source: c ? 'call' : 'office', summary: '', details: '', callerName: '', callerPhone: '', dueDate: '' });
  const [f, setF] = useState(blank(startAsComplaint));
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => { if (open) { setComplaint(startAsComplaint); setF(blank(startAsComplaint)); setFiles([]); setSite(fixedSite ?? null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const switchTab = (c: boolean) => { setComplaint(c); setF((x) => ({ ...x, typeKey: c ? 'complaint' : x.typeKey === 'complaint' ? '' : x.typeKey, source: c ? 'call' : 'office' })); };
  const save = useMutation({
    mutationFn: () => post<{ id: string; code: string; isRepeat: boolean }>('/amc/tickets', {
      projectId: site!.id, isComplaint: complaint, typeKey: f.typeKey, issueKey: f.issueKey || null, priority: f.priority, source: f.source, summary: f.summary,
      details: f.details || null, callerName: f.callerName || null, callerPhone: f.callerPhone || null, dueDate: f.dueDate || null, files,
    }),
    onSuccess: (r) => {
      refresh();
      toast('ok', r.isRepeat ? `${r.code} logged. This site complained recently, so it is marked as a repeat.` : `${r.code} ${complaint ? 'logged' : 'raised'}`);
      onClose();
      nav(`/amc/tickets/${r.id}`);
    },
  });
  const types = meta?.types.filter((t) => t.active) ?? [];
  const ok = site && f.typeKey && f.summary.trim().length >= 3;
  return (
    <Modal open={open} wide title={complaint ? 'Log a customer complaint' : 'Raise a service ticket'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ok} loading={save.isPending} onClick={() => save.mutate()}>{complaint ? 'Log complaint' : 'Raise ticket'}</Button></>}>
      <div className="space-y-4">
        <div className="inline-flex rounded-lg bg-slate-100 p-1 text-sm">
          {([[false, 'Service ticket'], [true, 'Customer complaint']] as const).map(([c, l]) => (
            <button key={l} type="button" onClick={() => switchTab(c)} className={cx('rounded-md px-3 py-1 font-medium', complaint === c ? 'bg-white shadow-sm' : 'text-slate-500')}>{l}</button>
          ))}
        </div>
        <Field label="Customer site">{fixedSite ? <div className="text-sm font-medium">{fixedSite.name} · {fixedSite.code}</div> : <SitePicker value={site} onChange={setSite} autoFocus />}</Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Type"><Select value={f.typeKey} onChange={(e) => set('typeKey', e.target.value)}><option value="">Choose…</option>{types.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</Select></Field>
          <Field label="Priority"><Select value={f.priority} onChange={(e) => set('priority', e.target.value)}>{['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((p) => <option key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</option>)}</Select></Field>
          <Field label="Received via"><Select value={f.source} onChange={(e) => set('source', e.target.value)}><option value="call">Inbound call</option><option value="office">Office</option></Select></Field>
        </div>
        <Field label="Issue category"><Select value={f.issueKey} onChange={(e) => set('issueKey', e.target.value)}><option value="">Choose…</option>{meta?.issues.filter((t) => t.active).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</Select></Field>
        <Field label="Summary"><Input value={f.summary} maxLength={200} placeholder={complaint ? 'e.g. Inverter shows grid fault since Monday' : 'e.g. Panel cleaning before monsoon'} onChange={(e) => set('summary', e.target.value)} /></Field>
        <Field label="Details"><textarea className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" rows={3} maxLength={2000} placeholder="What the customer said, what they have tried, best time to visit" value={f.details} onChange={(e) => set('details', e.target.value)} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Caller name (if not the customer)"><Input value={f.callerName} maxLength={80} onChange={(e) => set('callerName', e.target.value)} /></Field>
          <Field label="Caller phone"><Input value={f.callerPhone} maxLength={20} onChange={(e) => set('callerPhone', e.target.value)} /></Field>
          <Field label="Due by (optional)"><Input type="date" value={f.dueDate} onChange={(e) => set('dueDate', e.target.value)} /></Field>
        </div>
        <Field label="Attachments (optional)" hint="Photos or PDFs that show the issue, up to 10."><AddFiles keys={files} onChange={setFiles} /></Field>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}
