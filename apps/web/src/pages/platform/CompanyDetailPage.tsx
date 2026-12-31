import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, KeyRound } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Progress, Select, Spinner, fmtDate, inr, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import type { Company, Plan, UsageItem } from '../../lib/types';

type Detail = Company & { admins: { id: string; name: string; email: string; status: string; lastLoginAt: string | null }[]; usage: { items: UsageItem[] } };

export default function CompanyDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const c = useQuery({ queryKey: ['p-company', id], queryFn: () => get<Detail>(`/platform/companies/${id}`) });
  const plans = useQuery({ queryKey: ['p-plans'], queryFn: () => get<Plan[]>('/platform/plans') });
  const [form, setForm] = useState({ name: '', email: '', phone: '', address: '', gstin: '', planId: '' });
  const [resetting, setResetting] = useState<Detail['admins'][number] | null>(null);

  useEffect(() => {
    const d = c.data;
    if (d) setForm({ name: d.name, email: d.email ?? '', phone: d.phone ?? '', address: d.address ?? '', gstin: d.gstin ?? '', planId: d.plan.id });
  }, [c.data]);

  const update = useMutation({
    mutationFn: (body: object) => patch(`/platform/companies/${id}`, body),
    onSuccess: () => { toast('ok', 'Saved'); qc.invalidateQueries({ queryKey: ['p-company', id] }); qc.invalidateQueries({ queryKey: ['p-companies'] }); },
  });

  if (c.isLoading || !c.data) return <Spinner />;
  const d = c.data;
  const suspended = d.status === 'SUSPENDED';

  return (
    <div className="space-y-6">
      <Link to="/platform" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> All companies</Link>
      <PageHeader
        title={d.name}
        subtitle={`Code ${d.code} · created ${fmtDate(d.createdAt)}`}
        actions={
          <>
            {suspended ? <Badge color="red">Suspended</Badge> : <Badge color="green">Active</Badge>}
            <Button
              variant={suspended ? 'secondary' : 'danger'}
              loading={update.isPending}
              onClick={() => (suspended || confirm(`Suspend ${d.name}? All their users will be logged out and blocked until you reactivate.`)) && update.mutate({ status: suspended ? 'ACTIVE' : 'SUSPENDED' })}
            >
              {suspended ? 'Reactivate' : 'Suspend'}
            </Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {d.usage.items.map((i) => (
          <Card key={i.key} className="p-4">
            <div className="text-sm text-slate-500">{i.label}</div>
            <div className="my-1 text-lg font-semibold">{i.used} <span className="text-sm font-normal text-slate-500">/ {i.limit}</span></div>
            <Progress used={i.used} limit={i.limit} />
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <h2 className="mb-4 font-semibold">Details & plan</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Plan" hint="Changing the plan applies immediately.">
              <Select value={form.planId} onChange={(e) => setForm({ ...form, planId: e.target.value })}>
                {plans.data?.map((p) => <option key={p.id} value={p.id}>{p.name} — {inr(p.priceMonthly)}/month</option>)}
              </Select>
            </Field>
            <Field label="Email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            <Field label="GSTIN"><Input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} /></Field>
            <Field label="Address"><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          </div>
          <div className="mt-4 space-y-3">
            <ErrorText error={update.error} />
            <Button loading={update.isPending} onClick={() => update.mutate({ ...form, email: form.email || undefined })}>Save changes</Button>
          </div>
        </Card>
        <Card className="p-5">
          <h2 className="mb-4 font-semibold">Company admins</h2>
          <ul className="space-y-3">
            {d.admins.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <div className="font-medium">{a.name}{a.status !== 'ACTIVE' && <span className="ml-2"><Badge color="red">Deactivated</Badge></span>}</div>
                  <div className="truncate text-slate-500">{a.email}</div>
                  <div className="text-xs text-slate-400">Last login: {fmtDate(a.lastLoginAt)}</div>
                </div>
                <Button variant="secondary" className="shrink-0 px-2.5 py-1.5" onClick={() => setResetting(a)}><KeyRound className="size-4" /> Reset password</Button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <ResetPasswordModal companyId={id!} admin={resetting} onClose={() => setResetting(null)} />
    </div>
  );
}

/** The software owner sets a temporary password for a company admin who is locked out. */
function ResetPasswordModal({ companyId, admin, onClose }: { companyId: string; admin: { id: string; name: string; email: string } | null; onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  useEffect(() => setPassword(''), [admin]);
  const reset = useMutation({
    mutationFn: () => post(`/platform/companies/${companyId}/admins/${admin!.id}/reset-password`, { password }),
    onSuccess: () => { toast('ok', `Password changed for ${admin!.name}`); onClose(); },
  });
  return (
    <Modal open={!!admin} onClose={onClose} title="Reset admin password" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={reset.isPending} disabled={password.length < 8} onClick={() => reset.mutate()}>Set password</Button></>}>
      <p className="text-sm text-slate-600">Set a temporary password for <b>{admin?.name}</b> ({admin?.email}). Give it to them by phone and ask them to change it under their profile after logging in. Their old password stops working at once.</p>
      <Field label="New password" hint="At least 8 characters."><Input autoFocus autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <p className="text-xs text-slate-500">This is recorded in the company's activity log as done by the software owner.</p>
      <ErrorText error={reset.error} />
    </Modal>
  );
}
