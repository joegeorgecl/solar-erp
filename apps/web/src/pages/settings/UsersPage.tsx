import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Pencil, Plus, Search } from 'lucide-react';
import { useUsage } from '../../components/AppLayout';
import { Badge, Button, CheckList, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, fmtDate, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan, useMe } from '../../lib/auth';
import type { Region, Role, Team, User } from '../../lib/types';

type Form = { name: string; email: string; phone: string; password: string; roleIds: string[]; teamIds: string[]; regionIds: string[]; managerId: string };
const empty: Form = { name: '', email: '', phone: '', password: '', roleIds: [], teamIds: [], regionIds: [], managerId: '' };

export default function UsersPage() {
  const can = useCan();
  const manage = can('users.manage');
  const { data: me } = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: usage } = useUsage();
  const users = useQuery({ queryKey: ['users'], queryFn: () => get<User[]>('/users') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => get<Role[]>('/roles') });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => get<Team[]>('/teams') });
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => get<Region[]>('/regions') });

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'DEACTIVATED' | ''>('ACTIVE');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [form, setForm] = useState<Form>(empty);
  const [resetFor, setResetFor] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [leaving, setLeaving] = useState<User | null>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['users'] });
    qc.invalidateQueries({ queryKey: ['usage'] });
    qc.invalidateQueries({ queryKey: ['roles'] });
  };

  const save = useMutation({
    mutationFn: () => {
      const body = { name: form.name, phone: form.phone || undefined, roleIds: form.roleIds, teamIds: form.teamIds, regionIds: form.regionIds, managerId: form.managerId || null };
      return editing === 'new' ? post('/users', { ...body, email: form.email, password: form.password }) : patch(`/users/${(editing as User).id}`, body);
    },
    onSuccess: () => {
      toast('ok', editing === 'new' ? 'User added' : 'User updated');
      setEditing(null);
      refresh();
    },
  });

  const setStatusMut = useMutation({
    mutationFn: (u: User) => patch(`/users/${u.id}`, { status: u.status === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE' }),
    onSuccess: (_, u) => { toast('ok', u.status === 'ACTIVE' ? `${u.name} deactivated` : `${u.name} reactivated`); refresh(); },
    onError: (e) => toast('err', (e as Error).message),
  });

  const reset = useMutation({
    mutationFn: () => post(`/users/${resetFor!.id}/reset-password`, { password: newPassword }),
    onSuccess: () => { toast('ok', 'Password reset. Share the new password with the user.'); setResetFor(null); },
  });

  function open(u: User | 'new') {
    save.reset();
    setEditing(u);
    setForm(u === 'new' ? empty : {
      name: u.name, email: u.email, phone: u.phone ?? '', password: '',
      roleIds: u.roles.map((r) => r.id), teamIds: u.teams.map((t) => t.id), regionIds: u.regions.map((r) => r.id), managerId: u.manager?.id ?? '',
    });
  }

  if (users.isLoading) return <Spinner />;
  const deactivateModal = leaving && <DeactivateModal user={leaving} users={users.data ?? []} onClose={() => setLeaving(null)} onDone={() => { setLeaving(null); refresh(); }} />;
  const seats = usage?.items.find((i) => i.key === 'users');
  const list = (users.data ?? []).filter((u) => (!status || u.status === status) && (u.name + u.email).toLowerCase().includes(q.toLowerCase()));

  return (
    <div>
      <PageHeader
        title="Users"
        subtitle={seats ? `${seats.used} of ${seats.limit} user seats used on your plan.` : undefined}
        actions={manage && <Button onClick={() => open('new')}><Plus className="size-4" /> Add user</Button>}
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        <div className="w-40"><Select value={status} onChange={(e) => setStatus(e.target.value as any)}>
          <option value="ACTIVE">Active</option>
          <option value="DEACTIVATED">Deactivated</option>
          <option value="">All</option>
        </Select></div>
      </div>

      <Table head={['Name', 'Roles', 'Teams / regions', 'Manager', 'Last login', 'Status', '']} empty={!list.length}>
        {list.map((u) => (
          <tr key={u.id} className="hover:bg-slate-50">
            <td className="px-4 py-3"><div className="font-medium text-slate-900">{u.name}</div><div className="text-xs text-slate-500">{u.email}</div></td>
            <td className="px-4 py-3"><div className="flex flex-wrap gap-1">{u.roles.map((r) => <Badge key={r.id} color={r.isSystem ? 'brand' : 'gray'}>{r.name}</Badge>)}</div></td>
            <td className="px-4 py-3 text-slate-600">{[...u.teams, ...u.regions].map((x) => x.name).join(', ') || '—'}</td>
            <td className="px-4 py-3 text-slate-600">{u.manager?.name ?? '—'}</td>
            <td className="whitespace-nowrap px-4 py-3 text-slate-600">{fmtDate(u.lastLoginAt)}</td>
            <td className="px-4 py-3">{u.status === 'ACTIVE' ? <Badge color="green">Active</Badge> : <Badge color="red">Deactivated</Badge>}</td>
            <td className="px-4 py-3 text-right whitespace-nowrap">
              {manage && (
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" title="Edit" onClick={() => open(u)}><Pencil className="size-4" /></Button>
                  <Button variant="ghost" title="Reset password" onClick={() => { reset.reset(); setNewPassword(''); setResetFor(u); }}><KeyRound className="size-4" /></Button>
                  {u.id !== me?.id && (
                    <Button variant={u.status === 'ACTIVE' ? 'danger' : 'secondary'} onClick={() => (u.status === 'ACTIVE' ? setLeaving(u) : setStatusMut.mutate(u))}>
                      {u.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  )}
                </div>
              )}
            </td>
          </tr>
        ))}
      </Table>

      <Modal
        open={!!editing}
        wide
        title={editing === 'new' ? 'Add user' : 'Edit user'}
        onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Email" hint={editing === 'new' ? 'They log in with this.' : 'Email cannot be changed.'}>
            <Input type="email" disabled={editing !== 'new'} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          {editing === 'new' ? (
            <Field label="Temporary password" hint="At least 8 characters. Share it with the user."><Input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
          ) : <div />}
          <Field label="Reports to">
            <Select value={form.managerId} onChange={(e) => setForm({ ...form, managerId: e.target.value })}>
              <option value="">No manager</option>
              {users.data?.filter((u) => u.status === 'ACTIVE' && (editing === 'new' || u.id !== editing?.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
        </div>
        <Field group label="Roles"><CheckList columns={2} options={(roles.data ?? []).map((r) => ({ id: r.id, label: r.name, sub: r.description ?? undefined }))} value={form.roleIds} onChange={(roleIds) => setForm({ ...form, roleIds })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field group label="Teams"><CheckList options={(teams.data ?? []).map((t) => ({ id: t.id, label: t.name }))} value={form.teamIds} onChange={(teamIds) => setForm({ ...form, teamIds })} /></Field>
          <Field group label="Regions"><CheckList options={(regions.data ?? []).map((r) => ({ id: r.id, label: r.name, sub: r.state ?? undefined }))} value={form.regionIds} onChange={(regionIds) => setForm({ ...form, regionIds })} /></Field>
        </div>
        <ErrorText error={save.error} />
      </Modal>

      <Modal
        open={!!resetFor}
        title={`Reset password for ${resetFor?.name}`}
        onClose={() => setResetFor(null)}
        footer={<><Button variant="secondary" onClick={() => setResetFor(null)}>Cancel</Button><Button loading={reset.isPending} onClick={() => reset.mutate()}>Reset password</Button></>}
      >
        <Field label="New password" hint="At least 8 characters. Share it with the user; they can change it under Settings → Profile.">
          <Input value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </Field>
        <ErrorText error={reset.error} />
      </Modal>
      {deactivateModal}
    </div>
  );
}

/** Deactivating someone: if they still have open project work, say who takes it over. */
function DeactivateModal({ user, users, onClose, onDone }: { user: User; users: User[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { data: me } = useMe();
  const ops = !!me?.modules?.includes('operations') || !!me?.modules?.includes('amc');
  const work = useQuery({ queryKey: ['open-work', user.id], queryFn: () => get<{ steps: number; projects: number; issues: number; tickets: number; total: number }>(`/users/${user.id}/open-work`), enabled: ops });
  const [to, setTo] = useState('');
  const has = (work.data?.total ?? 0) > 0;
  const go = useMutation({
    mutationFn: () => patch(`/users/${user.id}`, { status: 'DEACTIVATED', ...(has && { handOverTo: to === '_none' ? null : to }) }),
    onSuccess: () => {
      const who = users.find((u) => u.id === to)?.name;
      toast('ok', has && who ? `${user.name} deactivated. Their work went to ${who}.` : `${user.name} deactivated`);
      onDone();
    },
  });
  const others = users.filter((u) => u.status === 'ACTIVE' && u.id !== user.id);
  const parts = work.data ? [
    work.data.steps && `${work.data.steps} open step${work.data.steps > 1 ? 's' : ''}`,
    work.data.projects && `${work.data.projects} project${work.data.projects > 1 ? 's' : ''} they manage`,
    work.data.issues && `${work.data.issues} open issue${work.data.issues > 1 ? 's' : ''}`,
    work.data.tickets && `${work.data.tickets} open service ticket${work.data.tickets > 1 ? 's' : ''}`,
  ].filter(Boolean) : [];
  return (
    <Modal open title={`Deactivate ${user.name}?`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={go.isPending} disabled={(ops && work.isLoading) || (has && !to)} onClick={() => go.mutate()}>Deactivate</Button></>}>
      <p className="text-sm text-slate-600">They can no longer sign in, and their seat is freed. Their history stays.</p>
      {ops && work.isLoading && <Spinner />}
      {has && (
        <>
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{user.name} still has {parts.join(', ')}.</p>
          <Field label="Who takes over?">
            <Select autoFocus value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose…</option>
              {others.map((u) => <option key={u.id} value={u.id}>{u.name}{u.roles.length ? ` · ${u.roles.map((r) => r.name).join(', ')}` : ''}</option>)}
              <option value="_none">Nobody for now (leave unassigned)</option>
            </Select>
          </Field>
          {to === '_none' && <p className="text-xs text-slate-500">The steps show as "not given to anyone" on each project and in the planner; service tickets go back to the queue.</p>}
        </>
      )}
      <ErrorText error={go.error} />
    </Modal>
  );
}
