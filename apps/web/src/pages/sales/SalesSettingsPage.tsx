import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, Shuffle, Star, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CheckList, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { del, get, patch, post, put } from '../../lib/api';
import { proposalOf, type ProposalSettings } from '../../lib/quotes';
import { useKsebSections } from '../../components/kseb';
import { FormTemplates } from '../../components/FormDesigner';
import { STAGE_COLORS, stageColor, useSalesMeta, type CustomFieldDef, type Source, type Stage, type StageKind } from '../../lib/sales';

type Rule = { id: string; name: string; sourceId: string | null; regionId: string | null; userIds: string[]; active: boolean; sortOrder: number };

export default function SalesSettingsPage() {
  const [tab, setTab] = useState<'stages' | 'sources' | 'rules' | 'fields' | 'quotes' | 'closing' | 'kseb' | 'forms'>('stages');
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Sales settings" subtitle="Set up how leads move through your sales process." />
      <div className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
        {([['stages', 'Stages'], ['sources', 'Lead sources'], ['rules', 'Assignment rules'], ['fields', 'Custom fields'], ['quotes', 'Quotes'], ['closing', 'Order closing'], ['forms', 'Survey forms'], ['kseb', 'KSEB sections']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('-mb-px shrink-0 border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
        ))}
      </div>
      {tab === 'stages' ? <Stages /> : tab === 'sources' ? <Sources /> : tab === 'rules' ? <Rules /> : tab === 'fields' ? <CustomFields /> : tab === 'quotes' ? <QuoteSettings /> : tab === 'kseb' ? <KsebSections /> : tab === 'forms' ? <FormTemplates appliesTo="SURVEY" /> : <ClosingSettings />}
    </div>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => { qc.invalidateQueries({ queryKey: ['sales-meta'] }); qc.invalidateQueries({ queryKey: ['leads'] }); };
}

function Stages() {
  const { data: meta } = useSalesMeta();
  const refresh = useRefresh();
  const toast = useToast();
  const [editing, setEditing] = useState<Stage | 'new' | null>(null);
  const [form, setForm] = useState<{ name: string; color: string; kind: StageKind; isDefault: boolean }>({ name: '', color: 'slate', kind: 'OPEN', isDefault: false });

  const save = useMutation({
    mutationFn: () => (editing === 'new' ? post('/sales/stages', form) : patch(`/sales/stages/${(editing as Stage).id}`, form)),
    onSuccess: () => { setEditing(null); refresh(); toast('ok', 'Stage saved'); },
  });
  const reorder = useMutation({ mutationFn: (ids: string[]) => post('/sales/stages/reorder', { ids }), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: (s: Stage) => del(`/sales/stages/${s.id}`),
    onSuccess: () => { refresh(); toast('ok', 'Stage deleted'); },
    onError: (e) => toast('err', (e as Error).message),
  });

  if (!meta) return <Spinner />;
  const stages = meta.stages;
  const move = (i: number, dir: -1 | 1) => {
    const ids = stages.map((s) => s.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    reorder.mutate(ids);
  };

  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-slate-500">Open stages are still being worked. <b>Won</b> and <b>Lost</b> stages close the lead. The ★ stage is where new leads start.</p>
        <Button onClick={() => { save.reset(); setForm({ name: '', color: 'slate', kind: 'OPEN', isDefault: false }); setEditing('new'); }}><Plus className="size-4" /> Add stage</Button>
      </div>
      <Card className="divide-y divide-slate-100">
        {stages.map((s, i) => (
          <div key={s.id} className="flex items-center gap-3 px-4 py-3">
            <div className="flex flex-col">
              <button aria-label="Move up" disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)} className="text-slate-400 hover:text-slate-700 disabled:opacity-30"><ArrowUp className="size-3.5" /></button>
              <button aria-label="Move down" disabled={i === stages.length - 1 || reorder.isPending} onClick={() => move(i, 1)} className="text-slate-400 hover:text-slate-700 disabled:opacity-30"><ArrowDown className="size-3.5" /></button>
            </div>
            <span className={cx('size-3 rounded-full', stageColor(s.color).dot)} />
            <span className="flex-1 font-medium">{s.name}{s.isDefault && <Star className="ml-1.5 inline size-3.5 fill-amber-400 text-amber-400" />}</span>
            {s.kind === 'WON' && <Badge color="green">Won</Badge>}
            {s.kind === 'LOST' && <Badge color="red">Lost</Badge>}
            <Button variant="ghost" title="Edit" onClick={() => { save.reset(); setForm({ name: s.name, color: s.color, kind: s.kind, isDefault: s.isDefault }); setEditing(s); }}><Pencil className="size-4" /></Button>
            <Button variant="ghost" title="Delete" onClick={() => confirm(`Delete stage "${s.name}"?`) && remove.mutate(s)}><Trash2 className="size-4" /></Button>
          </div>
        ))}
      </Card>

      <Modal open={!!editing} title={editing === 'new' ? 'New stage' : 'Edit stage'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
        <Field label="Name"><Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field group label="Colour">
          <div className="flex gap-2">
            {Object.keys(STAGE_COLORS).map((c) => (
              <button key={c} type="button" aria-label={c} onClick={() => setForm({ ...form, color: c })} className={cx('size-8 rounded-full', STAGE_COLORS[c].dot, form.color === c && 'ring-2 ring-slate-900 ring-offset-2')} />
            ))}
          </div>
        </Field>
        <Field label="Type">
          <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as StageKind })}>
            <option value="OPEN">Open: still being worked</option>
            <option value="WON">Won: order closed</option>
            <option value="LOST">Lost: closed without an order</option>
          </Select>
        </Field>
        {form.kind === 'OPEN' && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-brand-600" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />
            New leads start in this stage
          </label>
        )}
        <ErrorText error={save.error} />
      </Modal>
    </>
  );
}

function Sources() {
  const { data: meta } = useSalesMeta();
  const refresh = useRefresh();
  const toast = useToast();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<Source | null>(null);
  const create = useMutation({ mutationFn: () => post('/sales/sources', { name }), onSuccess: () => { setName(''); refresh(); toast('ok', 'Source added'); } });
  const update = useMutation({
    mutationFn: (s: Source) => patch(`/sales/sources/${s.id}`, { name: s.name, active: s.active }),
    onSuccess: () => { setEditing(null); refresh(); },
    onError: (e) => toast('err', (e as Error).message),
  });
  if (!meta) return <Spinner />;
  return (
    <>
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
        <div className="w-72"><Input placeholder="New source, e.g. Exhibition" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <Button type="submit" loading={create.isPending}><Plus className="size-4" /> Add</Button>
      </form>
      <ErrorText error={create.error} />
      <Card className="divide-y divide-slate-100">
        {meta.sources.map((s) => (
          <div key={s.id} className="flex items-center gap-3 px-4 py-3">
            {editing?.id === s.id ? (
              <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); update.mutate(editing); }}>
                <Input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                <Button type="submit">Save</Button>
                <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              </form>
            ) : (
              <>
                <span className={cx('flex-1', !s.active && 'text-slate-400 line-through')}>{s.name}</span>
                <Button variant="ghost" title="Rename" onClick={() => setEditing(s)}><Pencil className="size-4" /></Button>
                <Button variant="secondary" onClick={() => update.mutate({ ...s, active: !s.active })}>{s.active ? 'Hide' : 'Show'}</Button>
              </>
            )}
          </div>
        ))}
      </Card>
      <p className="mt-2 text-xs text-slate-500">Hidden sources stay on existing leads but can't be picked for new ones.</p>
    </>
  );
}

function Rules() {
  const { data: meta } = useSalesMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => get<Rule[]>('/sales/rules') });
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const [form, setForm] = useState({ name: '', sourceId: '', regionId: '', userIds: [] as string[], active: true });
  const done = () => { setEditing(null); qc.invalidateQueries({ queryKey: ['rules'] }); };

  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, sourceId: form.sourceId || null, regionId: form.regionId || null };
      return editing === 'new' ? post('/sales/rules', body) : patch(`/sales/rules/${(editing as Rule).id}`, body);
    },
    onSuccess: () => { done(); toast('ok', 'Rule saved'); },
  });
  const remove = useMutation({ mutationFn: (r: Rule) => del(`/sales/rules/${r.id}`), onSuccess: done });
  const toggle = useMutation({
    mutationFn: (r: Rule) => patch(`/sales/rules/${r.id}`, { name: r.name, sourceId: r.sourceId, regionId: r.regionId, userIds: r.userIds, active: !r.active }),
    onSuccess: done,
  });

  if (!meta || rules.isLoading) return <Spinner />;
  const nameOf = (list: { id: string; name: string }[], id: string | null, any: string) => (id ? list.find((x) => x.id === id)?.name ?? '?' : any);

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-4">
        <p className="text-sm text-slate-500">When a lead is added without picking a person, the best-matching rule hands it to the next person on its list, in turn. A rule for a specific source or region beats an “any” rule.</p>
        <Button onClick={() => { save.reset(); setForm({ name: '', sourceId: '', regionId: '', userIds: [], active: true }); setEditing('new'); }}><Plus className="size-4" /> New rule</Button>
      </div>
      {!rules.data!.length && <Card className="p-10 text-center text-sm text-slate-500">No rules yet. New leads stay unassigned until someone picks them up.</Card>}
      <div className="space-y-3">
        {rules.data!.map((r) => (
          <Card key={r.id} className={cx('flex flex-wrap items-center gap-4 p-4', !r.active && 'opacity-60')}>
            <Shuffle className="size-5 text-brand-600" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{r.name}{!r.active && <Badge color="amber">Paused</Badge>}</div>
              <div className="text-sm text-slate-500">
                {nameOf(meta.sources, r.sourceId, 'Any source')} · {nameOf(meta.regions, r.regionId, 'any region')} → {r.userIds.map((id) => nameOf(meta.users, id, '')).filter(Boolean).join(', ') || 'nobody'}
              </div>
            </div>
            <Button variant="secondary" onClick={() => toggle.mutate(r)}>{r.active ? 'Pause' : 'Resume'}</Button>
            <Button variant="ghost" title="Edit" onClick={() => { save.reset(); setForm({ name: r.name, sourceId: r.sourceId ?? '', regionId: r.regionId ?? '', userIds: r.userIds, active: r.active }); setEditing(r); }}><Pencil className="size-4" /></Button>
            <Button variant="ghost" title="Delete" onClick={() => confirm(`Delete rule "${r.name}"?`) && remove.mutate(r)}><Trash2 className="size-4" /></Button>
          </Card>
        ))}
      </div>

      <Modal open={!!editing} wide title={editing === 'new' ? 'New assignment rule' : 'Edit rule'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save rule</Button></>}>
        <Field label="Rule name"><Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Meta ads to telecallers" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="When the source is">
            <Select value={form.sourceId} onChange={(e) => setForm({ ...form, sourceId: e.target.value })}>
              <option value="">Any source</option>
              {meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="And the region is">
            <Select value={form.regionId} onChange={(e) => setForm({ ...form, regionId: e.target.value })}>
              <option value="">Any region</option>
              {meta.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
        </div>
        <Field group label="Share leads in turn between">
          <CheckList columns={2} options={meta.users.map((u) => ({ id: u.id, label: u.name }))} value={form.userIds} onChange={(userIds) => setForm({ ...form, userIds })} />
        </Field>
        <ErrorText error={save.error} />
      </Modal>
    </>
  );
}

const FIELD_TYPES: Record<CustomFieldDef['type'], string> = { TEXT: 'Text', NUMBER: 'Number', DATE: 'Date', SELECT: 'Dropdown', CHECKBOX: 'Yes / no', CALCULATED: 'Calculated (formula)' };

function CustomFields() {
  const qc = useQueryClient();
  const toast = useToast();
  const fields = useQuery({ queryKey: ['custom-fields'], queryFn: () => get<CustomFieldDef[]>('/sales/fields') });
  const [editing, setEditing] = useState<CustomFieldDef | 'new' | null>(null);
  const { data: meta } = useSalesMeta();
  const blank = { label: '', type: 'TEXT' as CustomFieldDef['type'], options: '', required: false, active: true, formula: '', group: '' };
  const [form, setForm] = useState(blank);
  const done = () => { qc.invalidateQueries({ queryKey: ['custom-fields'] }); qc.invalidateQueries({ queryKey: ['sales-meta'] }); };

  const save = useMutation({
    mutationFn: () => {
      const body = {
        label: form.label, type: form.type, options: form.options.split('\n').map((o) => o.trim()).filter(Boolean), required: form.required, active: form.active,
        group: form.group.trim(), ...(form.type === 'CALCULATED' && { formula: form.formula }),
      };
      return editing === 'new' ? post('/sales/fields', body) : patch(`/sales/fields/${(editing as CustomFieldDef).id}`, body);
    },
    onSuccess: () => { setEditing(null); done(); toast('ok', 'Field saved'); },
  });
  const reorder = useMutation({ mutationFn: (ids: string[]) => post('/sales/fields/reorder', { ids }), onSuccess: done });
  const remove = useMutation({ mutationFn: (f: CustomFieldDef) => del(`/sales/fields/${f.id}`), onSuccess: () => { done(); toast('ok', 'Field deleted'); } });

  if (fields.isLoading || !fields.data) return <Spinner />;
  const list = fields.data;
  const move = (i: number, dir: -1 | 1) => { const ids = list.map((f) => f.id); [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]]; reorder.mutate(ids); };

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-4">
        <p className="text-sm text-slate-500">Extra things you record about each lead, such as consumer number or Aadhaar number. Give fields a group to show them as tabs on the lead; the group "Order closure" also shows in the lead's Tools. Calculated fields work out a number from a formula.</p>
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
              <Button variant="ghost" title="Delete" onClick={() => confirm(`Delete the field "${f.label}"? It disappears from forms. Values already saved on leads are kept but hidden.`) && remove.mutate(f)}><Trash2 className="size-4" /></Button>
            </div>
          ))}
        </Card>
      )}

      <Modal open={!!editing} title={editing === 'new' ? 'New field' : 'Edit field'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
        <Field label="Label"><Input autoFocus value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Roof type" /></Field>
        <Field label="Type" hint={editing !== 'new' ? "The type can't be changed after the field is made." : undefined}>
          <Select disabled={editing !== 'new'} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as CustomFieldDef['type'] })}>
            {Object.entries(FIELD_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        {form.type === 'SELECT' && (
          <Field label="Choices" hint="One per line.">
            <textarea rows={4} value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          </Field>
        )}
        <Field label="Group" hint="Optional. Fields with the same group show together in a tab, e.g. Proposal details, Order closure.">
          <Input list="field-groups" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} placeholder="More details" />
          <datalist id="field-groups">{[...new Set(['Proposal details', 'Order closure', ...list.map((x) => x.group).filter(Boolean)])].map((g) => <option key={g!} value={g!} />)}</datalist>
        </Field>
        {form.type === 'CALCULATED' && (
          <Field label="Formula" hint="Numbers, + - * / and brackets. Click a value to add it.">
            <Input className="font-mono" value={form.formula} onChange={(e) => setForm({ ...form, formula: e.target.value })} placeholder="{lead.capacity_kw} * 4" />
            <div className="mt-2 flex flex-wrap gap-1">
              {[...(meta?.formulaVariables ?? []), ...list.filter((x) => (x.type === 'NUMBER' || x.type === 'CALCULATED') && x !== editing).map((x) => ({ name: `custom.${x.key}`, label: x.label }))].map((v) => (
                <button key={v.name} type="button" title={`{${v.name}}`} onClick={() => setForm({ ...form, formula: `${form.formula}${form.formula && !form.formula.endsWith(' ') ? ' ' : ''}{${v.name}}` })}
                  className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-600 hover:border-brand-400 hover:text-brand-700">{v.label}</button>
              ))}
            </div>
          </Field>
        )}
        {form.type !== 'CHECKBOX' && form.type !== 'CALCULATED' && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} /> Required for new leads</label>
        )}
        {editing !== 'new' && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Show on forms</label>
        )}
        <ErrorText error={save.error} />
      </Modal>
    </>
  );
}

function QuoteSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['quote-settings'], queryFn: () => get<{ quoteTerms: string | null; quoteValidityDays: number; proposalSettings: Partial<ProposalSettings> }>('/sales/quote-settings') });
  const [form, setForm] = useState<{ quoteTerms: string; quoteValidityDays: string; proposal: ProposalSettings } | null>(null);
  const save = useMutation({
    mutationFn: () => patch('/sales/quote-settings', { quoteTerms: form!.quoteTerms, quoteValidityDays: Number(form!.quoteValidityDays), proposal: form!.proposal }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quote-settings'] }); toast('ok', 'Quote settings saved'); },
  });
  if (!q.data) return <Spinner />;
  const f = form ?? { quoteTerms: q.data.quoteTerms ?? '', quoteValidityDays: String(q.data.quoteValidityDays), proposal: proposalOf(q.data.proposalSettings) };
  const setP = (patchP: Partial<ProposalSettings>) => setForm({ ...f, proposal: { ...f.proposal, ...patchP } });
  const area = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100';
  return (
    <Card className="space-y-4 p-5">
      <div className="w-48">
        <Field label="Quotes are valid for (days)"><Input type="number" min={1} max={365} value={f.quoteValidityDays} onChange={(e) => setForm({ ...f, quoteValidityDays: e.target.value })} /></Field>
      </div>
      <Field label="Default terms & conditions" hint="Filled into every new quote. Salespeople can still change them per quote.">
        <textarea rows={10} value={f.quoteTerms} onChange={(e) => setForm({ ...f, quoteTerms: e.target.value })}
          placeholder={'1. 50% advance with order, balance before installation.\n2. Prices include installation.\n3. Warranty as per manufacturer.'}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
      </Field>
      <div className="border-t border-slate-100 pt-4">
        <h3 className="text-sm font-semibold">Proposal layout</h3>
        <p className="mb-3 text-sm text-slate-500">What the printed quote shows besides the price list.</p>
        <div className="space-y-4">
          <Field label="Cover note" hint="Printed under the customer's details, above the items.">
            <textarea rows={3} value={f.proposal.intro} onChange={(e) => setP({ intro: e.target.value })} placeholder="Thank you for considering us for your rooftop solar system. Here is our proposal…" className={area} />
          </Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={f.proposal.showFigures} onChange={(e) => setP({ showFigures: e.target.checked })} /> Show expected generation and KSEB charges (when the quote has them)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={f.proposal.showSubsidy} disabled={!f.proposal.showFigures} onChange={(e) => setP({ showSubsidy: e.target.checked })} /> Show expected subsidy and the cost after subsidy</label>
          <Field label="Warranty"><textarea rows={3} value={f.proposal.warranty} onChange={(e) => setP({ warranty: e.target.value })} placeholder={'Panels: 25 years performance, 12 years product\nInverter: 5 years\nWorkmanship: 5 years'} className={area} /></Field>
          <Field label="Payment details"><textarea rows={3} value={f.proposal.bank} onChange={(e) => setP({ bank: e.target.value })} placeholder={'Bank, account name, account number, IFSC, UPI ID'} className={area} /></Field>
        </div>
      </div>
      <p className="text-sm text-slate-500">Discount limits are set per role, under Settings → Roles. Quote numbers are set under Settings → Document numbering. Price lists are under Sales → Price book.</p>
      <ErrorText error={save.error} />
      <div className="flex justify-end"><Button disabled={!form} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></div>
    </Card>
  );
}

type ClosureForm = { closureApproval: boolean; closureDocs: string[]; optionalDocs: string[]; docFiles: Record<string, number> };

/** The checklist a new company starts with (same as the server's). */
const STANDARD_DOCS = {
  closureDocs: ['Aadhaar card front', 'Aadhaar card back', 'PAN card', 'Latest electricity bill', 'Bank passbook or cancelled cheque', 'Land tax copy', 'Geotagged property photo'],
  optionalDocs: ['PAN card', 'Bank passbook or cancelled cheque', 'Land tax copy', 'Geotagged property photo'],
  docFiles: { 'Latest electricity bill': 2 },
};

function ClosingSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['closure-settings'], queryFn: () => get<ClosureForm>('/sales/closure-settings') });
  const [form, setForm] = useState<ClosureForm | null>(null);
  const [adding, setAdding] = useState('');
  const save = useMutation({
    mutationFn: () => patch('/sales/closure-settings', form!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['closure-settings'] }); qc.invalidateQueries({ queryKey: ['sales-meta'] }); setForm(null); toast('ok', 'Order closing settings saved'); },
  });
  if (!q.data) return <Spinner />;
  const f = form ?? q.data;
  const add = () => { const n = adding.trim(); if (n && !f.closureDocs.includes(n)) setForm({ ...f, closureDocs: [...f.closureDocs, n] }); setAdding(''); };
  return (
    <Card className="space-y-5 p-5">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 accent-brand-600" checked={f.closureApproval} onChange={(e) => setForm({ ...f, closureApproval: e.target.checked })} />
        <span>
          <span className="block text-sm font-medium">Orders need approval before they count as won</span>
          <span className="block text-sm text-slate-500">Salespeople use Close order on the lead and attach the documents. Someone with the "Approve order closures" permission checks them. Without this, Close order wins the lead at once.</span>
        </span>
      </label>
      <div>
        <div className="text-sm font-medium">Document checklist</div>
        <p className="mb-2 text-sm text-slate-500">Shown on every lead under Tools → Documents. An order can't be closed until the required ones are uploaded. Pick "2 files" for papers collected as two photos, such as the electricity bill.</p>
        <div className="mb-2 max-w-xl divide-y divide-slate-100 rounded-lg border border-slate-200">
          {f.closureDocs.map((d, i) => (
            <div key={d} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="w-5 text-slate-400">{i + 1}</span>
              <span className="flex-1">{d}</span>
              <label className="flex items-center gap-1.5 text-slate-600">
                <Select aria-label={`Files for ${d}`} className="w-auto py-1" value={String(f.docFiles?.[d] ?? 1)}
                  onChange={(e) => setForm({ ...f, docFiles: { ...f.docFiles, [d]: Number(e.target.value) } })}>
                  {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 1 ? '1 file' : `${n} files`}</option>)}
                </Select>
              </label>
              <label className="flex items-center gap-1.5 text-slate-600">
                <input type="checkbox" className="accent-brand-600" checked={!f.optionalDocs.includes(d)}
                  onChange={(e) => setForm({ ...f, optionalDocs: e.target.checked ? f.optionalDocs.filter((x) => x !== d) : [...f.optionalDocs, d] })} /> Required
              </label>
              <button aria-label={`Remove ${d}`} onClick={() => setForm({ ...f, closureDocs: f.closureDocs.filter((x) => x !== d), optionalDocs: f.optionalDocs.filter((x) => x !== d) })} className="rounded px-1.5 text-slate-500 hover:bg-slate-100 hover:text-red-600">×</button>
            </div>
          ))}
          {!f.closureDocs.length && <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm text-slate-400">None yet.<Button variant="secondary" onClick={() => setForm({ ...f, ...STANDARD_DOCS })}>Use the standard list</Button></div>}
        </div>
        <div className="flex max-w-md gap-2">
          <Input value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="e.g. Purchase order, Advance receipt, Aadhaar copy" />
          <Button variant="secondary" onClick={add} disabled={!adding.trim()}>Add</Button>
        </div>
      </div>
      <ErrorText error={save.error} />
      <div className="flex justify-end"><Button disabled={!form} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></div>
    </Card>
  );
}

/**
 * The KSEB section list used to name the section from a consumer number (digits 3 to 6).
 * Replace it by copying the two columns (name and code) from Excel and pasting them here.
 */
function KsebSections() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: list } = useKsebSections();
  const [q, setQ] = useState('');
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState('');

  // Each line: a section name and its code, in any column order, separated by tabs (Excel) or a comma.
  // A serial-number column is fine: the code is the last number on the line. A heading line has no number and is skipped.
  const rows = text.split(/\r?\n/).flatMap((line) => {
    const cells = (line.includes('\t') ? line.split('\t') : line.split(/,(?=[^,]*$)/)).map((c) => c.trim()).filter(Boolean);
    const nums = cells.filter((c) => /^\d{1,4}$/.test(c));
    const name = cells.filter((c) => !/^\d+$/.test(c)).join(' ');
    return nums.length && name ? [{ code: nums[nums.length - 1].padStart(4, '0'), name }] : [];
  });
  const save = useMutation({
    mutationFn: () => put<{ count: number }>('/sales/kseb-sections', { rows }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['kseb-sections'] }); setPasting(false); setText(''); toast('ok', `${r.count} sections saved`); },
  });

  if (!list) return <Spinner />;
  const t = q.trim().toLowerCase();
  const shown = t ? list.filter((s) => s.name.toLowerCase().includes(t) || s.code.includes(t)) : list;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-500">
          {list.length} sections. When a KSEB consumer number is typed on a lead or a site survey, digits 3 to 6 are the section code and the section name is shown beside it,
          so staff can check that the number is right.
        </p>
        <Button variant="secondary" onClick={() => { save.reset(); setPasting(true); }}>Replace list</Button>
      </div>
      <div className="w-72"><Input placeholder="Search name or code" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Card className="max-h-[480px] overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500"><tr><th className="px-4 py-2">Code</th><th className="px-4 py-2">Section</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {shown.slice(0, 300).map((s) => <tr key={s.code}><td className="px-4 py-1.5 font-mono">{s.code}</td><td className="px-4 py-1.5">{s.name}</td></tr>)}
          </tbody>
        </table>
        {shown.length > 300 && <p className="px-4 py-2 text-xs text-slate-500">Showing 300 of {shown.length}. Search to find others.</p>}
        {!shown.length && <p className="px-4 py-6 text-center text-sm text-slate-500">No section matches.</p>}
      </Card>

      <Modal open={pasting} wide title="Replace the KSEB section list" onClose={() => setPasting(false)}
        footer={<><Button variant="secondary" onClick={() => setPasting(false)}>Cancel</Button><Button disabled={!rows.length} loading={save.isPending} onClick={() => save.mutate()}>Replace with {rows.length} sections</Button></>}>
        <p className="text-sm text-slate-600">In Excel, select the section names and codes (both columns, with or without the heading) and copy. Paste them below. The whole list is replaced; leads keep their consumer numbers.</p>
        <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Adimali / Adimaly\t5617\nAdoor\t4609'}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        {text.trim() && <p className="text-sm text-slate-500">{rows.length} sections read{rows[0] && <>, e.g. {rows[0].code} {rows[0].name}</>}.</p>}
        <ErrorText error={save.error} />
      </Modal>
    </div>
  );
}
