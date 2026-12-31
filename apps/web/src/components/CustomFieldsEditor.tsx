import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, Select, Spinner, cx, useToast } from './ui';
import { del, get, patch, post } from '../lib/api';
import { FIELD_TYPES, type CustomFieldDef } from '../lib/sales';

/** Add, edit, order and delete company-defined fields: lead fields in Sales settings, case fields in Documentation settings. */
export function CustomFieldsEditor({ base, queryKey, alsoRefresh = [], formulaVariables, groups = false, intro, requiredLabel, deleteNote }: {
  base: string; queryKey: string; alsoRefresh?: string[]; formulaVariables?: { name: string; label: string }[]; groups?: boolean; intro: string; requiredLabel: string; deleteNote: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const fields = useQuery({ queryKey: [queryKey], queryFn: () => get<CustomFieldDef[]>(base) });
  const [editing, setEditing] = useState<CustomFieldDef | 'new' | null>(null);
  const blank = { label: '', type: 'TEXT' as CustomFieldDef['type'], options: '', required: false, active: true, formula: '', group: '' };
  const [form, setForm] = useState(blank);
  const done = () => { for (const k of [queryKey, ...alsoRefresh]) qc.invalidateQueries({ queryKey: [k] }); };

  const save = useMutation({
    mutationFn: () => {
      const body = {
        label: form.label, type: form.type, options: form.options.split('\n').map((o) => o.trim()).filter(Boolean), required: form.required, active: form.active,
        ...(groups && { group: form.group.trim() }), ...(form.type === 'CALCULATED' && { formula: form.formula }),
      };
      return editing === 'new' ? post(base, body) : patch(`${base}/${(editing as CustomFieldDef).id}`, body);
    },
    onSuccess: () => { setEditing(null); done(); toast('ok', 'Field saved'); },
  });
  const reorder = useMutation({ mutationFn: (ids: string[]) => post(`${base}/reorder`, { ids }), onSuccess: done });
  const remove = useMutation({ mutationFn: (f: CustomFieldDef) => del(`${base}/${f.id}`), onSuccess: () => { done(); toast('ok', 'Field deleted'); } });

  if (fields.isLoading || !fields.data) return <Spinner />;
  const list = fields.data;
  const move = (i: number, dir: -1 | 1) => { const ids = list.map((f) => f.id); [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]]; reorder.mutate(ids); };

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-4">
        <p className="text-sm text-slate-500">{intro}</p>
        <Button onClick={() => { save.reset(); setForm(blank); setEditing('new'); }}><Plus className="size-4" /> Add field</Button>
      </div>
      {!list.length && <Card className="p-10 text-center text-sm text-slate-500">No custom fields yet.</Card>}
      {list.length > 0 && (
        <Card className="divide-y divide-slate-100">
          {list.map((f, i) => (
            <div key={f.id} className={cx('flex items-center gap-3 px-4 py-3', !f.active && 'opacity-60')}>
              <div className="flex flex-col">
                <button aria-label="Move up" disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)} className="text-slate-400 hover:text-slate-700 disabled:opacity-30"><ArrowUp className="size-3.5" /></button>
                <button aria-label="Move down" disabled={i === list.length - 1 || reorder.isPending} onClick={() => move(i, 1)} className="text-slate-400 hover:text-slate-700 disabled:opacity-30"><ArrowDown className="size-3.5" /></button>
              </div>
              <div className="flex-1">
                <div className="font-medium">{f.label}{f.required && <span className="text-red-600"> *</span>}</div>
                <div className="text-xs text-slate-500">{FIELD_TYPES[f.type]}{f.type === 'SELECT' && `: ${f.options.join(', ')}`}{f.type === 'CALCULATED' && <span className="font-mono">: {f.formula}</span>}{f.group && <> · <Badge>{f.group}</Badge></>}</div>
              </div>
              {!f.active && <Badge>hidden</Badge>}
              <Button variant="ghost" title="Edit" onClick={() => { save.reset(); setForm({ label: f.label, type: f.type, options: f.options.join('\n'), required: f.required, active: f.active, formula: f.formula ?? '', group: f.group ?? '' }); setEditing(f); }}><Pencil className="size-4" /></Button>
              <Button variant="ghost" title="Delete" onClick={() => confirm(`Delete the field "${f.label}"? It disappears from forms. ${deleteNote}`) && remove.mutate(f)}><Trash2 className="size-4" /></Button>
            </div>
          ))}
        </Card>
      )}

      <Modal open={!!editing} title={editing === 'new' ? 'New field' : 'Edit field'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
        <Field label="Label"><Input autoFocus value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Roof type" /></Field>
        <Field label="Type" hint={editing !== 'new' ? "The type can't be changed after the field is made." : undefined}>
          <Select disabled={editing !== 'new'} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as CustomFieldDef['type'] })}>
            {Object.entries(FIELD_TYPES).filter(([k]) => k !== 'CALCULATED' || formulaVariables).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        {form.type === 'SELECT' && (
          <Field label="Choices" hint="One per line.">
            <textarea rows={4} value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          </Field>
        )}
        {groups && <Field label="Group" hint="Optional. Fields with the same group show together in a tab, e.g. Proposal details, Order closure.">
          <Input list="field-groups" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} placeholder="More details" />
          <datalist id="field-groups">{[...new Set(['Proposal details', 'Order closure', ...list.map((x) => x.group).filter(Boolean)])].map((g) => <option key={g!} value={g!} />)}</datalist>
        </Field>}
        {form.type === 'CALCULATED' && (
          <Field label="Formula" hint="Numbers, + - * / and brackets. Click a value to add it.">
            <Input className="font-mono" value={form.formula} onChange={(e) => setForm({ ...form, formula: e.target.value })} placeholder="{lead.capacity_kw} * 4" />
            <div className="mt-2 flex flex-wrap gap-1">
              {[...(formulaVariables ?? []), ...list.filter((x) => (x.type === 'NUMBER' || x.type === 'CALCULATED') && x !== editing).map((x) => ({ name: `custom.${x.key}`, label: x.label }))].map((v) => (
                <button key={v.name} type="button" title={`{${v.name}}`} onClick={() => setForm({ ...form, formula: `${form.formula}${form.formula && !form.formula.endsWith(' ') ? ' ' : ''}{${v.name}}` })}
                  className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-600 hover:border-brand-400 hover:text-brand-700">{v.label}</button>
              ))}
            </div>
          </Field>
        )}
        {form.type !== 'CHECKBOX' && form.type !== 'CALCULATED' && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} /> {requiredLabel}</label>
        )}
        {editing !== 'new' && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Show on forms</label>
        )}
        <ErrorText error={save.error} />
      </Modal>
    </>
  );
}

