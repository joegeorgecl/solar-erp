import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Copy, Plus, Star, Trash2, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Input, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { TRACK_LABEL, type Track } from '../../lib/ops';
import { useMe } from '../../lib/auth';
import { FormTemplates } from '../../components/FormDesigner';

interface TStep { key: string; track: Track; name: string; days: number; roleId: string | null; dependsOn: string[]; paymentKey: string | null; trigger?: string | null; docTypeIds?: string[] }

/** Inventory events that tick a work step by themselves. */
const TRIGGERS: Record<string, string> = { boq_drafted: 'Material list saved', boq_confirmed: 'Material list confirmed', dispatched: 'All material dispatched', delivered: 'All material delivered' };
type DocTypeRef = { id: string; name: string; authority: string | null };
interface TStage { key: string; label: string; pct: number }
interface Template { id: string; name: string; isDefault: boolean; active: boolean; steps: TStep[]; paymentPlan: TStage[]; documents: string[]; _count: { projects: number } }
type Draft = Omit<Template, 'id' | '_count'> & { id?: string };

const stageKey = (label: string, i: number) => (label.trim() ? `${slug(label)}` : `stage_${i + 1}`);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'step';

/** Workflow templates: the steps every project goes through, on two tracks, and how the customer pays. */
export default function OpsSettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['ops-templates'], queryFn: () => get<{ items: Template[]; roles: { id: string; name: string }[]; docTypes?: DocTypeRef[] }>('/ops/templates') });
  const [draft, setDraft] = useState<Draft | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['ops-templates'] }); qc.invalidateQueries({ queryKey: ['ops-meta'] }); };
  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = { name: d.name, isDefault: d.isDefault, active: d.active, steps: d.steps, paymentPlan: d.paymentPlan.map((s) => ({ ...s, pct: Number(s.pct) })), documents: d.documents };
      return d.id ? patch(`/ops/templates/${d.id}`, body) : post('/ops/templates', body);
    },
    onSuccess: () => { refresh(); toast('ok', 'Workflow saved. New projects use it; running projects keep their steps.'); setDraft(null); },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/ops/templates/${id}`), onSuccess: () => { refresh(); toast('ok', 'Workflow deleted'); }, onError: (e) => toast('err', e.message) });

  if (isLoading || !data) return <Spinner />;
  if (draft) return <Editor draft={draft} roles={data.roles} docTypes={data.docTypes ?? []} onChange={setDraft} onCancel={() => { save.reset(); setDraft(null); }} onSave={() => save.mutate(draft)} saving={save.isPending} error={save.error} />;
  const roleName = (id: string | null) => data.roles.find((r) => r.id === id)?.name;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Operations settings" subtitle="Workflows: the steps a project goes through, who does each one, and the customer's payment plan."
        actions={<Button onClick={() => setDraft({ name: '', isDefault: false, active: true, steps: [], paymentPlan: [{ key: 'full', label: 'Full payment', pct: 100 }], documents: [] })}><Plus className="size-4" /> New workflow</Button>} />
      <div className="space-y-4">
        {data.items.map((t) => (
          <Card key={t.id} className={cx('p-5', !t.active && 'opacity-60')}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-semibold">{t.name}</h2>
                  {t.isDefault && <Badge color="brand">default</Badge>}
                  {!t.active && <Badge color="gray">off</Badge>}
                </div>
                <p className="text-xs text-slate-500">{t.steps.length} steps · {t._count.projects} project{t._count.projects === 1 ? '' : 's'} · pays {t.paymentPlan.map((s) => `${s.pct}% ${s.label.toLowerCase()}`).join(', ')}</p>
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setDraft(structuredClone(t))}>Edit</Button>
                <Button variant="ghost" title="Copy" onClick={() => { const { id: _id, _count: _c, ...rest } = structuredClone(t); setDraft({ ...rest, name: `${t.name} (copy)`, isDefault: false }); }}><Copy className="size-4" /></Button>
                {!t.isDefault && !t._count.projects && <Button variant="ghost" title="Delete" onClick={() => confirm(`Delete "${t.name}"?`) && remove.mutate(t.id)}><Trash2 className="size-4" /></Button>}
              </div>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {(['work', 'docs'] as Track[]).map((tr) => (
                <div key={tr}>
                  <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{TRACK_LABEL[tr]}</div>
                  <ol className="space-y-0.5 text-sm">
                    {t.steps.filter((s) => s.track === tr).map((s, i) => (
                      <li key={s.key} className="flex gap-2"><span className="w-5 text-right text-slate-400">{i + 1}.</span><span className="flex-1">{s.name}{s.paymentKey && <span className="text-xs text-slate-500"> (payment)</span>}</span><span className="text-xs text-slate-500">{roleName(s.roleId) ?? ''} · day {s.days}</span></li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
      <section className="mt-10">
        <h2 className="mb-2 font-semibold">QC checklists</h2>
        <FormTemplates appliesTo="QC" types={[...new Map(data.items.flatMap((t) => t.steps).map((s) => [s.key, { key: s.key, name: s.name }])).values()]} />
      </section>
    </div>
  );
}

function Editor({ draft: d, roles, docTypes, onChange, onCancel, onSave, saving, error }: {
  draft: Draft; roles: { id: string; name: string }[]; docTypes: DocTypeRef[]; onChange: (d: Draft) => void; onCancel: () => void; onSave: () => void; saving: boolean; error: Error | null;
}) {
  const [doc, setDoc] = useState('');
  const [wasDefault] = useState(!!d.id && d.isDefault);
  // Keys already saved never change, so running projects keep matching; new ones follow their name.
  const [saved] = useState(() => new Set([...d.steps.map((s) => s.key), ...(d.id ? d.paymentPlan.map((p) => p.key) : [])]));
  const setStep = (i: number, patchS: Partial<TStep>) => onChange({ ...d, steps: d.steps.map((s, j) => (j === i ? { ...s, ...patchS } : s)) });
  const move = (i: number, dir: -1 | 1) => {
    const same = d.steps.map((s, j) => [s, j] as const).filter(([s]) => s.track === d.steps[i].track).map(([, j]) => j);
    const pos = same.indexOf(i), other = same[pos + dir];
    if (other == null) return;
    const steps = [...d.steps];
    [steps[i], steps[other]] = [steps[other], steps[i]];
    onChange({ ...d, steps });
  };
  const addStep = (track: Track) => {
    let key = track === 'work' ? 'work_step' : 'docs_step', n = 1;
    while (d.steps.some((s) => s.key === `${key}_${n}`)) n++;
    const last = [...d.steps].reverse().find((s) => s.track === track);
    onChange({ ...d, steps: [...d.steps, { key: `${key}_${n}`, track, name: '', days: last ? last.days + 2 : 1, roleId: null, dependsOn: last ? [last.key] : [], paymentKey: null }] });
  };
  const removeStep = (i: number) => {
    const key = d.steps[i].key;
    onChange({ ...d, steps: d.steps.filter((_, j) => j !== i).map((s) => ({ ...s, dependsOn: s.dependsOn.filter((k) => k !== key) })) });
  };
  const rename = (i: number, name: string) => {
    const s = d.steps[i];
    if (!saved.has(s.key)) {
      let key = slug(name), n = 2;
      while (d.steps.some((x, j) => j !== i && x.key === key)) key = `${slug(name)}_${n++}`;
      onChange({ ...d, steps: d.steps.map((x, j) => (j === i ? { ...x, name, key } : { ...x, dependsOn: x.dependsOn.map((k) => (k === s.key ? key : k)) })) });
    } else setStep(i, { name });
  };
  const total = d.paymentPlan.reduce((a, s) => a + (Number(s.pct) || 0), 0);
  const usedPay = new Set(d.steps.map((s) => s.paymentKey).filter(Boolean));
  const usedTrig = new Set(d.steps.map((s) => s.trigger).filter(Boolean));
  const { data: me } = useMe();
  const invOn = !!me?.modules?.includes('inventory');
  const docsOn = !!me?.modules?.includes('documentation') && docTypes.length > 0;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <PageHeader title={d.id ? `Edit: ${d.name}` : 'New workflow'} subtitle="Changes apply to projects created from now on. Running projects keep the steps they started with."
        actions={<><Button variant="secondary" onClick={onCancel}>Cancel</Button><Button loading={saving} disabled={!d.name.trim() || !d.steps.length || d.steps.some((s) => !s.name.trim())} onClick={onSave}>Save workflow</Button></>} />
      <ErrorText error={error} />
      <Card className="flex flex-wrap items-center gap-4 p-4">
        <div className="w-72"><Input aria-label="Workflow name" placeholder="Workflow name, e.g. Rooftop solar" value={d.name} onChange={(e) => onChange({ ...d, name: e.target.value })} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.isDefault} disabled={wasDefault} title={wasDefault ? "To change the default, make another workflow the default" : undefined} onChange={(e) => onChange({ ...d, isDefault: e.target.checked, active: e.target.checked || d.active })} /> <Star className="size-4 text-amber-500" /> Default for won orders</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.active} disabled={d.isDefault} onChange={(e) => onChange({ ...d, active: e.target.checked })} /> In use</label>
      </Card>

      {(['work', 'docs'] as Track[]).map((tr) => (
        <Card key={tr} className="overflow-x-auto">
          <div className="flex items-center justify-between px-4 pt-4">
            <h2 className="text-sm font-semibold">{TRACK_LABEL[tr]}</h2>
            <Button variant="secondary" onClick={() => addStep(tr)}><Plus className="size-4" /> Add step</Button>
          </div>
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr><th className="px-4 py-2 font-medium">Step</th><th className="px-2 py-2 font-medium">Due (days from start)</th><th className="px-2 py-2 font-medium">Done by role</th><th className="px-2 py-2 font-medium">Waits on</th>{tr === 'docs' && <th className="px-2 py-2 font-medium">Ticks when paid</th>}{tr === 'work' && invOn && <th className="px-2 py-2 font-medium">Ticks by itself when</th>}<th /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {d.steps.map((s, i) => s.track !== tr ? null : (
                <tr key={i} className="align-top">
                  <td className="px-4 py-2"><div className="w-56"><Input aria-label="Step name" value={s.name} placeholder="Step name" onChange={(e) => rename(i, e.target.value)} /></div><div className="mt-0.5 font-mono text-[10px] text-slate-400">{s.key}</div>
                    {tr === 'docs' && docsOn && (
                      <div className="mt-1.5 flex max-w-64 flex-wrap gap-1">
                        {(s.docTypeIds ?? []).map((id) => <span key={id} className="flex items-center gap-1 rounded bg-brand-50 px-1.5 py-0.5 text-xs text-brand-800">{docTypes.find((t) => t.id === id)?.name ?? 'Retired document'}<button aria-label="Remove document" onClick={() => setStep(i, { docTypeIds: (s.docTypeIds ?? []).filter((x) => x !== id) })}><X className="size-3" /></button></span>)}
                        <select aria-label="Add a document this step collects" value="" onChange={(e) => e.target.value && setStep(i, { docTypeIds: [...(s.docTypeIds ?? []), e.target.value] })} className="rounded border border-dashed border-slate-300 bg-transparent px-1 py-0.5 text-xs text-slate-500">
                          <option value="">+ document to collect</option>
                          {docTypes.filter((t) => !(s.docTypeIds ?? []).includes(t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}{t.authority ? ` (${t.authority})` : ''}</option>)}
                        </select>
                      </div>
                    )}</td>
                  <td className="px-2 py-2"><div className="w-20"><Input aria-label="Days" type="number" min={0} max={730} value={s.days} onChange={(e) => setStep(i, { days: Math.max(0, Number(e.target.value) || 0) })} /></div></td>
                  <td className="px-2 py-2"><div className="w-40"><Select aria-label="Role" value={s.roleId ?? ''} onChange={(e) => setStep(i, { roleId: e.target.value || null })}><option value="">Anyone</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></div></td>
                  <td className="px-2 py-2">
                    <div className="flex max-w-72 flex-wrap gap-1">
                      {s.dependsOn.map((k) => <span key={k} className="flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs">{d.steps.find((x) => x.key === k)?.name || k}<button aria-label="Remove" onClick={() => setStep(i, { dependsOn: s.dependsOn.filter((x) => x !== k) })}><X className="size-3" /></button></span>)}
                      <select aria-label="Add a step it waits on" value="" onChange={(e) => e.target.value && setStep(i, { dependsOn: [...s.dependsOn, e.target.value] })} className="rounded border border-dashed border-slate-300 bg-transparent px-1 py-0.5 text-xs text-slate-500">
                        <option value="">+ waits on</option>
                        {d.steps.filter((x) => x.key !== s.key && !s.dependsOn.includes(x.key) && x.name).map((x) => <option key={x.key} value={x.key}>{x.name} ({TRACK_LABEL[x.track]})</option>)}
                      </select>
                    </div>
                  </td>
                  {tr === 'docs' && <td className="px-2 py-2"><div className="w-36"><Select aria-label="Payment stage" value={s.paymentKey ?? ''} onChange={(e) => setStep(i, { paymentKey: e.target.value || null })}><option value="">No</option>{d.paymentPlan.map((p) => <option key={p.key} value={p.key} disabled={usedPay.has(p.key) && s.paymentKey !== p.key}>{p.label}</option>)}</Select></div></td>}
                  {tr === 'work' && invOn && <td className="px-2 py-2"><div className="w-48"><Select aria-label="Automatic trigger" value={s.trigger ?? ''} onChange={(e) => setStep(i, { trigger: e.target.value || null })}><option value="">Ticked by hand</option>{Object.entries(TRIGGERS).map(([k, l]) => <option key={k} value={k} disabled={usedTrig.has(k) && s.trigger !== k}>{l}</option>)}</Select></div></td>}
                  <td className="whitespace-nowrap px-2 py-2 text-slate-400">
                    <button aria-label="Move up" onClick={() => move(i, -1)} className="p-1 hover:text-slate-700"><ArrowUp className="size-4" /></button>
                    <button aria-label="Move down" onClick={() => move(i, 1)} className="p-1 hover:text-slate-700"><ArrowDown className="size-4" /></button>
                    <button aria-label="Remove step" onClick={() => removeStep(i)} className="p-1 hover:text-red-600"><Trash2 className="size-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!d.steps.some((s) => s.track === tr) && <p className="p-6 text-center text-sm text-slate-500">No steps on this track.</p>}
        </Card>
      ))}

      <div className="grid gap-5 md:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-1 text-sm font-semibold">Payment plan</h2>
          <p className="mb-3 text-xs text-slate-500">Share of the contract value due at each stage. Must add up to 100%.</p>
          <div className="space-y-2">
            {d.paymentPlan.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input aria-label="Stage" value={p.label} onChange={(e) => {
                  let key = saved.has(p.key) ? p.key : stageKey(e.target.value, i), n = 2;
                  while (key !== p.key && d.paymentPlan.some((x, j) => j !== i && x.key === key)) key = `${stageKey(e.target.value, i)}_${n++}`;
                  onChange({ ...d, paymentPlan: d.paymentPlan.map((x, j) => (j === i ? { ...x, label: e.target.value, key } : x)), steps: d.steps.map((s) => (s.paymentKey === p.key ? { ...s, paymentKey: key } : s)) });
                }} />
                <div className="w-24 shrink-0"><Input aria-label="Percent" type="number" min={0} max={100} value={p.pct} onChange={(e) => onChange({ ...d, paymentPlan: d.paymentPlan.map((x, j) => (j === i ? { ...x, pct: e.target.value as unknown as number } : x)) })} /></div>
                <span className="text-sm text-slate-500">%</span>
                <button aria-label="Remove stage" disabled={d.paymentPlan.length === 1} onClick={() => onChange({ ...d, paymentPlan: d.paymentPlan.filter((_, j) => j !== i), steps: d.steps.map((s) => (s.paymentKey === p.key ? { ...s, paymentKey: null } : s)) })} className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-30"><Trash2 className="size-4" /></button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between">
            <Button variant="ghost" disabled={d.paymentPlan.length >= 10} onClick={() => onChange({ ...d, paymentPlan: [...d.paymentPlan, { key: `stage_${d.paymentPlan.length + 1}`, label: '', pct: 0 }] })}><Plus className="size-4" /> Add stage</Button>
            <span className={cx('text-sm font-medium tabular-nums', Math.abs(total - 100) > 0.001 ? 'text-red-600' : 'text-emerald-700')}>Total {total}%</span>
          </div>
        </Card>
        <Card className="p-4">
          <h2 className="mb-1 text-sm font-semibold">Documents to collect</h2>
          <p className="mb-3 text-xs text-slate-500">A checklist on every project's Documents tab.</p>
          <div className="flex flex-wrap gap-1.5">
            {d.documents.map((x) => <span key={x} className="flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-sm">{x}<button aria-label={`Remove ${x}`} onClick={() => onChange({ ...d, documents: d.documents.filter((y) => y !== x) })}><X className="size-3.5" /></button></span>)}
          </div>
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = doc.trim(); if (v && !d.documents.includes(v)) onChange({ ...d, documents: [...d.documents, v] }); setDoc(''); }}>
            <Input value={doc} onChange={(e) => setDoc(e.target.value)} placeholder="e.g. Net meter approval" />
            <Button type="submit" variant="secondary" disabled={!doc.trim()}>Add</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
