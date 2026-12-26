import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, fmtDate, inr, useToast } from '../../components/ui';
import { get, post } from '../../lib/api';
import type { Company, Plan } from '../../lib/types';

const blank = { code: '', name: '', email: '', phone: '', address: '', gstin: '', planId: '', admin: { name: '', email: '', password: '' } };

export default function CompaniesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const companies = useQuery({ queryKey: ['p-companies'], queryFn: () => get<Company[]>('/platform/companies') });
  const plans = useQuery({ queryKey: ['p-plans'], queryFn: () => get<Plan[]>('/platform/plans') });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);

  const create = useMutation({
    mutationFn: () => {
      const opt = (v: string) => v.trim() || undefined;
      return post('/platform/companies', { ...form, email: opt(form.email), phone: opt(form.phone), address: opt(form.address), gstin: opt(form.gstin) });
    },
    onSuccess: () => { toast('ok', `${form.name} created. Its admin can log in now.`); setOpen(false); qc.invalidateQueries({ queryKey: ['p-companies'] }); qc.invalidateQueries({ queryKey: ['p-plans'] }); },
  });

  if (companies.isLoading) return <Spinner />;
  const list = companies.data!;
  const active = list.filter((c) => c.status === 'ACTIVE');
  const mrr = active.reduce((s, c) => s + c.plan.priceMonthly, 0);

  return (
    <div>
      <PageHeader
        title="Client companies"
        subtitle="Every company using Solar ERP. Each one sees only its own data."
        actions={<Button onClick={() => { create.reset(); setForm({ ...blank, planId: plans.data?.[0]?.id ?? '' }); setOpen(true); }}><Plus className="size-4" /> New company</Button>}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card className="p-5"><div className="text-sm text-slate-500">Active companies</div><div className="mt-1 text-2xl font-semibold">{active.length}</div></Card>
        <Card className="p-5"><div className="text-sm text-slate-500">Active users (all companies)</div><div className="mt-1 text-2xl font-semibold">{active.reduce((s, c) => s + (c.activeUsers ?? 0), 0)}</div></Card>
        <Card className="p-5"><div className="text-sm text-slate-500">Monthly revenue (list price)</div><div className="mt-1 text-2xl font-semibold">{inr(mrr)}</div></Card>
      </div>
      <Table head={['Company', 'Code', 'Plan', 'User seats', 'Created', 'Status']} empty={!list.length}>
        {list.map((c) => (
          <tr key={c.id} className="hover:bg-slate-50">
            <td className="px-4 py-3"><Link to={`/platform/companies/${c.id}`} className="font-medium text-brand-700 hover:underline">{c.name}</Link></td>
            <td className="px-4 py-3 font-mono text-xs">{c.code}</td>
            <td className="px-4 py-3">{c.plan.name}</td>
            <td className="px-4 py-3">{c.activeUsers} / {c.plan.maxUsers}</td>
            <td className="px-4 py-3 text-slate-600">{fmtDate(c.createdAt)}</td>
            <td className="px-4 py-3">{c.status === 'ACTIVE' ? <Badge color="green">Active</Badge> : <Badge color="red">Suspended</Badge>}</td>
          </tr>
        ))}
      </Table>

      <Modal open={open} wide title="New client company" onClose={() => setOpen(false)}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} onClick={() => create.mutate()}>Create company</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Company code" hint="2–10 letters/numbers, e.g. SUNRISE. Used in document numbers."><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Plan">
            <Select value={form.planId} onChange={(e) => setForm({ ...form, planId: e.target.value })}>
              {plans.data?.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} — {inr(p.priceMonthly)}/month, {p.maxUsers} users</option>)}
            </Select>
          </Field>
          <Field label="GSTIN"><Input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} /></Field>
          <Field label="Company email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        </div>
        <div className="rounded-lg border border-slate-200 p-4">
          <h3 className="mb-3 text-sm font-semibold">First admin user</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Name"><Input value={form.admin.name} onChange={(e) => setForm({ ...form, admin: { ...form.admin, name: e.target.value } })} /></Field>
            <Field label="Login email"><Input type="email" value={form.admin.email} onChange={(e) => setForm({ ...form, admin: { ...form.admin, email: e.target.value } })} /></Field>
            <Field label="Temporary password" hint="Min. 8 characters."><Input value={form.admin.password} onChange={(e) => setForm({ ...form, admin: { ...form.admin, password: e.target.value } })} /></Field>
          </div>
        </div>
        <ErrorText error={create.error} />
      </Modal>
    </div>
  );
}
