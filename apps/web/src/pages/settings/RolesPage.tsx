import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CheckList, ErrorText, Field, Input, Modal, PageHeader, Spinner, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import type { Permission, Role } from '../../lib/types';

type Form = { name: string; description: string; permissions: string[]; maxDiscount: number };

export default function RolesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => get<Role[]>('/roles') });
  const catalog = useQuery({ queryKey: ['permissions'], queryFn: () => get<Permission[]>('/roles/permissions') });
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [form, setForm] = useState<Form>({ name: '', description: '', permissions: [], maxDiscount: 0 });

  const save = useMutation({
    mutationFn: () => (editing === 'new' ? post('/roles', form) : patch(`/roles/${(editing as Role).id}`, form)),
    onSuccess: () => { toast('ok', 'Role saved'); setEditing(null); qc.invalidateQueries({ queryKey: ['roles'] }); qc.invalidateQueries({ queryKey: ['me'] }); },
  });
  const remove = useMutation({
    mutationFn: (r: Role) => del(`/roles/${r.id}`),
    onSuccess: () => { toast('ok', 'Role deleted'); qc.invalidateQueries({ queryKey: ['roles'] }); },
    onError: (e) => toast('err', (e as Error).message),
  });

  function open(r: Role | 'new') {
    save.reset();
    setEditing(r);
    setForm(r === 'new' ? { name: '', description: '', permissions: [], maxDiscount: 0 } : { name: r.name, description: r.description ?? '', permissions: r.permissions, maxDiscount: r.maxDiscount });
  }

  if (roles.isLoading || catalog.isLoading) return <Spinner />;
  const groups = [...new Set(catalog.data!.map((p) => p.group))];
  const label = new Map(catalog.data!.map((p) => [p.key, p.label]));
  const isSystem = editing !== 'new' && !!editing?.isSystem;

  return (
    <div>
      <PageHeader title="Roles & permissions" subtitle="A role is a set of permissions. Give users one or more roles." actions={<Button onClick={() => open('new')}><Plus className="size-4" /> New role</Button>} />
      <div className="grid gap-4 lg:grid-cols-2">
        {roles.data!.map((r) => (
          <Card key={r.id} className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 font-semibold">
                  {r.isSystem && <ShieldCheck className="size-4 text-brand-600" />}{r.name}
                  {r.isSystem && <Badge color="brand">Built-in</Badge>}
                </div>
                <p className="mt-0.5 text-sm text-slate-500">{r.description}</p>
              </div>
              <span className="whitespace-nowrap text-sm text-slate-500">{r.userCount} user{r.userCount === 1 ? '' : 's'}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1">
              {r.isSystem ? <Badge>All permissions</Badge> : r.permissions.filter((k) => label.has(k)).slice(0, 6).map((k) => <Badge key={k}>{label.get(k)}</Badge>)}
              {!r.isSystem && r.permissions.filter((k) => label.has(k)).length > 6 && <Badge>+{r.permissions.filter((k) => label.has(k)).length - 6} more</Badge>}
              {!r.isSystem && r.permissions.includes('quotes.create') && (
                <Badge color="amber">{r.permissions.includes('quotes.approve') ? 'Any discount' : `Discount up to ${r.maxDiscount}%`}</Badge>
              )}
            </div>
            <div className="mt-4 flex gap-2">
              <Button variant="secondary" onClick={() => open(r)}>{r.isSystem ? 'View' : 'Edit'}</Button>
              {!r.isSystem && <Button variant="ghost" title="Delete role" onClick={() => confirm(`Delete role "${r.name}"?`) && remove.mutate(r)}><Trash2 className="size-4" /></Button>}
            </div>
          </Card>
        ))}
      </div>

      <Modal
        open={!!editing}
        wide
        title={editing === 'new' ? 'New role' : isSystem ? 'Admin role' : 'Edit role'}
        onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>{isSystem ? 'Close' : 'Cancel'}</Button>{!isSystem && <Button loading={save.isPending} onClick={() => save.mutate()}>Save role</Button>}</>}
      >
        {isSystem && <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700">The Admin role always has every permission, so your company can never be locked out.</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Role name"><Input disabled={isSystem} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Description"><Input disabled={isSystem} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          {!isSystem && (
            <Field label="Highest discount on a quote (%)" hint="Above this, the quote needs approval from someone who can approve discounts.">
              <div className="w-32"><Input type="number" min={0} max={100} value={form.maxDiscount} onChange={(e) => setForm({ ...form, maxDiscount: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) })} /></div>
            </Field>
          )}
        </div>
        {!isSystem && groups.map((g) => {
          const opts = catalog.data!.filter((p) => p.group === g);
          const all = opts.every((p) => form.permissions.includes(p.key));
          return (
            <div key={g}>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold">{g}</h3>
                <button
                  type="button"
                  className="text-xs font-medium text-brand-600 hover:underline"
                  onClick={() => setForm({ ...form, permissions: all ? form.permissions.filter((k) => !opts.some((p) => p.key === k)) : [...new Set([...form.permissions, ...opts.map((p) => p.key)])] })}
                >
                  {all ? 'Clear all' : 'Select all'}
                </button>
              </div>
              <CheckList columns={2} options={opts.map((p) => ({ id: p.key, label: p.label }))} value={form.permissions} onChange={(permissions) => setForm({ ...form, permissions })} />
            </div>
          );
        })}
        <ErrorText error={save.error} />
      </Modal>
    </div>
  );
}
