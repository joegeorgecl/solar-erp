import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, Shuffle, Star, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CheckList, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { STAGE_COLORS, stageColor, useSalesMeta, type Source, type Stage, type StageKind } from '../../lib/sales';

type Rule = { id: string; name: string; sourceId: string | null; regionId: string | null; userIds: string[]; active: boolean; sortOrder: number };

export default function SalesSettingsPage() {
  const [tab, setTab] = useState<'stages' | 'sources' | 'rules'>('stages');
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Sales settings" subtitle="Set up how leads move through your sales process." />
      <div className="mb-6 flex gap-1 border-b border-slate-200">
        {([['stages', 'Stages'], ['sources', 'Lead sources'], ['rules', 'Assignment rules']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
        ))}
      </div>
      {tab === 'stages' ? <Stages /> : tab === 'sources' ? <Sources /> : <Rules />}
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
  const toggle = useMutation({ mutationFn: (r: Rule) => patch(`/sales/rules/${r.id}`, { ...r, active: !r.active }), onSuccess: done });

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
