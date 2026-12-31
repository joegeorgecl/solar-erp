import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Progress, Select, Spinner, Table, cx, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { rupees, shortDate } from '../../lib/ops';
import { CustomFieldsEditor } from '../../components/CustomFieldsEditor';
import { QUOTA_PERIOD, subsidyFor, type DocType, type Scheme, type Slab } from '../../lib/docs';

/** Documentation settings: the document catalog and the subsidy schemes (with their limits). */
export function DocsSettingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'schemes' ? 'schemes' : params.get('tab') === 'fields' ? 'fields' : 'catalog';
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Documentation settings" subtitle="What documents you collect, and the subsidy schemes your customers use." />
      <div className="mb-5 flex gap-1 border-b border-slate-200">
        {([['catalog', 'Document catalog'], ['schemes', 'Subsidy schemes & limits'], ['fields', 'Case fields']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setParams(k === 'catalog' ? {} : { tab: k })} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
        ))}
      </div>
      {tab === 'catalog' ? <Catalog /> : tab === 'fields' ? (
        <CustomFieldsEditor base="/docs/fields" queryKey="docs-fields" alsoRefresh={['docs-meta', 'docs-case']}
          intro="Extra details you record on each documentation case, such as the KSEB application number, MNRE portal ID or net-meter number. They show on every case, where the case owner fills them in."
          requiredLabel="Needed before the paperwork is complete" deleteNote="Values already saved on cases are kept but hidden." />
      ) : <Schemes />}
    </div>
  );
}

function Catalog() {
  const can = useCan();
  const [editing, setEditing] = useState<DocType | 'new' | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['docs-types'], queryFn: () => get<DocType[]>('/docs/types') });
  if (isLoading) return <Spinner />;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-500">
          Each workflow step can ask for documents from this list (set it in <Link to="/ops/settings" className="underline">Ops settings → Workflow templates</Link>). New projects get the checklist on their steps; for running ones use "Load checklist" on the case.
        </p>
        {can('docs.settings') && <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New document</Button>}
      </div>
      <Table head={['Document', 'From', 'Asked for on', 'On projects', '']} empty={!data?.length}>
        {data?.map((d) => (
          <tr key={d.id} className={cx('hover:bg-slate-50', d.retired && 'text-slate-400')}>
            <td className="px-4 py-3"><span className="font-medium">{d.name}</span>{d.retired && <span className="ml-2"><Badge>Retired</Badge></span>}{d.description && <div className="text-xs text-slate-500">{d.description}</div>}</td>
            <td className="px-4 py-3">{d.authority ?? '—'}</td>
            <td className="px-4 py-3 text-xs text-slate-600">{d.steps.length ? d.steps.join(', ') : <span className="text-slate-400">No step yet</span>}</td>
            <td className="px-4 py-3 tabular-nums">{d.used}</td>
            <td className="px-4 py-3 text-right">{can('docs.settings') && <button onClick={() => setEditing(d)} aria-label={`Edit ${d.name}`} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Pencil className="size-4" /></button>}</td>
          </tr>
        ))}
      </Table>
      {editing && <DocTypeModal d={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const AUTHORITIES = ['Customer', 'KSEB', 'MNRE', 'Bank', 'Company', 'Other'];

function DocTypeModal({ d, onClose }: { d: DocType | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: d?.name ?? '', authority: d?.authority ?? 'Customer', description: d?.description ?? '', retired: d?.retired ?? false });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, authority: f.authority || null, description: f.description || null };
      return d ? patch(`/docs/types/${d.id}`, body) : post('/docs/types', body);
    },
    onSuccess: () => { ['docs-types', 'docs-meta', 'ops-templates'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); toast('ok', 'Saved'); onClose(); },
  });
  return (
    <Modal open title={d ? `Edit ${d.name}` : 'New document'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus placeholder="e.g. Site sketch with panel layout" /></Field>
      <Field label="Comes from"><Select value={f.authority} onChange={(e) => setF({ ...f, authority: e.target.value })}>{AUTHORITIES.map((a) => <option key={a}>{a}</option>)}</Select></Field>
      <Field label="Notes for whoever collects it"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="e.g. Self-attested, both sides" /></Field>
      {d && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.retired} onChange={(e) => setF({ ...f, retired: e.target.checked })} /> Retired (not added to new projects)</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

function Schemes() {
  const can = useCan();
  const [editing, setEditing] = useState<Scheme | 'new' | null>(null);
  const [kw, setKw] = useState('3');
  const { data, isLoading } = useQuery({ queryKey: ['docs-schemes'], queryFn: () => get<Scheme[]>('/docs/schemes') });
  if (isLoading) return <Spinner />;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="w-44"><Field label="Work out for a system of (kW)"><Input type="number" min={0} step="0.1" value={kw} onChange={(e) => setKw(e.target.value)} /></Field></div>
        {can('docs.settings') && <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New scheme</Button>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {data?.map((s) => (
          <Card key={s.id} className={cx('p-5', !s.active && 'opacity-60')}>
            <div className="flex items-start justify-between gap-2">
              <div><div className="font-semibold">{s.name}{!s.active && <span className="ml-2"><Badge>Inactive</Badge></span>}</div>{s.description && <p className="mt-0.5 text-sm text-slate-500">{s.description}</p>}</div>
              {can('docs.settings') && <button onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Pencil className="size-4" /></button>}
            </div>
            <ul className="mt-3 space-y-0.5 text-sm text-slate-600">
              {s.slabs.map((b, i) => <li key={i}>{i === 0 ? 'Up to' : `${s.slabs[i - 1].uptoKw} to`} {b.uptoKw} kW: {rupees(b.perKw)} a kW</li>)}
              {!s.slabs.length && <li className="text-slate-400">No rates set</li>}
              {(s.maxAmount != null || s.maxKw != null) && <li className="text-xs text-slate-500">{[s.maxAmount != null && `At most ${rupees(s.maxAmount)}`, s.maxKw != null && `nothing above ${s.maxKw} kW`].filter(Boolean).join(', ')}</li>}
            </ul>
            <div className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm">For {Number(kw) || 0} kW: <span className="font-semibold">{rupees(subsidyFor(s, Number(kw)))}</span></div>
            <div className="mt-4">
              {s.quota.limit != null ? <>
                <div className="mb-1 flex justify-between text-xs"><span className="text-slate-500">Places used, {shortDate(s.quota.from, true)} to {shortDate(new Date(new Date(s.quota.to!).getTime() - 86400000).toISOString(), true)}</span><span className={cx('font-medium tabular-nums', s.quota.full && 'text-red-600')}>{s.quota.used} / {s.quota.limit}</span></div>
                <Progress used={s.quota.used ?? 0} limit={s.quota.limit} />
              </> : <div className="text-xs text-slate-500">No limit on how many projects</div>}
            </div>
            <div className="mt-3 flex gap-4 text-xs text-slate-500"><span>{s.projects} project{s.projects === 1 ? '' : 's'}</span><span>{rupees(s.expected ?? 0)} expected</span><span>{rupees(s.received ?? 0)} received</span></div>
          </Card>
        ))}
      </div>
      {editing && <SchemeModal s={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function SchemeModal({ s, onClose }: { s: Scheme | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    name: s?.name ?? '', description: s?.description ?? '', maxAmount: s?.maxAmount != null ? String(s.maxAmount) : '', maxKw: s?.maxKw != null ? String(s.maxKw) : '',
    quotaPeriod: s?.quotaPeriod ?? '', quotaCount: s?.quotaCount != null ? String(s.quotaCount) : '', active: s?.active ?? true,
  });
  const [slabs, setSlabs] = useState<{ uptoKw: string; perKw: string }[]>(s?.slabs.map((b) => ({ uptoKw: String(b.uptoKw), perKw: String(b.perKw) })) ?? [{ uptoKw: '', perKw: '' }]);
  const [days, setDays] = useState<{ key: string; days: string }[]>(Object.entries(s?.stepDays ?? {}).map(([key, d]) => ({ key, days: String(d) })));
  const { data: tpl } = useQuery({ queryKey: ['ops-templates'], queryFn: () => get<{ items: { steps: { key: string; name: string; track: string }[] }[] }>('/ops/templates') });
  const docSteps = [...new Map((tpl?.items ?? []).flatMap((t) => t.steps.filter((x) => x.track === 'docs').map((x) => [x.key, x.name] as const))).entries()];
  const cleanSlabs: Slab[] = slabs.filter((b) => b.uptoKw !== '').map((b) => ({ uptoKw: Number(b.uptoKw), perKw: Number(b.perKw) || 0 }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name, description: f.description || null, slabs: cleanSlabs, maxAmount: f.maxAmount ? Number(f.maxAmount) : null, maxKw: f.maxKw ? Number(f.maxKw) : null,
        quotaPeriod: f.quotaPeriod || null, quotaCount: f.quotaPeriod && f.quotaCount !== '' ? Number(f.quotaCount) : null, active: f.active,
        stepDays: Object.fromEntries(days.filter((d) => d.key && d.days !== '').map((d) => [d.key, Number(d.days)])),
      };
      return s ? patch(`/docs/schemes/${s.id}`, body) : post('/docs/schemes', body);
    },
    onSuccess: () => { ['docs-schemes', 'docs-meta'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); toast('ok', 'Scheme saved'); onClose(); },
  });
  return (
    <Modal open wide title={s ? `Edit ${s.name}` : 'New subsidy scheme'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim() || (!!f.quotaPeriod && f.quotaCount === '')} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      </div>
      <Field label="Rate bands" group>
        <div className="space-y-2">
          {slabs.map((b, i) => (
            <div key={i} className="flex items-center gap-2 text-sm">
              <span className="w-20 text-slate-500">{i === 0 ? 'Up to' : `${slabs[i - 1].uptoKw || '…'} to`}</span>
              <Input type="number" min={0} step="0.1" aria-label="Up to kW" value={b.uptoKw} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, uptoKw: e.target.value } : x)))} className="w-24" /> <span>kW at ₹</span>
              <Input type="number" min={0} aria-label="Rupees a kW" value={b.perKw} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, perKw: e.target.value } : x)))} className="w-32" /> <span>a kW</span>
              <button aria-label="Remove band" onClick={() => setSlabs(slabs.filter((_, j) => j !== i))} className="rounded p-1 text-slate-400 hover:text-red-600"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <Button variant="secondary" onClick={() => setSlabs([...slabs, { uptoKw: '', perKw: '' }])}><Plus className="size-4" /> Add band</Button>
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Most it pays (₹)"><Input type="number" min={0} value={f.maxAmount} onChange={(e) => setF({ ...f, maxAmount: e.target.value })} placeholder="No cap" /></Field>
        <Field label="Nothing above (kW)"><Input type="number" min={0} value={f.maxKw} onChange={(e) => setF({ ...f, maxKw: e.target.value })} placeholder="No limit" /></Field>
        <Field label="Limit on projects" hint="When the places run out, sales must ask for subsidy room."><Select value={f.quotaPeriod} onChange={(e) => setF({ ...f, quotaPeriod: e.target.value as typeof f.quotaPeriod })}><option value="">No limit</option>{Object.entries(QUOTA_PERIOD).map(([k, l]) => <option key={k} value={k}>Per {l.replace(/^a /, '')}</option>)}</Select></Field>
        {f.quotaPeriod && <Field label="How many projects"><Input type="number" min={0} value={f.quotaCount} onChange={(e) => setF({ ...f, quotaCount: e.target.value })} /></Field>}
      </div>
      <Field label="Paperwork deadlines" hint="Days from the project start that each step is due when a project uses this scheme." group>
        <div className="space-y-2">
          {days.map((d, i) => (
            <div key={i} className="flex items-center gap-2 text-sm">
              <Select aria-label="Step" value={d.key} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}><option value="">Pick a step</option>{docSteps.map(([k, n]) => <option key={k} value={k} disabled={days.some((x, j) => j !== i && x.key === k)}>{n}</option>)}</Select>
              <Input type="number" min={0} max={730} aria-label="Days" value={d.days} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, days: e.target.value } : x)))} className="w-24" /> <span className="whitespace-nowrap">days</span>
              <button aria-label="Remove deadline" onClick={() => setDays(days.filter((_, j) => j !== i))} className="rounded p-1 text-slate-400 hover:text-red-600"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <Button variant="secondary" onClick={() => setDays([...days, { key: '', days: '' }])}><Plus className="size-4" /> Add deadline</Button>
        </div>
      </Field>
      <div className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">Check: 1 kW {rupees(subsidyFor({ slabs: cleanSlabs, maxAmount: f.maxAmount ? Number(f.maxAmount) : null, maxKw: f.maxKw ? Number(f.maxKw) : null }, 1))} · 3 kW {rupees(subsidyFor({ slabs: cleanSlabs, maxAmount: f.maxAmount ? Number(f.maxAmount) : null, maxKw: f.maxKw ? Number(f.maxKw) : null }, 3))} · 10 kW {rupees(subsidyFor({ slabs: cleanSlabs, maxAmount: f.maxAmount ? Number(f.maxAmount) : null, maxKw: f.maxKw ? Number(f.maxKw) : null }, 10))}</div>
      {s && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active (can be picked on projects)</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}
