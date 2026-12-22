import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, Users } from 'lucide-react';
import { Button, Card, CheckList, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import type { Team, User } from '../../lib/types';

export default function TeamsPage() {
  const can = useCan();
  const manage = can('teams.manage');
  const qc = useQueryClient();
  const toast = useToast();
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => get<Team[]>('/teams') });
  const users = useQuery({ queryKey: ['users'], queryFn: () => get<User[]>('/users'), enabled: can('users.view', 'users.manage') });
  const [editing, setEditing] = useState<Team | 'new' | null>(null);
  const [form, setForm] = useState({ name: '', leaderId: '', memberIds: [] as string[] });

  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, leaderId: form.leaderId || null };
      return editing === 'new' ? post('/teams', body) : patch(`/teams/${(editing as Team).id}`, body);
    },
    onSuccess: () => { toast('ok', 'Team saved'); setEditing(null); qc.invalidateQueries({ queryKey: ['teams'] }); qc.invalidateQueries({ queryKey: ['users'] }); },
  });
  const remove = useMutation({
    mutationFn: (t: Team) => del(`/teams/${t.id}`),
    onSuccess: () => { toast('ok', 'Team deleted'); qc.invalidateQueries({ queryKey: ['teams'] }); },
  });

  function open(t: Team | 'new') {
    save.reset();
    setEditing(t);
    setForm(t === 'new' ? { name: '', leaderId: '', memberIds: [] } : { name: t.name, leaderId: t.leaderId ?? '', memberIds: t.members.map((m) => m.id) });
  }

  if (teams.isLoading) return <Spinner />;
  const active = (users.data ?? []).filter((u) => u.status === 'ACTIVE');
  const nameOf = (id: string | null) => teams.data!.flatMap((t) => t.members).find((m) => m.id === id)?.name ?? active.find((u) => u.id === id)?.name;

  return (
    <div>
      <PageHeader title="Teams" subtitle="Group people who work together, e.g. Telecalling team, Thrissur sales." actions={manage && <Button onClick={() => open('new')}><Plus className="size-4" /> New team</Button>} />
      {!teams.data!.length && <Card className="p-10 text-center text-sm text-slate-500">No teams yet.</Card>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {teams.data!.map((t) => (
          <Card key={t.id} className="p-5">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2 font-semibold"><Users className="size-4 text-brand-600" />{t.name}</div>
              {manage && (
                <div className="flex gap-1">
                  <Button variant="ghost" title="Edit" onClick={() => open(t)}><Pencil className="size-4" /></Button>
                  <Button variant="ghost" title="Delete" onClick={() => confirm(`Delete team "${t.name}"?`) && remove.mutate(t)}><Trash2 className="size-4" /></Button>
                </div>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-500">Leader: {nameOf(t.leaderId) ?? '—'}</p>
            <p className="mt-3 text-sm text-slate-700">{t.members.map((m) => m.name).join(', ') || 'No members'}</p>
          </Card>
        ))}
      </div>

      <Modal open={!!editing} title={editing === 'new' ? 'New team' : 'Edit team'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save team</Button></>}>
        <Field label="Team name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Team leader">
          <Select value={form.leaderId} onChange={(e) => setForm({ ...form, leaderId: e.target.value })}>
            <option value="">No leader</option>
            {active.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </Field>
        <Field group label="Members"><CheckList columns={2} options={active.map((u) => ({ id: u.id, label: u.name }))} value={form.memberIds} onChange={(memberIds) => setForm({ ...form, memberIds })} /></Field>
        <ErrorText error={save.error} />
      </Modal>
    </div>
  );
}
