// Where a manager designs the forms: site survey forms (Sales settings) and service forms (AMC settings).
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ClipboardList, Pencil, Plus, Trash2 } from 'lucide-react';
import { del, get, patch, post } from '../lib/api';
import { FIELD_TYPES, type FormField, type FormFieldType, type FormTemplate } from '../lib/forms';
import { Badge, Button, Card, CheckList, ErrorText, Field, Input, Modal, Select, Spinner, cx, useToast } from './ui';

type Row = FormField & { optionsText: string; id: number };
let nextId = 1;
const toRow = (f: FormField): Row => ({ ...f, optionsText: (f.options ?? []).join('\n'), id: nextId++ });

type Applies = 'SURVEY' | 'SERVICE' | 'QC';
const WHEN: Record<Applies, string> = { SURVEY: 'checking out of the visit', SERVICE: 'the ticket is closed', QC: 'the step is marked done' };

export function FormTemplates({ appliesTo, types }: { appliesTo: Applies; types?: { key: string; name: string }[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ['form-templates', appliesTo], queryFn: () => get<FormTemplate[]>(`/forms/templates?appliesTo=${appliesTo}`) });
  const [editing, setEditing] = useState<FormTemplate | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => del(`/forms/templates/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['form-templates'] }); toast('ok', 'Form deleted'); },
    onError: (e) => toast('err', (e as Error).message),
  });

  if (!data) return <Spinner />;
  const typeName = (k: string) => types?.find((t) => t.key === k)?.name ?? k;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-500">
          {appliesTo === 'SURVEY'
            ? 'Filled in on the phone during a site survey visit (a visit whose purpose has "survey" in it), after checking in. The filled forms show on the lead under Tools → Site survey.'
            : appliesTo === 'SERVICE' ? 'Filled in by the technician on a service ticket. A form can be limited to some ticket types.'
            : 'Quality checklists filled in on a project step, such as the installation or the final quality check. Pick the steps each one is for.'}
          {' '}A required {appliesTo === 'QC' ? 'checklist' : 'form'} must be complete before {WHEN[appliesTo]}.
        </p>
        <Button onClick={() => setEditing('new')}><Plus className="size-4" /> {appliesTo === 'QC' ? 'New checklist' : 'New form'}</Button>
      </div>
      {!data.length && <Card className="p-6 text-center text-sm text-slate-500">No forms yet.</Card>}
      {data.map((t) => {
        const questions = t.fields.filter((f) => f.type !== 'HEADING').length;
        return (
          <Card key={t.id} className={cx('flex flex-wrap items-center gap-3 p-4', !t.active && 'opacity-60')}>
            <ClipboardList className="size-5 text-slate-400" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 font-medium">
                {t.name}
                {t.required && <Badge color="amber">Required</Badge>}
                {!t.active && <Badge>Off</Badge>}
              </div>
              <div className="text-xs text-slate-500">
                {questions} question{questions === 1 ? '' : 's'} · filled {t.used} time{t.used === 1 ? '' : 's'}
                {appliesTo === 'SERVICE' && <> · {t.typeKeys.length ? t.typeKeys.map(typeName).join(', ') : 'all ticket types'}</>}
                {appliesTo === 'QC' && <> · on {t.typeKeys.length ? t.typeKeys.map(typeName).join(', ') : <span className="text-amber-700">no step</span>}</>}
              </div>
            </div>
            <Button variant="secondary" onClick={() => setEditing(t)}><Pencil className="size-4" /> Edit</Button>
            {t.used === 0 && <Button variant="secondary" aria-label={`Delete ${t.name}`} loading={remove.isPending && remove.variables === t.id} onClick={() => confirm(`Delete the form "${t.name}"?`) && remove.mutate(t.id)}><Trash2 className="size-4" /></Button>}
          </Card>
        );
      })}
      {editing && <TemplateModal appliesTo={appliesTo} types={types} t={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TemplateModal({ appliesTo, types, t, onClose }: { appliesTo: Applies; types?: { key: string; name: string }[]; t: FormTemplate | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(t?.name ?? '');
  const [required, setRequired] = useState(t?.required ?? false);
  const [active, setActive] = useState(t?.active ?? true);
  const [typeKeys, setTypeKeys] = useState<string[]>(t?.typeKeys ?? []);
  const [rows, setRows] = useState<Row[]>(() => (t?.fields ?? [{ key: '', label: '', type: 'TEXT' as FormFieldType }]).map(toRow));

  const update = (id: number, change: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const move = (i: number, d: -1 | 1) => setRows((rs) => { const c = [...rs]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c; });

  const save = useMutation({
    mutationFn: () => {
      const fields = rows.map(({ id: _id, optionsText, ...f }) => ({
        ...(f.key && { key: f.key }), label: f.label, type: f.type, required: f.required, unit: f.unit, hint: f.hint,
        ...((f.type === 'CHOICE' || f.type === 'MULTI') && { options: optionsText.split('\n').map((o) => o.trim()).filter(Boolean) }),
      }));
      const body = { name, required, active, fields, ...(appliesTo !== 'SURVEY' && { typeKeys }) };
      return t ? patch(`/forms/templates/${t.id}`, body) : post('/forms/templates', { ...body, appliesTo });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['form-templates'] }); qc.invalidateQueries({ queryKey: ['forms'] }); toast('ok', 'Form saved'); onClose(); },
  });

  return (
    <Modal open wide title={t ? `Edit ${t.name}` : appliesTo === 'QC' ? 'New checklist' : 'New form'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!name.trim() || (appliesTo === 'QC' && !typeKeys.length)} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Form name"><Input autoFocus={!t} value={name} onChange={(e) => setName(e.target.value)} placeholder={appliesTo === 'SURVEY' ? 'e.g. Site survey' : appliesTo === 'QC' ? 'e.g. Installation QC' : 'e.g. Cleaning checklist'} /></Field>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Must be complete before {WHEN[appliesTo]}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In use</label>
      </div>
      {appliesTo !== 'SURVEY' && types && (
        <Field label={appliesTo === 'QC' ? 'Project steps' : 'Ticket types'} hint={appliesTo === 'QC' ? 'The checklist is filled in on these steps' : 'Leave all unticked to use it on every ticket type'} group>
          <CheckList columns={2} options={types.map((x) => ({ id: x.key, label: x.name }))} value={typeKeys} onChange={setTypeKeys} />
        </Field>
      )}
      {t && t.used > 0 && <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Forms already filled keep the questions they were filled with. Changes apply from the next time it is filled.</p>}

      <div className="space-y-2">
        <div className="text-sm font-medium text-slate-700">Questions</div>
        {rows.map((r, i) => (
          <div key={r.id} className={cx('space-y-2 rounded-lg border p-3', r.type === 'HEADING' ? 'border-slate-300 bg-slate-50' : 'border-slate-200')}>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-40 shrink-0">
                <Select aria-label="Answer type" value={r.type} onChange={(e) => update(r.id, { type: e.target.value as FormFieldType })}>
                  {FIELD_TYPES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                </Select>
              </div>
              <div className="min-w-48 flex-1"><Input aria-label="Question" placeholder={r.type === 'HEADING' ? 'Section name, e.g. Roof' : 'Question, e.g. Roof type'} value={r.label} onChange={(e) => update(r.id, { label: e.target.value })} /></div>
              {r.type !== 'HEADING' && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={!!r.required} onChange={(e) => update(r.id, { required: e.target.checked })} /> Required</label>}
              <div className="flex">
                <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowUp className="size-4" /></button>
                <button type="button" aria-label="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowDown className="size-4" /></button>
                <button type="button" aria-label="Remove question" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"><Trash2 className="size-4" /></button>
              </div>
            </div>
            {(r.type === 'CHOICE' || r.type === 'MULTI') && (
              <textarea rows={3} aria-label="Options" placeholder={'Options, one per line\nRCC flat\nMetal sheet'} value={r.optionsText} onChange={(e) => update(r.id, { optionsText: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
            )}
            {r.type !== 'HEADING' && (
              <div className="flex flex-wrap gap-2">
                {r.type === 'NUMBER' && <div className="w-32"><Input aria-label="Unit" placeholder="Unit, e.g. kW" value={r.unit ?? ''} onChange={(e) => update(r.id, { unit: e.target.value })} /></div>}
                <div className="min-w-48 flex-1"><Input aria-label="Help text" placeholder="Help text (optional)" value={r.hint ?? ''} onChange={(e) => update(r.id, { hint: e.target.value })} /></div>
              </div>
            )}
          </div>
        ))}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setRows((rs) => [...rs, toRow({ key: '', label: '', type: 'TEXT' })])}><Plus className="size-4" /> Add question</Button>
          <Button variant="secondary" onClick={() => setRows((rs) => [...rs, toRow({ key: '', label: '', type: 'HEADING' })])}><Plus className="size-4" /> Add section heading</Button>
        </div>
      </div>
      <ErrorText error={save.error} />
    </Modal>
  );
}
