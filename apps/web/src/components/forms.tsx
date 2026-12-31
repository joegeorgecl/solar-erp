// Filling and viewing the forms a company designs (site survey, service checklist).
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, ClipboardList, Eraser, PenLine, Video, X } from 'lucide-react';
import { get, post } from '../lib/api';
import { isAnswered, progress, uploadFormPhoto, uploadSignature, uploadVideo, videoLink, type Answers, type FormField, type FormResponse, type FormsState } from '../lib/forms';
import { Photo } from './field';
import { Badge, Button, cx, ErrorText, Field, fmtDate, Input, Modal, Select, Spinner, useToast } from './ui';

const textarea = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

/**
 * The forms for one visit or ticket: which to fill, how far each is, and buttons to fill or view.
 * `base` is the visit or ticket URL, e.g. /sales/visits/<id>.
 */
export function FormsPanel({ base, emptyText, title }: { base: string; emptyText?: string; title?: string }) {
  const { data, isLoading } = useQuery({ queryKey: ['forms', base], queryFn: () => get<FormsState>(`${base}/forms`) });
  const [filling, setFilling] = useState<{ templateId: string; name: string; fields: FormField[]; answers: Answers } | null>(null);
  const [viewing, setViewing] = useState<FormResponse | null>(null);
  if (isLoading || !data) return <Spinner />;

  const rows = [
    ...data.templates.map((t) => ({ t, r: data.responses.find((x) => x.templateId === t.id) })),
    // filled with a form that has since been turned off
    ...data.responses.filter((r) => !data.templates.some((t) => t.id === r.templateId)).map((r) => ({ t: null, r })),
  ];
  // With a title, the panel only shows when there is a form; otherwise it says there is none.
  if (!rows.length) return title ? null : <p className="text-sm text-slate-500">{emptyText ?? 'No forms are set up for this.'}</p>;

  return (
    <div className="space-y-2">
      {title && <div className="text-sm font-medium text-slate-700">{title}</div>}
      {rows.map(({ t, r }) => {
        const fields = r?.fields ?? t!.fields;
        const p = progress(t?.fields ?? fields, r?.answers ?? {});
        return (
          <div key={t?.id ?? r!.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5">
            <ClipboardList className="size-5 shrink-0 text-slate-400" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 font-medium">
                {t?.name ?? r!.name}
                {t?.required && <Badge color="amber">Required</Badge>}
              </div>
              <div className="text-xs text-slate-500">
                {!r ? 'Not started' : r.complete ? <span className="text-emerald-700">Complete</span> : `${p.done} of ${p.total} answered`}
                {r && <> · {r.filledBy?.name ?? 'Someone'}, {fmtDate(r.updatedAt)}</>}
              </div>
            </div>
            {r && <Button variant="secondary" onClick={() => setViewing(r)}>View</Button>}
            {t && data.canFill && (
              <Button variant={r?.complete ? 'secondary' : 'primary'} onClick={() => setFilling({ templateId: t.id, name: t.name, fields: t.fields, answers: r?.answers ?? {} })}>
                {!r ? 'Fill in' : r.complete ? 'Edit' : 'Continue'}
              </Button>
            )}
          </div>
        );
      })}
      {filling && <FormFillModal base={base} {...filling} onClose={() => setFilling(null)} />}
      {viewing && <FormViewModal response={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** Fills one form. Saving a half-done form is fine; required answers are listed until they are in. */
function FormFillModal({ base, templateId, name, fields, answers: initial, onClose }: { base: string; templateId: string; name: string; fields: FormField[]; answers: Answers; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [answers, setAnswers] = useState<Answers>(() => Object.fromEntries(fields.map((f) => [f.key, f.type === 'NUMBER' && typeof initial[f.key] === 'number' ? String(initial[f.key]) : initial[f.key]])));
  const [busy, setBusy] = useState(0);
  const set = (k: string, v: unknown) => setAnswers((a) => ({ ...a, [k]: v }));
  const p = progress(fields, answers);
  const save = useMutation({
    mutationFn: () => post<FormResponse>(`${base}/forms/${templateId}`, {
      answers: Object.fromEntries(Object.entries(answers).filter(([, v]) => isAnswered(v)).map(([k, v]) => {
        const f = fields.find((x) => x.key === k);
        return [k, f?.type === 'NUMBER' ? Number(String(v).replace(/,/g, '')) : v];
      })),
    }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['forms'] });
      qc.invalidateQueries({ queryKey: ['lead-forms'] });
      qc.invalidateQueries({ queryKey: ['project'] });
      toast('ok', r.complete ? `${name} saved` : `${name} saved. Some required answers are still empty.`);
      onClose();
    },
  });

  return (
    <Modal open wide title={name} onClose={onClose}
      footer={<>
        <span className="mr-auto self-center text-sm text-slate-500">{p.done} of {p.total} answered</span>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button loading={save.isPending} disabled={busy > 0} onClick={() => save.mutate()}>{busy > 0 ? 'Uploading…' : 'Save'}</Button>
      </>}>
      <div className="space-y-4">
        {fields.map((f) => f.type === 'HEADING'
          ? <h3 key={f.key} className="border-b border-slate-200 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{f.label}</h3>
          : (
            <Field key={f.key} label={f.label + (f.required ? ' *' : '') + (f.unit ? ` (${f.unit})` : '')} hint={f.hint} group={f.type === 'YES_NO' || f.type === 'CHOICE' || f.type === 'MULTI'}>
              <AnswerInput f={f} value={answers[f.key]} onChange={(v) => set(f.key, v)} onBusy={(d) => setBusy((b) => b + d)} />
            </Field>
          ))}
      </div>
      {p.missing.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Still to answer: {p.missing.join(', ')}</p>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

function Pill({ on, children, onClick }: { on: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cx('rounded-lg border px-3 py-1.5 text-sm', on ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-slate-300 text-slate-700 hover:bg-slate-50')}>
      {children}
    </button>
  );
}

function AnswerInput({ f, value, onChange, onBusy }: { f: FormField; value: unknown; onChange: (v: unknown) => void; onBusy: (d: number) => void }) {
  const toast = useToast();
  switch (f.type) {
    case 'TEXT': return <Input value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} maxLength={500} />;
    case 'LONG_TEXT': return <textarea rows={3} className={textarea} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} maxLength={3000} />;
    case 'NUMBER': return <Input inputMode="decimal" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
    case 'DATE': return <Input type="date" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
    case 'YES_NO':
      return <div className="flex gap-2">{[true, false].map((b) => <Pill key={String(b)} on={value === b} onClick={() => onChange(value === b ? null : b)}>{b ? 'Yes' : 'No'}</Pill>)}</div>;
    case 'CHOICE':
      return f.options!.length > 6
        ? <Select value={String(value ?? '')} onChange={(e) => onChange(e.target.value || null)}><option value="">—</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</Select>
        : <div className="flex flex-wrap gap-2">{f.options!.map((o) => <Pill key={o} on={value === o} onClick={() => onChange(value === o ? null : o)}>{o}</Pill>)}</div>;
    case 'MULTI': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return <div className="flex flex-wrap gap-2">{f.options!.map((o) => <Pill key={o} on={list.includes(o)} onClick={() => onChange(list.includes(o) ? list.filter((x) => x !== o) : [...list, o])}>{o}</Pill>)}</div>;
    }
    case 'PHOTO': {
      const keys = Array.isArray(value) ? (value as string[]) : [];
      const add = async (files: FileList | null) => {
        if (!files?.length) return;
        onBusy(1);
        const added: string[] = [];
        try {
          for (const file of [...files].slice(0, 10 - keys.length)) added.push(await uploadFormPhoto(file));
        } catch (e) {
          toast('err', (e as Error).message);
        }
        onChange([...keys, ...added]);
        onBusy(-1);
      };
      return (
        <div className="space-y-2">
          {keys.length > 0 && <div className="flex flex-wrap gap-2">{keys.map((k) => <Photo key={k} k={k} onRemove={() => onChange(keys.filter((x) => x !== k))} />)}</div>}
          {keys.length < 10 && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <Camera className="size-4" /> Add photo
              <input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
            </label>
          )}
        </div>
      );
    }
    case 'VIDEO': return <VideoInput value={typeof value === 'string' ? value : null} onChange={onChange} onBusy={onBusy} />;
    case 'SIGNATURE': return <SignatureInput value={typeof value === 'string' ? value : null} onChange={onChange} onBusy={onBusy} />;
    default: return null;
  }
}

/** One video: record or pick it, watch it go up piece by piece, then play it back. */
function VideoInput({ value, onChange, onBusy }: { value: string | null; onChange: (v: string | null) => void; onBusy: (d: number) => void }) {
  const toast = useToast();
  const [pct, setPct] = useState<number | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    onBusy(1);
    setPct(0);
    try {
      onChange(await uploadVideo(file, setPct));
    } catch (e) {
      toast('err', (e as Error).message);
    }
    setPct(null);
    onBusy(-1);
  };
  if (pct !== null) {
    return (
      <div className="space-y-1.5">
        <div className="text-sm text-slate-600">Uploading the video… {Math.round(pct * 100)}%</div>
        <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${Math.max(3, pct * 100)}%` }} /></div>
        <div className="text-xs text-slate-500">Keep this page open until it finishes.</div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {value && (
        <div className="relative inline-block">
          <VideoPlayer k={value} />
          <button type="button" onClick={() => onChange(null)} aria-label="Remove the video" className="absolute right-1.5 top-1.5 rounded-full bg-slate-900/60 p-1 text-white hover:bg-slate-900/80"><X className="size-3.5" /></button>
        </div>
      )}
      <label className="flex w-fit cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
        <Video className="size-4" /> {value ? 'Replace video' : 'Record or add video'}
        <input type="file" accept="video/mp4,video/quicktime,video/webm,video/*" capture="environment" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      <div className="text-xs text-slate-500">Up to 200 MB: about 1½ minutes at 1080p. Lower the camera quality for a longer walk-round.</div>
    </div>
  );
}

/** Plays a stored video; it streams, so it can start before the whole file has arrived. */
export function VideoPlayer({ k }: { k: string }) {
  const { data: url, isError } = useQuery({ queryKey: ['video-link', k], queryFn: () => videoLink(k), staleTime: 90 * 60_000 });
  if (isError) return <span className="text-sm text-red-600">Could not load the video</span>;
  if (!url) return <div className="grid h-40 w-full max-w-sm place-items-center rounded-lg bg-slate-100 text-xs text-slate-500">Loading video…</div>;
  return <video src={url} controls preload="metadata" playsInline className="max-h-80 w-full max-w-sm rounded-lg bg-black" />;
}

/** Signing with a finger or the mouse. The drawing is uploaded as a picture when "Use this signature" is pressed. */
function SignatureInput({ value, onChange, onBusy }: { value: string | null; onChange: (v: string | null) => void; onBusy: (d: number) => void }) {
  const toast = useToast();
  const [signing, setSigning] = useState(!value);
  const [drawn, setDrawn] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!signing || !c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.offsetWidth, c.offsetHeight);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f172a';
    setDrawn(false);
  }, [signing]);

  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const move = (e: React.PointerEvent) => {
    if (!last.current) return;
    const ctx = canvas.current!.getContext('2d')!;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    setDrawn(true);
  };
  const use = async () => {
    onBusy(1);
    try {
      onChange(await uploadSignature(canvas.current!.toDataURL('image/png')));
      setSigning(false);
    } catch (e) {
      toast('err', (e as Error).message);
    }
    onBusy(-1);
  };

  if (!signing && value) {
    return (
      <div className="flex items-end gap-3">
        <Photo k={value} />
        <Button variant="secondary" onClick={() => setSigning(true)}><PenLine className="size-4" /> Sign again</Button>
        <Button variant="secondary" onClick={() => onChange(null)}>Remove</Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <canvas ref={canvas} aria-label="Signature pad" className="h-36 w-full touch-none rounded-lg border border-dashed border-slate-400 bg-white"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); last.current = point(e); }}
        onPointerMove={move} onPointerUp={() => { last.current = null; }} onPointerLeave={() => { last.current = null; }} />
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => { setSigning(false); setTimeout(() => setSigning(true)); }}><Eraser className="size-4" /> Clear</Button>
        <Button variant="secondary" disabled={!drawn} onClick={use}>Use this signature</Button>
        {value && <Button variant="secondary" onClick={() => setSigning(false)}>Keep the old one</Button>}
      </div>
    </div>
  );
}

/** A filled form, read-only. */
export function FormView({ response }: { response: FormResponse }) {
  const a = response.answers;
  return (
    <dl className="space-y-3 text-sm">
      {response.fields.map((f) => {
        if (f.type === 'HEADING') return <h3 key={f.key} className="border-b border-slate-200 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{f.label}</h3>;
        const v = a[f.key];
        let shown: React.ReactNode;
        if (!isAnswered(v)) shown = <span className="text-slate-400">—</span>;
        else if (f.type === 'YES_NO') shown = v ? 'Yes' : 'No';
        else if (f.type === 'MULTI') shown = (v as string[]).join(', ');
        else if (f.type === 'NUMBER') shown = `${Number(v).toLocaleString('en-IN')}${f.unit ? ' ' + f.unit : ''}`;
        else if (f.type === 'DATE') shown = new Date(String(v)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        else if (f.type === 'PHOTO') shown = <div className="flex flex-wrap gap-2">{(v as string[]).map((k) => <Photo key={k} k={k} />)}</div>;
        else if (f.type === 'SIGNATURE') shown = <Photo k={String(v)} />;
        else if (f.type === 'VIDEO') shown = <VideoPlayer k={String(v)} />;
        else shown = <span className="whitespace-pre-wrap">{String(v)}</span>;
        return (
          <div key={f.key} className="grid gap-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
            <dt className="text-slate-500">{f.label}</dt>
            <dd className="font-medium text-slate-900">{shown}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function FormViewModal({ response, onClose }: { response: FormResponse; onClose: () => void }) {
  return (
    <Modal open wide title={response.name} onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <p className="flex items-center gap-1.5 text-sm text-slate-500">
        {response.complete && <CheckCircle2 className="size-4 text-emerald-600" />}
        {response.complete ? 'Complete' : 'Not finished'} · filled by {response.filledBy?.name ?? 'someone'}, last saved {fmtDate(response.updatedAt)}
      </p>
      <FormView response={response} />
    </Modal>
  );
}
