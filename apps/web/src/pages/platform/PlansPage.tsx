import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import { Badge, Button, Card, CheckList, ErrorText, Field, Input, Modal, PageHeader, Spinner, inr, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import type { ModuleInfo, Plan } from '../../lib/types';

type Form = Omit<Plan, 'id' | 'companyCount'>;
const blank: Form = { code: '', name: '', priceMonthly: 0, maxUsers: 5, maxLeads: 2000, maxProjects: 100, storageGb: 2, modules: ['sales'], active: true, sortOrder: 0 };

export default function PlansPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const plans = useQuery({ queryKey: ['p-plans'], queryFn: () => get<Plan[]>('/platform/plans') });
  const modules = useQuery({ queryKey: ['p-modules'], queryFn: () => get<ModuleInfo[]>('/platform/modules') });
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  const [form, setForm] = useState<Form>(blank);

  const save = useMutation({
    mutationFn: () => (editing === 'new' ? post('/platform/plans', form) : patch(`/platform/plans/${(editing as Plan).id}`, form)),
    onSuccess: () => { toast('ok', 'Plan saved'); setEditing(null); qc.invalidateQueries({ queryKey: ['p-plans'] }); },
  });

  function open(p: Plan | 'new') {
    save.reset();
    setEditing(p);
    if (p === 'new') setForm(blank);
    else { const { id: _id, companyCount: _c, ...rest } = p; setForm(rest); }
  }

  if (plans.isLoading || modules.isLoading) return <Spinner />;
  const modName = new Map(modules.data!.map((m) => [m.key, m.name]));
  const num = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Number(e.target.value) });

  return (
    <div>
      <PageHeader title="Plans" subtitle="What each client company pays and gets. Changes apply to every company on the plan right away." actions={<Button onClick={() => open('new')}><Plus className="size-4" /> New plan</Button>} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.data!.map((p) => (
          <Card key={p.id} className="flex flex-col p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{p.name}</h2>
              {!p.active && <Badge color="amber">Hidden</Badge>}
            </div>
            <div className="mt-2 text-3xl font-semibold">{inr(p.priceMonthly)}<span className="text-sm font-normal text-slate-500"> / month</span></div>
            <p className="mt-1 text-sm text-slate-500">{p.companyCount} compan{p.companyCount === 1 ? 'y' : 'ies'} on this plan</p>
            <ul className="mt-4 space-y-1.5 text-sm">
              <li>{p.maxUsers} users</li>
              <li>{p.maxLeads.toLocaleString('en-IN')} leads · {p.maxProjects.toLocaleString('en-IN')} projects</li>
              <li>{p.storageGb} GB storage</li>
            </ul>
            <ul className="mt-4 flex-1 space-y-1 text-sm text-slate-600">
              {p.modules.map((m) => <li key={m} className="flex items-center gap-2"><Check className="size-4 text-emerald-600" />{modName.get(m) ?? m}</li>)}
            </ul>
            <Button variant="secondary" className="mt-5" onClick={() => open(p)}>Edit plan</Button>
          </Card>
        ))}
      </div>

      <Modal open={!!editing} wide title={editing === 'new' ? 'New plan' : `Edit ${form.name}`} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save plan</Button></>}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Plan name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Code" hint="lowercase, e.g. premium"><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toLowerCase() })} /></Field>
          <Field label="Price per month (₹)"><Input type="number" min={0} value={form.priceMonthly} onChange={num('priceMonthly')} /></Field>
          <Field label="User seats"><Input type="number" min={1} value={form.maxUsers} onChange={num('maxUsers')} /></Field>
          <Field label="Max leads"><Input type="number" min={0} value={form.maxLeads} onChange={num('maxLeads')} /></Field>
          <Field label="Max projects"><Input type="number" min={0} value={form.maxProjects} onChange={num('maxProjects')} /></Field>
          <Field label="Storage (GB)"><Input type="number" min={0} value={form.storageGb} onChange={num('storageGb')} /></Field>
          <Field label="Display order"><Input type="number" value={form.sortOrder} onChange={num('sortOrder')} /></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" className="accent-brand-600" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
            Offer to new companies
          </label>
        </div>
        <Field group label="Modules included">
          <CheckList columns={2} options={modules.data!.map((m) => ({ id: m.key, label: m.name, sub: m.description }))} value={form.modules} onChange={(modules) => setForm({ ...form, modules })} />
        </Field>
        <ErrorText error={save.error} />
      </Modal>
    </div>
  );
}
