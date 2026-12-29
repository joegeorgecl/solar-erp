import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, Plus, Trash2 } from 'lucide-react';
import { Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, fmtDate } from '../components/ui';
import { del, get, patch, post } from '../lib/api';
import { useCan, useMe } from '../lib/auth';
import { fromLocalInput, type Task } from '../lib/sales';
import type { User } from '../lib/types';

type TaskList = { items: Task[]; today: number; overdue: number };

const FILTERS = [
  ['today', 'Due today'],
  ['overdue', 'Overdue'],
  ['upcoming', 'Upcoming'],
  ['open', 'All open'],
  ['done', 'Done'],
] as const;

export default function TasksPage() {
  const can = useCan();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [view, setView] = useState<'mine' | 'created'>('mine');
  const [due, setDue] = useState<string>('open');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', dueAt: '', assignedToId: '', projectId: '' });
  const opsOn = !!me?.modules?.includes('operations');

  const tasks = useQuery({ queryKey: ['tasks', view, due], queryFn: () => get<TaskList>(`/tasks?view=${view}&due=${due}`) });
  const users = useQuery({ queryKey: ['users'], queryFn: () => get<User[]>('/users'), enabled: can('tasks.assign') && can('users.view', 'users.manage') });
  const projects = useQuery({
    queryKey: ['task-projects'], enabled: open && opsOn,
    queryFn: () => get<{ items: { id: string; code: string; name: string }[] }>('/ops/projects?status=active&size=1000'),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['tasks'] });

  const create = useMutation({
    mutationFn: () => post('/tasks', { title: form.title, description: form.description || undefined, dueAt: fromLocalInput(form.dueAt), assignedToId: form.assignedToId || undefined, projectId: form.projectId || undefined }),
    onSuccess: () => { setOpen(false); refresh(); },
  });
  const toggle = useMutation({ mutationFn: (t: Task) => patch(`/tasks/${t.id}`, { status: t.status === 'OPEN' ? 'DONE' : 'OPEN' }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (t: Task) => del(`/tasks/${t.id}`), onSuccess: refresh });

  const now = new Date();
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Tasks" subtitle="Your to-do list. Tasks linked to a lead or project also show there." actions={<Button onClick={() => { create.reset(); setForm({ title: '', description: '', dueAt: '', assignedToId: '', projectId: '' }); setOpen(true); }}><Plus className="size-4" /> New task</Button>} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-sm">
          {([['mine', 'Given to me'], ['created', 'Given by me']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setView(k)} className={cx('rounded-md px-3 py-1.5 text-sm font-medium', view === k ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100')}>{l}</button>
          ))}
        </div>
        {FILTERS.map(([k, l]) => (
          <button key={k} onClick={() => setDue(k)} className={cx('rounded-full border px-3 py-1 text-xs', due === k ? 'border-brand-500 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50')}>
            {l}{k === 'today' && tasks.data ? ` ${tasks.data.today}` : ''}{k === 'overdue' && tasks.data ? ` ${tasks.data.overdue}` : ''}
          </button>
        ))}
      </div>

      {tasks.isLoading ? <Spinner /> : (
        <Card className="divide-y divide-slate-100">
          {!tasks.data!.items.length && <p className="p-10 text-center text-sm text-slate-500">Nothing here. 🎉</p>}
          {tasks.data!.items.map((t) => {
            const late = t.status === 'OPEN' && t.dueAt && new Date(t.dueAt) < now;
            return (
              <div key={t.id} className="flex items-start gap-3 px-4 py-3">
                <button onClick={() => toggle.mutate(t)} className="mt-0.5 text-slate-400 hover:text-brand-600" title={t.status === 'OPEN' ? 'Mark done' : 'Reopen'}>
                  {t.status === 'DONE' ? <CheckCircle2 className="size-5 text-emerald-600" /> : <Circle className="size-5" />}
                </button>
                <div className="min-w-0 flex-1">
                  <div className={cx('font-medium', t.status === 'DONE' && 'text-slate-400 line-through')}>{t.title}</div>
                  {t.description && <p className="text-sm text-slate-600">{t.description}</p>}
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
                    {t.dueAt && <span className={cx(late && 'font-medium text-red-600')}>Due {fmtDate(t.dueAt)}</span>}
                    {view === 'created' ? <span>For {t.assignedTo.name}</span> : t.createdBy && t.createdBy.id !== me?.id && <span>From {t.createdBy.name}</span>}
                    {t.lead && <Link to={`/sales/leads/${t.lead.id}`} className="text-brand-600 hover:underline">{t.lead.code} {t.lead.name}</Link>}
                    {t.project && <Link to={`/ops/projects/${t.project.id}`} className="text-brand-600 hover:underline">{t.project.code} {t.project.name}</Link>}
                  </div>
                </div>
                {t.createdBy?.id === me?.id && <Button variant="ghost" title="Delete" onClick={() => confirm('Delete this task?') && remove.mutate(t)}><Trash2 className="size-4" /></Button>}
              </div>
            );
          })}
        </Card>
      )}

      <Modal open={open} title="New task" onClose={() => setOpen(false)}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} onClick={() => create.mutate()}>Add task</Button></>}>
        <Field label="What needs doing?"><Input autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Details"><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        <Field label="Due"><Input type="datetime-local" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></Field>
        {can('tasks.assign') && users.data && (
          <Field label="For">
            <Select value={form.assignedToId} onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}>
              <option value="">Me</option>
              {users.data.filter((u) => u.status === 'ACTIVE' && u.id !== me?.id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
        )}
        {opsOn && (
          <Field label="Project (optional)">
            <Select value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">None</option>
              {projects.data?.items.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
            </Select>
          </Field>
        )}
        <ErrorText error={create.error} />
      </Modal>
    </div>
  );
}
