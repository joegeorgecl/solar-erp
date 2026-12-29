import { useState } from 'react';
import { FormTemplates } from '../../components/FormDesigner';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Spinner, Table, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { termText, visitsText, type AmcPackage, type ServiceType } from '../../lib/amc';
import { rupees } from '../../lib/ops';
import { useAmcRefresh } from './shared';

interface Settings { packages: AmcPackage[]; types: ServiceType[]; issues: ServiceType[]; rules: { repeatComplaintDays: number; visitLeadDays: number } }

export function AmcSettingsPage() {
  const { data, isLoading } = useQuery({ queryKey: ['amc-settings'], queryFn: () => get<Settings>('/amc/settings') });
  const [pkg, setPkg] = useState<AmcPackage | 'new' | null>(null);
  if (isLoading || !data) return <Spinner />;
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <PageHeader title="AMC settings" subtitle="What you sell as maintenance, the kinds of service visit, and the rules for complaints." />

      <section>
        <div className="mb-2 flex items-end justify-between">
          <div><h2 className="font-medium">AMC packages</h2><p className="text-sm text-slate-500">What an AMC includes. Visits are spread evenly across the term and become tickets as they fall due.</p></div>
          <Button onClick={() => setPkg('new')}><Plus className="size-4" /> New package</Button>
        </div>
        {!data.packages.length ? <Card className="p-6 text-center text-sm text-slate-500">No packages yet. Create the AMC packages you sell, then add them to sites or plan them on projects.</Card> : (
          <Table head={['Package', 'Term', 'Visits', 'Price', 'Sold', '']}>
            {data.packages.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'text-slate-400'}>
                <td className="px-4 py-3"><div className="font-medium">{p.name}</div>{p.description && <div className="text-xs text-slate-500">{p.description}</div>}</td>
                <td className="px-4 py-3">{termText(p.termMonths)}</td>
                <td className="px-4 py-3 text-sm">{visitsText(p.visits, data.types)}</td>
                <td className="px-4 py-3 tabular-nums">{p.price != null ? `${rupees(p.price)} + GST` : '—'}</td>
                <td className="px-4 py-3 tabular-nums">{p._count?.contracts ?? 0}</td>
                <td className="px-4 py-3 text-right">{!p.active && <Badge>Not sold now</Badge>} <Button variant="ghost" onClick={() => setPkg(p)}><Pencil className="size-4" /> Edit</Button></td>
              </tr>
            ))}
          </Table>
        )}
      </section>

      <TypeList kind="type" title="Service ticket types" subtitle="The kinds of service visit a ticket can be. Only types marked “in packages” can be counted as AMC visits." items={data.types} />
      <TypeList kind="issue" title="Issue categories" subtitle="What is wrong, as the customer or technician reports it. Used to spot repeat faults." items={data.issues} />
      <section>
        <h2 className="mb-2 font-medium">Service forms</h2>
        <FormTemplates appliesTo="SERVICE" types={data.types.filter((t) => t.active !== false).map((t) => ({ key: t.key, name: t.name }))} />
      </section>
      <Rules rules={data.rules} />

      {pkg && <PackageModal pkg={pkg === 'new' ? null : pkg} types={data.types} onClose={() => setPkg(null)} />}
    </div>
  );
}

function PackageModal({ pkg, types, onClose }: { pkg: AmcPackage | null; types: ServiceType[]; onClose: () => void }) {
  const toast = useToast();
  const refresh = useAmcRefresh();
  const usable = types.filter((t) => t.inPackage && (t.active || (pkg?.visits[t.key] ?? 0) > 0));
  const [name, setName] = useState(pkg?.name ?? '');
  const [term, setTerm] = useState(String(pkg?.termMonths ?? 12));
  const [price, setPrice] = useState(pkg?.price != null ? String(pkg.price) : '');
  const [visits, setVisits] = useState<Record<string, string>>(Object.fromEntries(usable.map((t) => [t.key, String(pkg?.visits[t.key] ?? 0)])));
  const [description, setDescription] = useState(pkg?.description ?? '');
  const body = (active?: boolean) => ({
    name, termMonths: Number(term), price: price.trim() === '' ? null : Number(price), description: description || null,
    visits: Object.fromEntries(Object.entries(visits).map(([k, v]) => [k, Number(v) || 0])), ...(active !== undefined && { active }),
  });
  const save = useMutation({
    mutationFn: (active?: boolean) => (pkg ? patch(`/amc/packages/${pkg.id}`, body(active)) : post('/amc/packages', body())),
    onSuccess: (_, active) => { refresh(); toast('ok', active === false ? 'No longer sold; contracts already sold are not affected' : 'Saved'); onClose(); },
  });
  const total = Object.values(visits).reduce((a, v) => a + (Number(v) || 0), 0);
  return (
    <Modal open wide title={pkg ? `Edit ${pkg.name}` : 'New AMC package'} onClose={onClose}
      footer={<>
        {pkg && <Button variant="ghost" className="mr-auto" loading={save.isPending} onClick={() => save.mutate(!pkg.active)}>{pkg.active ? 'Stop selling it' : 'Sell it again'}</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={name.trim().length < 2 || !Number(term) || !total} loading={save.isPending} onClick={() => save.mutate(undefined)}>{pkg ? 'Save' : 'Create package'}</Button>
      </>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Name"><Input autoFocus value={name} maxLength={80} placeholder="e.g. Standard AMC (1 year)" onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Term (months)"><Input type="number" min={1} max={120} value={term} onChange={(e) => setTerm(e.target.value)} /></Field>
          <Field label="Price excl. GST (₹, optional)"><Input type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        </div>
        <div>
          <div className="mb-2 text-sm font-medium text-slate-700">Visits included in the term</div>
          <div className="grid gap-3 sm:grid-cols-4">
            {usable.map((t) => <Field key={t.key} label={t.name}><Input type="number" min={0} max={52} value={visits[t.key] ?? '0'} onChange={(e) => setVisits((v) => ({ ...v, [t.key]: e.target.value }))} /></Field>)}
          </div>
          {!usable.length && <p className="text-sm text-amber-700">Mark at least one ticket type as “in packages” first.</p>}
        </div>
        <Field label="Description (optional)"><textarea rows={2} maxLength={500} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {pkg && <p className="text-xs text-slate-500">Changes apply to AMCs sold from now on. Contracts already sold keep what they were sold with.</p>}
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}

function TypeList({ kind, title, subtitle, items }: { kind: 'type' | 'issue'; title: string; subtitle: string; items: ServiceType[] }) {
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [name, setName] = useState('');
  const [inPackage, setInPackage] = useState(false);
  const [rename, setRename] = useState<ServiceType | null>(null);
  const add = useMutation({ mutationFn: () => post('/amc/types', { kind, name, inPackage }), onSuccess: () => { refresh(); setName(''); setInPackage(false); toast('ok', 'Added'); }, onError: (e) => toast('err', e.message) });
  const change = useMutation({ mutationFn: ({ id, ...b }: { id: string; name?: string; active?: boolean; inPackage?: boolean }) => patch(`/amc/types/${id}`, b), onSuccess: () => { refresh(); setRename(null); }, onError: (e) => toast('err', e.message) });
  return (
    <section>
      <h2 className="font-medium">{title}</h2>
      <p className="mb-2 text-sm text-slate-500">{subtitle}</p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="w-64"><Input placeholder={kind === 'type' ? 'New type' : 'New category'} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
        {kind === 'type' && <label className="flex items-center gap-1.5 text-sm text-slate-600"><input type="checkbox" checked={inPackage} onChange={(e) => setInPackage(e.target.checked)} /> Can be in a package</label>}
        <Button variant="secondary" disabled={name.trim().length < 2} loading={add.isPending} onClick={() => add.mutate()}><Plus className="size-4" /> Add</Button>
      </div>
      <Table head={kind === 'type' ? ['Type', 'In packages', 'Tickets', 'Status', ''] : ['Category', 'Status', '']}>
        {items.map((t) => (
          <tr key={t.id} className={t.active ? '' : 'text-slate-400'}>
            <td className="px-4 py-2.5 font-medium">{t.name}</td>
            {kind === 'type' && <td className="px-4 py-2.5"><input type="checkbox" aria-label={`${t.name} can be in a package`} checked={t.inPackage} disabled={change.isPending} onChange={(e) => change.mutate({ id: t.id, inPackage: e.target.checked })} /></td>}
            {kind === 'type' && <td className="px-4 py-2.5 tabular-nums">{t.tickets || '—'}</td>}
            <td className="px-4 py-2.5"><Badge color={t.active ? 'green' : 'gray'}>{t.active ? 'Active' : 'Switched off'}</Badge></td>
            <td className="px-4 py-2.5 text-right">
              <Button variant="ghost" onClick={() => setRename(t)}>Rename</Button>
              {!(kind === 'type' && t.key === 'complaint') && <Button variant="ghost" onClick={() => change.mutate({ id: t.id, active: !t.active })}>{t.active ? 'Switch off' : 'Switch on'}</Button>}
            </td>
          </tr>
        ))}
      </Table>
      {rename && <RenameModal t={rename} saving={change.isPending} onSave={(n) => change.mutate({ id: rename.id, name: n })} onClose={() => setRename(null)} />}
    </section>
  );
}

function RenameModal({ t, saving, onSave, onClose }: { t: ServiceType; saving: boolean; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(t.name);
  return (
    <Modal open title={`Rename ${t.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={name.trim().length < 2} loading={saving} onClick={() => onSave(name)}>Save</Button></>}>
      <Field label="Name" hint="Tickets already raised show the new name."><Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
    </Modal>
  );
}

function Rules({ rules }: { rules: Settings['rules'] }) {
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [repeat, setRepeat] = useState(String(rules.repeatComplaintDays));
  const [lead, setLead] = useState(String(rules.visitLeadDays));
  const save = useMutation({ mutationFn: () => patch('/amc/rules', { repeatComplaintDays: Number(repeat), visitLeadDays: Number(lead) }), onSuccess: () => { refresh(); toast('ok', 'Saved'); } });
  const r = Number(repeat), l = Number(lead);
  const ok = Number.isInteger(r) && r >= 15 && r <= 60 && Number.isInteger(l) && l >= 0 && l <= 30;
  return (
    <section>
      <h2 className="mb-2 font-medium">Service rules</h2>
      <Card className="space-y-4 p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Repeat complaint window (days)" hint="A complaint within this many days of the site's previous one counts as a repeat. 15 to 60 days; applies to complaints logged from now on."><Input type="number" min={15} max={60} value={repeat} onChange={(e) => setRepeat(e.target.value)} /></Field>
          <Field label="Raise AMC visit tickets (days before due)" hint="0 to 30 days. Earlier gives the coordinator time to plan the visit."><Input type="number" min={0} max={30} value={lead} onChange={(e) => setLead(e.target.value)} /></Field>
        </div>
        <div className="flex items-center gap-3"><Button disabled={!ok} loading={save.isPending} onClick={() => save.mutate()}>Save rules</Button><ErrorText error={save.error} /></div>
      </Card>
    </section>
  );
}
